import {
  PERMISSIONS,
  type ActivityListQuery,
  type CreateActivityInput,
  type Page,
  type UpdateActivityInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, can } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import type { Actor, ServiceContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { diffFields, recordAudit } from './audit-service';
import { currentGroupMembership } from './group-membership';
import { queueEmail } from './mailer';
import { retractActivityCharges } from './tab-items';

const activitySelect = {
  id: true,
  seriesId: true,
  status: true,
  title: true,
  slug: true,
  description: true,
  category: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  allDay: true,
  locationName: true,
  locationAddress: true,
  capacity: true,
  registeredCount: true,
  waitlistCount: true,
  waitlistEnabled: true,
  signupOpensAt: true,
  signupClosesAt: true,
  cancellationDeadline: true,
  priceCents: true,
  currency: true,
  requiresPayment: true,
  visibility: true,
  collectAvailability: true,
  committeeId: true,
  teamId: true,
  cancelledAt: true,
  cancellationReason: true,
} satisfies Prisma.ActivitySelect;

export type ActivityRecord = Prisma.ActivityGetPayload<{ select: typeof activitySelect }>;

/** Caller-specific extras added to every activity in list and detail responses. */
export interface ActivityExtras {
  committeeName: string | null;
  /** The caller's own signup, if any (REGISTERED / WAITLISTED / ...). */
  mySignup: {
    status: string;
    waitlistPosition: number | null;
    guestCount: number;
    registeredAt: Date;
  } | null;
  /** The caller's availability answer, when the activity collects availability. */
  myAvailability: { response: string; comment: string | null } | null;
}

export type ActivityView = ActivityRecord & ActivityExtras;
export type ActivityDetailView = ActivityView & {
  audiences: Array<{ kind: 'GROUP' | 'COMMITTEE' | 'ROLE'; id: string }>;
};

async function withExtras(ctx: ServiceContext, items: ActivityRecord[]): Promise<ActivityView[]> {
  if (items.length === 0) return [];
  const db = forTenant(ctx.tenant.id);
  const ids = items.map((a) => a.id);
  const committeeIds = [
    ...new Set(items.map((a) => a.committeeId).filter((v): v is string => !!v)),
  ];
  const memberId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  const [committees, signups, availability] = await Promise.all([
    committeeIds.length
      ? db.committee.findMany({
          where: { id: { in: committeeIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    memberId
      ? db.activitySignup.findMany({
          where: { memberId, activityId: { in: ids } },
          select: {
            activityId: true,
            status: true,
            waitlistPosition: true,
            guestCount: true,
            registeredAt: true,
          },
        })
      : Promise.resolve([]),
    memberId
      ? db.activityAvailability.findMany({
          where: { memberId, activityId: { in: ids } },
          select: { activityId: true, response: true, comment: true },
        })
      : Promise.resolve([]),
  ]);
  const names = new Map(committees.map((c) => [c.id, c.name]));
  const mine = new Map(signups.map((s) => [s.activityId, s]));
  const answers = new Map(availability.map((a) => [a.activityId, a]));
  return items.map((activity) => {
    const signup = mine.get(activity.id);
    const answer = answers.get(activity.id);
    return {
      ...activity,
      committeeName: activity.committeeId ? (names.get(activity.committeeId) ?? null) : null,
      mySignup: signup
        ? {
            status: signup.status,
            waitlistPosition: signup.status === 'WAITLISTED' ? signup.waitlistPosition : null,
            guestCount: signup.guestCount,
            registeredAt: signup.registeredAt,
          }
        : null,
      myAvailability: answer ? { response: answer.response, comment: answer.comment } : null,
    };
  });
}

export function slugify(title: string): string {
  return (
    title
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 120) || 'activity'
  );
}

export async function createActivity(
  ctx: ServiceContext,
  input: CreateActivityInput,
): Promise<ActivityRecord> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const { audiences, ...fields } = input;
    const activity = await uow.tx.activity.create({
      data: {
        ...fields,
        tenantId: ctx.tenant.id,
        slug: slugify(input.title),
        currency: ctx.tenant.currency,
        createdByMemberId: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
      select: activitySelect,
    });
    await replaceAudiences(uow, ctx, activity.id, audiences ?? []);

    uow.publish({
      type: 'activity.created',
      payload: { activityId: activity.id, title: activity.title },
    });
    await recordAudit(uow, ctx, {
      action: 'activity.created',
      entityType: 'Activity',
      entityId: activity.id,
      after: { title: activity.title, startsAt: activity.startsAt },
    });
    return activity;
  });
}

export async function updateActivity(
  ctx: ServiceContext,
  activityId: string,
  input: UpdateActivityInput,
): Promise<ActivityRecord> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  const { audiences, ...fields } = input;

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.activity.findUnique({
      where: { id: activityId },
      select: activitySelect,
    });
    if (!before) throw new NotFoundError('Activity');
    if (before.status === 'CANCELLED') {
      throw new ConflictError('activity.cancelled', 'A cancelled activity cannot be edited');
    }
    // Shrinking capacity below the people already in would silently overbook.
    if (fields.capacity != null && fields.capacity < before.registeredCount) {
      throw new ConflictError(
        'activity.capacity_below_registered',
        `${before.registeredCount} members are already registered`,
      );
    }

    const activity = await uow.tx.activity.update({
      where: { id: activityId },
      data: fields,
      select: activitySelect,
    });
    if (audiences) await replaceAudiences(uow, ctx, activityId, audiences);

    const changes = diffFields(before, fields);
    if (changes) {
      uow.publish({
        type: 'activity.updated',
        payload: { activityId, fields: Object.keys(changes.after) },
      });
      await recordAudit(uow, ctx, {
        action: 'activity.updated',
        entityType: 'Activity',
        entityId: activityId,
        before: changes.before,
        after: changes.after,
      });
    }
    return activity;
  });
}

export async function publishActivity(ctx: ServiceContext, activityId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_PUBLISH);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const activity = await uow.tx.activity.findUnique({
      where: { id: activityId },
      select: { status: true, title: true },
    });
    if (!activity) throw new NotFoundError('Activity');
    if (activity.status !== 'DRAFT') {
      throw new ConflictError('activity.not_draft', 'Only drafts can be published');
    }

    await uow.tx.activity.update({
      where: { id: activityId },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    uow.publish({ type: 'activity.published', payload: { activityId, title: activity.title } });
    await recordAudit(uow, ctx, {
      action: 'activity.published',
      entityType: 'Activity',
      entityId: activityId,
    });
  });
}

/**
 * Cancels an activity and, by default, tells everyone who signed up. Signups
 * are kept (not deleted) so the history of who was going survives, and any
 * unpaid activity charges are voided.
 */
export async function cancelActivity(
  ctx: ServiceContext,
  activityId: string,
  input: { reason?: string | undefined; notifyParticipants: boolean },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const activity = await uow.tx.activity.findUnique({
      where: { id: activityId },
      select: { id: true, title: true, startsAt: true, status: true },
    });
    if (!activity) throw new NotFoundError('Activity');
    if (activity.status === 'CANCELLED') return;

    await uow.tx.activity.update({
      where: { id: activityId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancellationReason: input.reason ?? null,
      },
    });

    await retractActivityCharges(uow, ctx, { activityId });

    if (input.notifyParticipants) {
      const participants = await uow.tx.activitySignup.findMany({
        where: { activityId, status: { in: ['REGISTERED', 'WAITLISTED'] } },
        select: { memberId: true, member: { select: { email: true, firstName: true } } },
      });
      for (const participant of participants) {
        await queueEmail(uow, ctx, {
          template: 'activity.cancelled',
          toEmail: participant.member.email,
          memberId: participant.memberId,
          vars: {
            title: activity.title,
            whenText: formatWhen(activity.startsAt, ctx.tenant.timezone, ctx.tenant.locale),
            reason: input.reason ?? null,
            url: tenantUrl(loadEnv(), ctx.tenant, `/activities/${activityId}`),
          },
        });
      }
    }

    uow.publish({
      type: 'activity.cancelled',
      payload: { activityId, title: activity.title, reason: input.reason ?? null },
    });
    await recordAudit(uow, ctx, {
      action: 'activity.cancelled',
      entityType: 'Activity',
      entityId: activityId,
      after: { reason: input.reason ?? null },
    });
  });

  // Public tickets: cancel the orders and refund paid buyers (after the commit, outside the lock).
  // Imported lazily: ticket-service depends on this module.
  const { cancelTicketOrdersForActivity } = await import('./ticket-service');
  await cancelTicketOrdersForActivity(ctx, activityId, input.reason ?? null);
}

/**
 * Lists activities the caller is allowed to see. Visibility is applied as a
 * query filter rather than a post-filter, so paging stays correct.
 */
export async function listActivities(
  ctx: ServiceContext,
  query: ActivityListQuery,
): Promise<Page<ActivityView>> {
  const db = forTenant(ctx.tenant.id);
  const where: Prisma.ActivityWhereInput = {
    ...(await visibilityFilter(ctx)),
    ...(query.status ? { status: query.status } : {}),
    ...(query.committeeId ? { committeeId: query.committeeId } : {}),
    ...(query.category ? { category: query.category } : {}),
    ...(query.from || query.to
      ? {
          startsAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
  };
  if (query.mine && ctx.actor.type === 'MEMBER') {
    where.signups = {
      some: {
        memberId: ctx.actor.memberId,
        status: { in: ['REGISTERED', 'WAITLISTED', 'ATTENDED'] },
      },
    };
  }

  const items = await db.activity.findMany({
    where,
    select: activitySelect,
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: await withExtras(ctx, page),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getActivity(
  ctx: ServiceContext,
  activityId: string,
): Promise<ActivityDetailView> {
  const activity = await forTenant(ctx.tenant.id).activity.findFirst({
    where: { id: activityId, ...(await visibilityFilter(ctx)) },
    select: activitySelect,
  });
  if (!activity) throw new NotFoundError('Activity');
  const [view] = await withExtras(ctx, [activity]);
  // Audiences are only needed (and only disclosed) to people who can edit.
  const audiences = can(ctx.actor, PERMISSIONS.ACTIVITIES_WRITE)
    ? (
        await forTenant(ctx.tenant.id).activityAudience.findMany({
          where: { activityId },
          select: { kind: true, groupId: true, committeeId: true, roleId: true },
        })
      ).map((a) => ({
        kind: a.kind as 'GROUP' | 'COMMITTEE' | 'ROLE',
        id: (a.groupId ?? a.committeeId ?? a.roleId)!,
      }))
    : [];
  return { ...view!, audiences };
}

/**
 * Builds the visibility predicate for the current actor:
 *   - organisers see everything, including drafts;
 *   - members see published activities that are public, member-wide, or
 *     restricted to a group/committee/role they belong to;
 *   - anonymous visitors see published public activities only.
 */
export async function visibilityFilter(ctx: ServiceContext): Promise<Prisma.ActivityWhereInput> {
  if (can(ctx.actor, PERMISSIONS.ACTIVITIES_WRITE)) return {};

  if (ctx.actor.type !== 'MEMBER') {
    return { status: 'PUBLISHED', visibility: 'PUBLIC' };
  }

  const memberships = await memberAudienceIds(ctx.tenant.id, ctx.actor);
  return {
    status: 'PUBLISHED',
    OR: [
      { visibility: { in: ['PUBLIC', 'MEMBERS'] } },
      {
        visibility: 'RESTRICTED',
        audiences: {
          some: {
            OR: [
              { groupId: { in: memberships.groupIds } },
              { committeeId: { in: memberships.committeeIds } },
              { roleId: { in: memberships.roleIds } },
            ],
          },
        },
      },
    ],
  };
}

export async function memberAudienceIds(
  tenantId: string,
  actor: Extract<Actor, { type: 'MEMBER' }>,
): Promise<{ groupIds: string[]; committeeIds: string[]; roleIds: string[] }> {
  const db = forTenant(tenantId);
  const [groups, committees, roles] = await Promise.all([
    db.memberGroupMembership.findMany({
      where: { memberId: actor.memberId, ...currentGroupMembership() },
      select: { groupId: true },
    }),
    db.committeeMembership.findMany({
      where: { memberId: actor.memberId, endedAt: null },
      select: { committeeId: true },
    }),
    db.memberRole.findMany({ where: { memberId: actor.memberId }, select: { roleId: true } }),
  ]);
  return {
    groupIds: groups.map((g) => g.groupId),
    committeeIds: committees.map((c) => c.committeeId),
    roleIds: roles.map((r) => r.roleId),
  };
}

async function replaceAudiences(
  uow: UnitOfWork,
  ctx: ServiceContext,
  activityId: string,
  audiences: Array<{ kind: 'GROUP' | 'COMMITTEE' | 'ROLE'; id: string }>,
): Promise<void> {
  await uow.tx.activityAudience.deleteMany({ where: { activityId } });
  if (audiences.length === 0) return;
  await uow.tx.activityAudience.createMany({
    data: audiences.map((audience) => ({
      tenantId: ctx.tenant.id,
      activityId,
      kind: audience.kind,
      groupId: audience.kind === 'GROUP' ? audience.id : null,
      committeeId: audience.kind === 'COMMITTEE' ? audience.id : null,
      roleId: audience.kind === 'ROLE' ? audience.id : null,
    })),
  });
}

export function formatWhen(date: Date, timezone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'full',
    timeStyle: 'short',
    timeZone: timezone,
  }).format(date);
}
