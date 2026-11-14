import {
  PERMISSIONS,
  type CreateMembershipTierInput,
  type MembershipTierListQuery,
  type Page,
  type UpdateMembershipTierInput,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  withTenantTransaction,
  type TransactionClient,
} from '@memberadmin/database';
import { assertPermission, canAny } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { diffFields, recordAudit } from './audit-service';

const tierSelect = {
  id: true,
  name: true,
  description: true,
  priceCents: true,
  currency: true,
  billingInterval: true,
  selfServe: true,
  requiresApproval: true,
  requiresStudentVerification: true,
  grantsGroupId: true,
  position: true,
  archivedAt: true,
  createdAt: true,
} satisfies Prisma.MembershipTierSelect;

export type MembershipTierRecord = Prisma.MembershipTierGetPayload<{ select: typeof tierSelect }>;

/**
 * Definitions only: the auto-membership grant on approval and the price at
 * checkout time both live in `member-service` / `billing-service` already.
 */
export async function listTiers(
  ctx: ServiceContext,
  query: MembershipTierListQuery,
): Promise<Page<MembershipTierRecord>> {
  // Definitions are readable by anyone who may read members (they appear on member records),
  // non-public tiers included; the sign-up form editor (settings:manage) needs them too.
  if (!canAny(ctx.actor, [PERMISSIONS.MEMBERSHIPS_MANAGE, PERMISSIONS.SETTINGS_MANAGE])) {
    assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  }
  const db = forTenant(ctx.tenant.id);

  const items = await db.membershipTier.findMany({
    where: query.includeArchived ? {} : { archivedAt: null },
    select: tierSelect,
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function createTier(
  ctx: ServiceContext,
  input: CreateMembershipTierInput,
): Promise<MembershipTierRecord> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    if (input.grantsGroupId) await assertGroupExists(uow.tx, ctx.tenant.id, input.grantsGroupId);

    const tier = await uow.tx.membershipTier.create({
      data: { ...input, tenantId: ctx.tenant.id },
      select: tierSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'tier.created',
      entityType: 'MembershipTier',
      entityId: tier.id,
      after: { name: tier.name, priceCents: tier.priceCents },
    });
    return tier;
  });
}

export async function updateTier(
  ctx: ServiceContext,
  tierId: string,
  input: UpdateMembershipTierInput,
): Promise<MembershipTierRecord> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.membershipTier.findUnique({
      where: { id: tierId },
      select: tierSelect,
    });
    if (!before) throw new NotFoundError('Membership tier');
    if (input.grantsGroupId) await assertGroupExists(uow.tx, ctx.tenant.id, input.grantsGroupId);

    const tier = await uow.tx.membershipTier.update({
      where: { id: tierId },
      data: input,
      select: tierSelect,
    });
    const changes = diffFields(before, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'tier.updated',
        entityType: 'MembershipTier',
        entityId: tierId,
        before: changes.before,
        after: changes.after,
      });
    }
    return tier;
  });
}

/** Archived rather than deleted: existing memberships must keep resolving their tier. */
export async function archiveTier(ctx: ServiceContext, tierId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const tier = await uow.tx.membershipTier.findUnique({
      where: { id: tierId },
      select: { id: true, archivedAt: true },
    });
    if (!tier) throw new NotFoundError('Membership tier');
    if (tier.archivedAt) return;

    await uow.tx.membershipTier.update({ where: { id: tierId }, data: { archivedAt: new Date() } });
    await recordAudit(uow, ctx, {
      action: 'tier.archived',
      entityType: 'MembershipTier',
      entityId: tierId,
    });
  });
}

async function assertGroupExists(
  tx: TransactionClient,
  tenantId: string,
  groupId: string,
): Promise<void> {
  const group = await tx.memberGroup.findUnique({
    where: { tenantId_id: { tenantId, id: groupId } },
    select: { id: true },
  });
  if (!group)
    throw new ValidationError('Unknown group', [
      { path: 'grantsGroupId', message: 'Unknown group' },
    ]);
}
