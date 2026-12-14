import { PERMISSIONS, type CreateSignupInput } from '@memberadmin/contracts';
import { forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, can, isSelf } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { formatWhen, memberAudienceIds } from './activity-service';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { queueSignupConfirmation } from './checkin-service';
import { queueEmail } from './mailer';
import { createActivityCharge, retractActivityCharges } from './tab-items';

export interface SignupResult {
  signupId: string;
  status: 'REGISTERED' | 'WAITLISTED';
  waitlistPosition: number | null;
  chargeId: string | null;
  /** The cost went on the member's tab (billed afterwards) instead of a charge to pay now. */
  onTab: boolean;
}

/**
 * Signs a member up for an activity.
 *
 * Capacity is the one place in this system with a real race: two members
 * clicking at once must not both get the last seat. The transaction takes a row
 * lock on the activity (`SELECT ... FOR UPDATE`) before reading the counters,
 * which serialises concurrent signups for the same activity while leaving
 * different activities fully parallel.
 */
export async function createSignup(
  ctx: ServiceContext,
  activityId: string,
  input: CreateSignupInput,
): Promise<SignupResult> {
  const memberId = resolveTargetMember(ctx, input.memberId);
  const seats = 1 + input.guestCount;

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const [locked] = await uow.tx.$queryRaw<
      Array<{
        id: string;
        status: string;
        capacity: number | null;
        registered_count: number;
        waitlist_count: number;
        waitlist_enabled: boolean;
        signup_opens_at: Date | null;
        signup_closes_at: Date | null;
        starts_at: Date;
        requires_payment: boolean;
        price_cents: number | null;
        currency: string;
        title: string;
        visibility: string;
        team_id: string | null;
        location_name: string | null;
      }>
    >`
      SELECT id, status, capacity, registered_count, waitlist_count, waitlist_enabled,
             signup_opens_at, signup_closes_at, starts_at, requires_payment, price_cents,
             currency, title, visibility, team_id, location_name
      FROM activities
      WHERE id = ${activityId}::uuid
      FOR UPDATE
    `;

    if (!locked) throw new NotFoundError('Activity');
    // Team trainings have no signups: the roster is the attendee list and members
    // answer "will you be there?" instead (see team-service).
    if (locked.team_id) {
      throw new ConflictError(
        'activity.team_event',
        'Team trainings have no signup; use availability',
      );
    }
    assertSignupAllowed(locked);
    await assertEligible(ctx, activityId, memberId, locked.visibility);

    const existing = await uow.tx.activitySignup.findUnique({
      where: {
        tenantId_activityId_memberId: { tenantId: ctx.tenant.id, activityId, memberId },
      },
      select: { id: true, status: true },
    });
    if (existing && existing.status !== 'CANCELLED') {
      throw new ConflictError('signup.already_registered', 'You are already signed up');
    }

    const hasRoom = locked.capacity === null || locked.registered_count + seats <= locked.capacity;
    if (!hasRoom && !locked.waitlist_enabled) {
      throw new ConflictError('activity.capacity_reached', 'This activity is full');
    }

    const status = hasRoom ? ('REGISTERED' as const) : ('WAITLISTED' as const);
    const waitlistPosition = hasRoom ? null : locked.waitlist_count + 1;

    const data = {
      status,
      waitlistPosition,
      guestCount: input.guestCount,
      comment: input.comment ?? null,
      registeredAt: new Date(),
      cancelledAt: null,
      cancelledBy: null,
    };

    const signup = existing
      ? await uow.tx.activitySignup.update({
          where: { id: existing.id },
          data,
          select: { id: true },
        })
      : await uow.tx.activitySignup.create({
          data: { tenantId: ctx.tenant.id, activityId, memberId, ...data },
          select: { id: true },
        });

    // Counters are denormalised onto the activity; they are only ever changed
    // under the row lock taken above, so they cannot drift.
    await uow.tx.activity.update({
      where: { id: activityId },
      data: hasRoom
        ? { registeredCount: { increment: seats } }
        : { waitlistCount: { increment: 1 } },
    });

    let chargeId: string | null = null;
    let onTab = false;
    if (hasRoom && locked.requires_payment && locked.price_cents) {
      const created = await createActivityCharge(uow, ctx, {
        memberId,
        signupId: signup.id,
        title: locked.title,
        startsAt: locked.starts_at,
        priceCents: locked.price_cents,
        seats,
        currency: locked.currency,
      });
      chargeId = created.chargeId;
      onTab = created.onTab;
    }

    if (hasRoom) {
      await queueSignupConfirmation(uow, ctx, {
        signupId: signup.id,
        activityId,
        memberId,
        title: locked.title,
        startsAt: locked.starts_at,
        locationName: locked.location_name,
        guestCount: input.guestCount,
      });
    }

    uow.publish({
      type: hasRoom ? 'signup.created' : 'signup.waitlisted',
      payload: { signupId: signup.id, activityId, memberId, status },
    });
    await recordAudit(uow, ctx, {
      action: 'signup.created',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      after: { activityId, memberId, status, guestCount: input.guestCount },
    });

    return { signupId: signup.id, status, waitlistPosition, chargeId, onTab };
  });
}

/**
 * Cancels a signup and, if a seat came free, promotes the first person on the
 * waiting list — inside the same transaction and under the same row lock, so
 * the seat cannot be taken twice.
 */
export async function cancelSignup(
  ctx: ServiceContext,
  activityId: string,
  memberId: string,
  input: { reason?: string | undefined } = {},
): Promise<void> {
  const target = resolveTargetMember(ctx, memberId);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const [locked] = await uow.tx.$queryRaw<
      Array<{
        id: string;
        cancellation_deadline: Date | null;
        capacity: number | null;
        registered_count: number;
        title: string;
        starts_at: Date;
      }>
    >`
      SELECT id, cancellation_deadline, capacity, registered_count, title, starts_at
      FROM activities
      WHERE id = ${activityId}::uuid
      FOR UPDATE
    `;
    if (!locked) throw new NotFoundError('Activity');

    const signup = await uow.tx.activitySignup.findUnique({
      where: {
        tenantId_activityId_memberId: { tenantId: ctx.tenant.id, activityId, memberId: target },
      },
      select: { id: true, status: true, guestCount: true, waitlistPosition: true },
    });
    if (!signup || signup.status === 'CANCELLED') throw new NotFoundError('Signup');

    const isOrganiser = can(ctx.actor, PERMISSIONS.SIGNUPS_MANAGE);
    if (!isOrganiser && locked.cancellation_deadline && locked.cancellation_deadline < new Date()) {
      throw new ConflictError(
        'signup.cancellation_closed',
        'The cancellation deadline for this activity has passed',
      );
    }

    await uow.tx.activitySignup.update({
      where: { id: signup.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
        waitlistPosition: null,
      },
    });

    await retractActivityCharges(uow, ctx, { signupId: signup.id });

    if (signup.status === 'WAITLISTED') {
      await uow.tx.activity.update({
        where: { id: activityId },
        data: { waitlistCount: { decrement: 1 } },
      });
      // Close the gap so positions stay 1..n.
      if (signup.waitlistPosition !== null) {
        await uow.tx.activitySignup.updateMany({
          where: {
            activityId,
            status: 'WAITLISTED',
            waitlistPosition: { gt: signup.waitlistPosition },
          },
          data: { waitlistPosition: { decrement: 1 } },
        });
      }
    } else {
      const freed = 1 + signup.guestCount;
      await uow.tx.activity.update({
        where: { id: activityId },
        data: { registeredCount: { decrement: freed } },
      });
      await promoteFromWaitlist(uow, ctx, {
        activityId,
        title: locked.title,
        startsAt: locked.starts_at,
        capacity: locked.capacity,
        registeredCount: locked.registered_count - freed,
      });
    }

    uow.publish({
      type: 'signup.cancelled',
      payload: { signupId: signup.id, activityId, memberId: target },
    });
    await recordAudit(uow, ctx, {
      action: 'signup.cancelled',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      after: { reason: input.reason ?? null, byOrganiser: isOrganiser },
    });
  });
}

/**
 * Fills freed seats from the front of the waiting list. Promotes as many people
 * as fit, since a cancelled signup with guests can free several seats.
 */
export async function promoteFromWaitlist(
  uow: UnitOfWork,
  ctx: ServiceContext,
  activity: {
    activityId: string;
    title: string;
    startsAt: Date;
    capacity: number | null;
    registeredCount: number;
  },
): Promise<void> {
  if (activity.capacity === null) return;

  let available = activity.capacity - activity.registeredCount;
  if (available <= 0) return;

  const pricing = await uow.tx.activity.findUnique({
    where: { id: activity.activityId },
    select: { requiresPayment: true, priceCents: true, currency: true },
  });

  const waiting = await uow.tx.activitySignup.findMany({
    where: { activityId: activity.activityId, status: 'WAITLISTED' },
    orderBy: { waitlistPosition: 'asc' },
    select: {
      id: true,
      memberId: true,
      guestCount: true,
      member: { select: { email: true, firstName: true } },
    },
  });

  for (const candidate of waiting) {
    const seats = 1 + candidate.guestCount;
    // Someone bringing three guests does not jump ahead when only one seat is
    // free; they keep their place and we look no further, to preserve order.
    if (seats > available) break;

    await uow.tx.activitySignup.update({
      where: { id: candidate.id },
      data: { status: 'REGISTERED', waitlistPosition: null, promotedAt: new Date() },
    });
    // Someone who waited for a paid activity pays for it too (the signup path only charges
    // members who got a seat straight away).
    if (pricing?.requiresPayment && pricing.priceCents) {
      await createActivityCharge(uow, ctx, {
        memberId: candidate.memberId,
        signupId: candidate.id,
        title: activity.title,
        startsAt: activity.startsAt,
        priceCents: pricing.priceCents,
        seats,
        currency: pricing.currency,
      });
    }
    await uow.tx.activity.update({
      where: { id: activity.activityId },
      data: { registeredCount: { increment: seats }, waitlistCount: { decrement: 1 } },
    });
    available -= seats;

    await queueEmail(uow, ctx, {
      template: 'signup.promoted',
      toEmail: candidate.member.email,
      memberId: candidate.memberId,
      optOutCategory: 'waitlistAlerts',
      vars: {
        title: activity.title,
        whenText: formatWhen(activity.startsAt, ctx.tenant.timezone, ctx.tenant.locale),
        url: tenantUrl(loadEnv(), ctx.tenant, `/activities/${activity.activityId}`),
      },
    });

    uow.publish({
      type: 'signup.promoted',
      payload: {
        signupId: candidate.id,
        activityId: activity.activityId,
        memberId: candidate.memberId,
      },
    });
  }

  // Re-number the remainder so positions stay contiguous.
  const remaining = await uow.tx.activitySignup.findMany({
    where: { activityId: activity.activityId, status: 'WAITLISTED' },
    orderBy: { waitlistPosition: 'asc' },
    select: { id: true },
  });
  for (const [index, signup] of remaining.entries()) {
    await uow.tx.activitySignup.update({
      where: { id: signup.id },
      data: { waitlistPosition: index + 1 },
    });
  }
}

export async function listSignups(ctx: ServiceContext, activityId: string) {
  assertPermission(ctx, PERMISSIONS.SIGNUPS_READ);
  return forTenant(ctx.tenant.id).activitySignup.findMany({
    where: { activityId, status: { not: 'CANCELLED' } },
    orderBy: [{ status: 'asc' }, { waitlistPosition: 'asc' }, { registeredAt: 'asc' }],
    select: {
      id: true,
      status: true,
      waitlistPosition: true,
      guestCount: true,
      comment: true,
      registeredAt: true,
      attendedAt: true,
      member: {
        select: { id: true, firstName: true, namePrefix: true, lastName: true, email: true },
      },
    },
  });
}

export async function markAttendance(
  ctx: ServiceContext,
  activityId: string,
  entries: Array<{ memberId: string; attended: boolean }>,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SIGNUPS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    for (const entry of entries) {
      await uow.tx.activitySignup.updateMany({
        where: {
          activityId,
          memberId: entry.memberId,
          status: { in: ['REGISTERED', 'ATTENDED', 'NO_SHOW'] },
        },
        data: {
          status: entry.attended ? 'ATTENDED' : 'NO_SHOW',
          attendedAt: entry.attended ? new Date() : null,
        },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'signup.attendance_recorded',
      entityType: 'Activity',
      entityId: activityId,
      after: { count: entries.length },
    });
  });
}

/** "Can you make it?" — independent of a binding signup. */
export async function setAvailability(
  ctx: ServiceContext,
  activityId: string,
  memberId: string,
  input: { response: 'YES' | 'NO' | 'MAYBE'; comment?: string | undefined },
): Promise<void> {
  if (!isSelf(ctx.actor, memberId)) assertPermission(ctx, PERMISSIONS.SIGNUPS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.activityAvailability.upsert({
      where: {
        tenantId_activityId_memberId: { tenantId: ctx.tenant.id, activityId, memberId },
      },
      create: {
        tenantId: ctx.tenant.id,
        activityId,
        memberId,
        response: input.response,
        comment: input.comment ?? null,
      },
      update: {
        response: input.response,
        comment: input.comment ?? null,
        respondedAt: new Date(),
      },
    });
  });
}

// --- guards -----------------------------------------------------------------

function resolveTargetMember(ctx: ServiceContext, memberId?: string): string {
  if (!memberId) {
    if (ctx.actor.type !== 'MEMBER') {
      throw new ForbiddenError('A member must be specified', 'member_required');
    }
    return ctx.actor.memberId;
  }
  if (!isSelf(ctx.actor, memberId)) assertPermission(ctx, PERMISSIONS.SIGNUPS_MANAGE);
  return memberId;
}

function assertSignupAllowed(activity: {
  status: string;
  signup_opens_at: Date | null;
  signup_closes_at: Date | null;
  starts_at: Date;
}): void {
  const now = new Date();
  if (activity.status !== 'PUBLISHED') {
    throw new ConflictError('activity.not_open', 'This activity is not open for signups');
  }
  if (activity.signup_opens_at && activity.signup_opens_at > now) {
    throw new ConflictError('signup.not_open_yet', 'Signups have not opened yet');
  }
  const closesAt = activity.signup_closes_at ?? activity.starts_at;
  if (closesAt < now) {
    throw new ConflictError('signup.closed', 'Signups for this activity are closed');
  }
}

async function assertEligible(
  ctx: ServiceContext,
  activityId: string,
  memberId: string,
  visibility: string,
): Promise<void> {
  const db = forTenant(ctx.tenant.id);
  const member = await db.member.findFirst({
    where: { id: memberId, deletedAt: null },
    select: { status: true },
  });
  if (!member) throw new NotFoundError('Member');
  if (!['ACTIVE', 'INACTIVE'].includes(member.status)) {
    throw new ForbiddenError('Only active members can sign up', 'member_not_active');
  }
  if (visibility !== 'RESTRICTED' || can(ctx.actor, PERMISSIONS.SIGNUPS_MANAGE)) return;

  const audiences = await db.activityAudience.findMany({
    where: { activityId },
    select: { groupId: true, committeeId: true, roleId: true },
  });
  const memberships = await memberAudienceIds(ctx.tenant.id, {
    type: 'MEMBER',
    memberId,
    label: '',
    roles: [],
    permissions: [],
    sessionId: '',
  });

  const eligible = audiences.some(
    (audience) =>
      (audience.groupId && memberships.groupIds.includes(audience.groupId)) ||
      (audience.committeeId && memberships.committeeIds.includes(audience.committeeId)) ||
      (audience.roleId && memberships.roleIds.includes(audience.roleId)),
  );
  if (!eligible) {
    throw new ForbiddenError('This activity is not open to you', 'not_in_audience');
  }
}

export interface AvailabilityEntry {
  memberId: string;
  displayName: string;
  response: 'YES' | 'NO' | 'MAYBE';
  comment: string | null;
  respondedAt: string;
}

/** Admin view of the "can you make it?" answers, with totals. */
export async function listAvailability(
  ctx: ServiceContext,
  activityId: string,
): Promise<{ items: AvailabilityEntry[]; counts: Record<'YES' | 'NO' | 'MAYBE', number> }> {
  assertPermission(ctx, PERMISSIONS.SIGNUPS_READ);
  const db = forTenant(ctx.tenant.id);
  const activity = await db.activity.findUnique({
    where: { id: activityId },
    select: { id: true },
  });
  if (!activity) throw new NotFoundError('Activity');
  const rows = await db.activityAvailability.findMany({
    where: { activityId },
    orderBy: [{ respondedAt: 'desc' }],
    select: {
      memberId: true,
      response: true,
      comment: true,
      respondedAt: true,
      member: {
        select: { firstName: true, preferredName: true, namePrefix: true, lastName: true },
      },
    },
  });
  const counts = { YES: 0, NO: 0, MAYBE: 0 };
  for (const row of rows) counts[row.response]++;
  return {
    items: rows.map((r) => ({
      memberId: r.memberId,
      displayName: displayName(r.member),
      response: r.response,
      comment: r.comment,
      respondedAt: r.respondedAt.toISOString(),
    })),
    counts,
  };
}
