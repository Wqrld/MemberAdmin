import {
  PERMISSIONS,
  type CreateMemberGroupInput,
  type GroupMemberListQuery,
  type GroupMembershipInput,
  type UpdateGroupMembershipInput,
  type MemberGroupListQuery,
  type Page,
  type UpdateMemberGroupInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { actorId } from '../context';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { displayName } from './auth-service';
import { diffFields, recordAudit } from './audit-service';
import { slugify } from './activity-service';
import { currentGroupMembership } from './group-membership';

const groupSelect = {
  id: true,
  kind: true,
  name: true,
  slug: true,
  color: true,
  description: true,
  createdAt: true,
} satisfies Prisma.MemberGroupSelect;

export type MemberGroupRecord = Prisma.MemberGroupGetPayload<{ select: typeof groupSelect }> & {
  /** Current members (started, not ended, not in the trash). */
  memberCount: number;
};

async function withMemberCounts(
  tenantId: string,
  rows: Array<Prisma.MemberGroupGetPayload<{ select: typeof groupSelect }>>,
): Promise<MemberGroupRecord[]> {
  if (rows.length === 0) return [];
  const counts = await forTenant(tenantId).memberGroupMembership.groupBy({
    by: ['groupId'],
    where: {
      groupId: { in: rows.map((r) => r.id) },
      member: { deletedAt: null },
      ...currentGroupMembership(),
    },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.groupId, c._count._all]));
  return rows.map((row) => ({ ...row, memberCount: byId.get(row.id) ?? 0 }));
}

export async function getGroup(ctx: ServiceContext, groupId: string): Promise<MemberGroupRecord> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const row = await forTenant(ctx.tenant.id).memberGroup.findFirst({
    where: { id: groupId },
    select: groupSelect,
  });
  if (!row) throw new NotFoundError('Group');
  return (await withMemberCounts(ctx.tenant.id, [row]))[0]!;
}

/** Reads are open to anyone who can read members: groups are how they're filtered. */
export async function listGroups(
  ctx: ServiceContext,
  query: MemberGroupListQuery,
): Promise<Page<MemberGroupRecord>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const db = forTenant(ctx.tenant.id);

  const items = await db.memberGroup.findMany({
    where: query.kind ? { kind: query.kind } : {},
    select: groupSelect,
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

export async function createGroup(
  ctx: ServiceContext,
  input: CreateMemberGroupInput,
): Promise<MemberGroupRecord> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);
  const slug = input.slug ?? slugify(input.name);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const taken = await uow.tx.memberGroup.findUnique({
      where: { tenantId_slug: { tenantId: ctx.tenant.id, slug } },
      select: { id: true },
    });
    if (taken) throw new ConflictError('group.slug_taken', 'That slug is already in use');

    const group = await uow.tx.memberGroup.create({
      data: {
        tenantId: ctx.tenant.id,
        kind: input.kind,
        name: input.name,
        slug,
        color: input.color ?? null,
        description: input.description ?? null,
      },
      select: groupSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'group.created',
      entityType: 'MemberGroup',
      entityId: group.id,
      after: { name: group.name, kind: group.kind },
    });
    return { ...group, memberCount: 0 };
  });
}

export async function updateGroup(
  ctx: ServiceContext,
  groupId: string,
  input: UpdateMemberGroupInput,
): Promise<MemberGroupRecord> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.memberGroup.findUnique({
      where: { id: groupId },
      select: groupSelect,
    });
    if (!before) throw new NotFoundError('Group');

    if (input.slug && input.slug !== before.slug) {
      const taken = await uow.tx.memberGroup.findUnique({
        where: { tenantId_slug: { tenantId: ctx.tenant.id, slug: input.slug } },
        select: { id: true },
      });
      if (taken) throw new ConflictError('group.slug_taken', 'That slug is already in use');
    }

    const group = await uow.tx.memberGroup.update({
      where: { id: groupId },
      data: input,
      select: groupSelect,
    });
    const changes = diffFields(before, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'group.updated',
        entityType: 'MemberGroup',
        entityId: groupId,
        before: changes.before,
        after: changes.after,
      });
    }
    return (await withMemberCounts(ctx.tenant.id, [group]))[0]!;
  });
}

export async function deleteGroup(ctx: ServiceContext, groupId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const group = await uow.tx.memberGroup.findUnique({
      where: { id: groupId },
      select: { id: true, name: true },
    });
    if (!group) throw new NotFoundError('Group');
    // A team's roster is its group; archive the team instead.
    if (await uow.tx.team.findFirst({ where: { groupId }, select: { id: true } })) {
      throw new ConflictError(
        'group.is_team',
        'This group is the roster of a team; archive the team instead',
      );
    }

    await uow.tx.memberGroupMembership.deleteMany({ where: { groupId } });
    await uow.tx.memberGroup.delete({ where: { id: groupId } });
    await recordAudit(uow, ctx, {
      action: 'group.deleted',
      entityType: 'MemberGroup',
      entityId: groupId,
      before: { name: group.name },
    });
  });
}

// --- Group membership --------------------------------------------------------

const membershipSelect = {
  startedAt: true,
  endedAt: true,
  member: {
    select: { id: true, firstName: true, preferredName: true, namePrefix: true, lastName: true },
  },
} satisfies Prisma.MemberGroupMembershipSelect;

export async function listGroupMembers(
  ctx: ServiceContext,
  groupId: string,
  query: GroupMemberListQuery,
) {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const db = forTenant(ctx.tenant.id);
  const group = await db.memberGroup.findFirst({ where: { id: groupId }, select: { id: true } });
  if (!group) throw new NotFoundError('Group');

  const rows = await db.memberGroupMembership.findMany({
    where: {
      groupId,
      member: { deletedAt: null },
      ...(query.includeEnded ? {} : currentGroupMembership()),
    },
    select: membershipSelect,
    orderBy: [{ member: { lastName: 'asc' } }, { memberId: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor
      ? {
          cursor: {
            tenantId_groupId_memberId: {
              tenantId: ctx.tenant.id,
              groupId,
              memberId: query.cursor,
            },
          },
          skip: 1,
        }
      : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: page.map((row) => ({
      memberId: row.member.id,
      displayName: displayName(row.member),
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    })),
    nextCursor: hasMore ? (page.at(-1)?.member.id ?? null) : null,
  };
}

function assertDateOrder(startedAt: Date, endedAt: Date | null | undefined): void {
  if (endedAt && endedAt < startedAt) {
    throw new ValidationError('The end date is before the start date', [
      { path: 'endedAt', message: 'Must not be before startedAt' },
    ]);
  }
}

/** Adds a member to a group, or re-opens an ended membership with new dates. */
export async function addGroupMember(
  ctx: ServiceContext,
  groupId: string,
  input: GroupMembershipInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);
  const startedAt = input.startedAt ?? new Date();
  assertDateOrder(startedAt, input.endedAt);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const [group, member] = await Promise.all([
      uow.tx.memberGroup.findUnique({ where: { id: groupId }, select: { id: true } }),
      uow.tx.member.findFirst({
        where: { id: input.memberId, deletedAt: null },
        select: { id: true },
      }),
    ]);
    if (!group) throw new NotFoundError('Group');
    if (!member) throw new NotFoundError('Member');

    const key = {
      tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId, memberId: input.memberId },
    };
    const existing = await uow.tx.memberGroupMembership.findUnique({
      where: key,
      select: { endedAt: true },
    });
    if (existing && (!existing.endedAt || existing.endedAt > new Date())) {
      throw new ConflictError('group.already_member', 'This member is already in the group');
    }
    await uow.tx.memberGroupMembership.upsert({
      where: key,
      create: {
        tenantId: ctx.tenant.id,
        groupId,
        memberId: input.memberId,
        startedAt,
        endedAt: input.endedAt ?? null,
        addedBy: actorId(ctx.actor),
      },
      update: { startedAt, endedAt: input.endedAt ?? null },
    });
    await recordAudit(uow, ctx, {
      action: 'group.member_added',
      entityType: 'MemberGroup',
      entityId: groupId,
      after: { memberId: input.memberId, startedAt, endedAt: input.endedAt ?? null },
    });
  });
}

/** Changes the dates of a membership; setting `endedAt` ends it without losing the history. */
export async function updateGroupMembership(
  ctx: ServiceContext,
  groupId: string,
  memberId: string,
  input: UpdateGroupMembershipInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const key = { tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId, memberId } };
    const before = await uow.tx.memberGroupMembership.findUnique({
      where: key,
      select: { startedAt: true, endedAt: true },
    });
    if (!before) throw new NotFoundError('Group membership');

    const startedAt = input.startedAt ?? before.startedAt;
    const endedAt = input.endedAt === undefined ? before.endedAt : input.endedAt;
    assertDateOrder(startedAt, endedAt);

    await uow.tx.memberGroupMembership.update({ where: key, data: { startedAt, endedAt } });
    await recordAudit(uow, ctx, {
      action: 'group.membership_updated',
      entityType: 'MemberGroup',
      entityId: groupId,
      before: { memberId, startedAt: before.startedAt, endedAt: before.endedAt },
      after: { memberId, startedAt, endedAt },
    });
  });
}

/** Removes the membership row entirely (a mistaken add). To keep history, set `endedAt` instead. */
export async function removeGroupMember(
  ctx: ServiceContext,
  groupId: string,
  memberId: string,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.GROUPS_WRITE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const { count } = await uow.tx.memberGroupMembership.deleteMany({
      where: { groupId, memberId },
    });
    if (count === 0) throw new NotFoundError('Group membership');
    await recordAudit(uow, ctx, {
      action: 'group.member_removed',
      entityType: 'MemberGroup',
      entityId: groupId,
      before: { memberId },
    });
  });
}
