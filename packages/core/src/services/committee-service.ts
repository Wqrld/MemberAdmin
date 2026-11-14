import {
  PERMISSIONS,
  type CommitteeListQuery,
  type CommitteeMembershipInput,
  type CreateCommitteeInput,
  type Page,
  type UpdateCommitteeInput,
  type UpdateCommitteeMembershipInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { diffFields, recordAudit } from './audit-service';
import { slugify } from './activity-service';
import { privacyRestricts } from './privacy-service';

const committeeSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  email: true,
  archivedAt: true,
  createdAt: true,
} satisfies Prisma.CommitteeSelect;

export type CommitteeRecord = Prisma.CommitteeGetPayload<{ select: typeof committeeSelect }> & {
  /** Current seats (started, not ended). */
  memberCount: number;
};

/** A seat that is held right now. */
const currentSeat = (now = new Date()): Prisma.CommitteeMembershipWhereInput => ({
  startedAt: { lte: now },
  OR: [{ endedAt: null }, { endedAt: { gt: now } }],
});

async function withMemberCounts<T extends { id: string }>(
  tenantId: string,
  rows: T[],
): Promise<Array<T & { memberCount: number }>> {
  if (rows.length === 0) return [];
  const counts = await forTenant(tenantId).committeeMembership.groupBy({
    by: ['committeeId'],
    where: {
      committeeId: { in: rows.map((r) => r.id) },
      member: { deletedAt: null },
      ...currentSeat(),
    },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.committeeId, c._count._all]));
  return rows.map((row) => ({ ...row, memberCount: byId.get(row.id) ?? 0 }));
}

export interface CommitteeMemberRecord {
  memberId: string;
  role: string;
  startedAt: Date;
  endedAt: Date | null;
  firstName: string;
  lastName: string;
}

export async function listCommittees(
  ctx: ServiceContext,
  query: CommitteeListQuery,
): Promise<Page<CommitteeRecord>> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_READ);
  const db = forTenant(ctx.tenant.id);

  const items = await db.committee.findMany({
    where: query.includeArchived ? {} : { archivedAt: null },
    select: committeeSelect,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: await withMemberCounts(ctx.tenant.id, page),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getCommittee(
  ctx: ServiceContext,
  committeeId: string,
): Promise<CommitteeRecord & { members: CommitteeMemberRecord[]; membersHidden: boolean }> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_READ);
  const committee = await forTenant(ctx.tenant.id).committee.findUnique({
    where: { id: committeeId },
    select: {
      ...committeeSelect,
      memberships: {
        where: currentSeat(),
        select: {
          memberId: true,
          role: true,
          startedAt: true,
          endedAt: true,
          member: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
  if (!committee) throw new NotFoundError('Committee');

  const { memberships, ...fields } = committee;
  // Privacy mode: the roster is for the board and the committee itself.
  const selfId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  const membersHidden =
    !memberships.some((m) => m.memberId === selfId) &&
    (await privacyRestricts(ctx, [PERMISSIONS.COMMITTEES_WRITE]));
  if (membersHidden) {
    return { ...fields, memberCount: memberships.length, members: [], membersHidden };
  }
  return {
    ...fields,
    membersHidden,
    memberCount: memberships.length,
    members: memberships.map((m) => ({
      memberId: m.memberId,
      role: m.role,
      startedAt: m.startedAt,
      endedAt: m.endedAt,
      firstName: m.member.firstName,
      lastName: m.member.lastName,
    })),
  };
}

export async function createCommittee(
  ctx: ServiceContext,
  input: CreateCommitteeInput,
): Promise<CommitteeRecord> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);
  const slug = input.slug ?? slugify(input.name);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const taken = await uow.tx.committee.findUnique({
      where: { tenantId_slug: { tenantId: ctx.tenant.id, slug } },
      select: { id: true },
    });
    if (taken) throw new ConflictError('committee.slug_taken', 'That slug is already in use');

    const committee = await uow.tx.committee.create({
      data: {
        tenantId: ctx.tenant.id,
        name: input.name,
        slug,
        description: input.description ?? null,
        email: input.email ?? null,
      },
      select: committeeSelect,
    });

    uow.publish({
      type: 'committee.created',
      payload: { committeeId: committee.id, name: committee.name },
    });
    await recordAudit(uow, ctx, {
      action: 'committee.created',
      entityType: 'Committee',
      entityId: committee.id,
      after: { name: committee.name, slug: committee.slug },
    });
    return { ...committee, memberCount: 0 };
  });
}

export async function updateCommittee(
  ctx: ServiceContext,
  committeeId: string,
  input: UpdateCommitteeInput,
): Promise<CommitteeRecord> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.committee.findUnique({
      where: { id: committeeId },
      select: committeeSelect,
    });
    if (!before) throw new NotFoundError('Committee');

    if (input.slug && input.slug !== before.slug) {
      const taken = await uow.tx.committee.findUnique({
        where: { tenantId_slug: { tenantId: ctx.tenant.id, slug: input.slug } },
        select: { id: true },
      });
      if (taken) throw new ConflictError('committee.slug_taken', 'That slug is already in use');
    }

    const committee = await uow.tx.committee.update({
      where: { id: committeeId },
      data: input,
      select: committeeSelect,
    });

    const changes = diffFields(before, input);
    if (changes) {
      uow.publish({ type: 'committee.updated', payload: { committeeId } });
      await recordAudit(uow, ctx, {
        action: 'committee.updated',
        entityType: 'Committee',
        entityId: committeeId,
        before: changes.before,
        after: changes.after,
      });
    }
    const [withCount] = await withMemberCounts(ctx.tenant.id, [committee]);
    return withCount!;
  });
}

/** Committees are archived, never deleted: past activities and minutes must keep resolving. */
export async function archiveCommittee(ctx: ServiceContext, committeeId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const committee = await uow.tx.committee.findUnique({
      where: { id: committeeId },
      select: { id: true, archivedAt: true },
    });
    if (!committee) throw new NotFoundError('Committee');
    if (committee.archivedAt) return;

    await uow.tx.committee.update({ where: { id: committeeId }, data: { archivedAt: new Date() } });
    uow.publish({ type: 'committee.deleted', payload: { committeeId } });
    await recordAudit(uow, ctx, {
      action: 'committee.archived',
      entityType: 'Committee',
      entityId: committeeId,
    });
  });
}

function assertSeatDates(startedAt: Date | undefined, endedAt: Date | null | undefined): void {
  if (startedAt && endedAt && endedAt < startedAt) {
    throw new ValidationError('The end date is before the start date', [
      { path: 'endedAt', message: 'Must not be before startedAt' },
    ]);
  }
}

export async function addCommitteeMember(
  ctx: ServiceContext,
  committeeId: string,
  input: CommitteeMembershipInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);
  assertSeatDates(input.startedAt, input.endedAt);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const committee = await uow.tx.committee.findUnique({
      where: { id: committeeId },
      select: { id: true, archivedAt: true },
    });
    if (!committee || committee.archivedAt) throw new NotFoundError('Committee');

    // A seat that is still open (no end, or ending in the future) is changed instead of duplicated.
    const existing = await uow.tx.committeeMembership.findFirst({
      where: {
        committeeId,
        memberId: input.memberId,
        OR: [{ endedAt: null }, { endedAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (existing) {
      await uow.tx.committeeMembership.update({
        where: { id: existing.id },
        data: {
          role: input.role,
          ...(input.startedAt ? { startedAt: input.startedAt } : {}),
          ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
        },
      });
    } else {
      await uow.tx.committeeMembership.create({
        data: {
          tenantId: ctx.tenant.id,
          committeeId,
          memberId: input.memberId,
          role: input.role,
          ...(input.startedAt ? { startedAt: input.startedAt } : {}),
          endedAt: input.endedAt ?? null,
        },
      });
    }

    await recordAudit(uow, ctx, {
      action: 'committee.member_added',
      entityType: 'Committee',
      entityId: committeeId,
      after: {
        memberId: input.memberId,
        role: input.role,
        startedAt: input.startedAt?.toISOString() ?? null,
        endedAt: input.endedAt?.toISOString() ?? null,
      },
    });
  });
}

/** Changes the role and/or dates of a member's current seat. */
export async function updateCommitteeMember(
  ctx: ServiceContext,
  committeeId: string,
  memberId: string,
  input: UpdateCommitteeMembershipInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);
  assertSeatDates(input.startedAt, input.endedAt);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const seat = await uow.tx.committeeMembership.findFirst({
      where: {
        committeeId,
        memberId,
        OR: [{ endedAt: null }, { endedAt: { gt: new Date() } }],
      },
      orderBy: { startedAt: 'desc' },
      select: { id: true, role: true, startedAt: true, endedAt: true },
    });
    if (!seat) throw new NotFoundError('Committee membership');
    assertSeatDates(
      input.startedAt ?? seat.startedAt,
      input.endedAt === undefined ? seat.endedAt : input.endedAt,
    );

    await uow.tx.committeeMembership.update({
      where: { id: seat.id },
      data: {
        ...(input.role ? { role: input.role } : {}),
        ...(input.startedAt ? { startedAt: input.startedAt } : {}),
        ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'committee.member_updated',
      entityType: 'Committee',
      entityId: committeeId,
      before: { memberId, role: seat.role },
      after: {
        memberId,
        ...(input.role ? { role: input.role } : {}),
        ...(input.startedAt ? { startedAt: input.startedAt.toISOString() } : {}),
        ...(input.endedAt !== undefined ? { endedAt: input.endedAt?.toISOString() ?? null } : {}),
      },
    });
  });
}

export async function removeCommitteeMember(
  ctx: ServiceContext,
  committeeId: string,
  memberId: string,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.COMMITTEES_WRITE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const membership = await uow.tx.committeeMembership.findFirst({
      where: {
        committeeId,
        memberId,
        OR: [{ endedAt: null }, { endedAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!membership) throw new NotFoundError('Committee membership');

    await uow.tx.committeeMembership.update({
      where: { id: membership.id },
      data: { endedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'committee.member_removed',
      entityType: 'Committee',
      entityId: committeeId,
      after: { memberId },
    });
  });
}
