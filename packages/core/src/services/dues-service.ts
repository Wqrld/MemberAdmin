import {
  PERMISSIONS,
  ageDiscountSchema,
  type BillingPlan,
  type BillingPlanItem,
  type BillingPlanSkip,
  type BillingRunItems,
  type BillingRunParams,
  type BillingRunView,
  type CreateDuesRuleInput,
  type DuesExampleInput,
  type DuesRuleView,
  type Page,
  type UpdateDuesRuleInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { z } from 'zod';
import { assertPermission, canAny } from '../authz';
import { systemContext, actorId, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { computeDuesAmount, parsePeriod, periodKindOf } from '../finance/dues-period';
import { logger } from '../observability/logger';
import { enqueue } from '../queue/queues';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { loadBillingSettings } from './billing-settings-service';
import { createInvoiceInTx, listInvoices } from './invoice-service';
import { runTabRun } from './tab-service';

const LIST_LIMIT = 500;
const ageDiscountsSchema = z.array(ageDiscountSchema);

// --- Rules ----------------------------------------------------------------------------

type RuleRow = Prisma.DuesRuleGetPayload<{
  include: { tier: { select: { name: true; currency: true } } };
}>;

const toRuleView = (row: RuleRow): DuesRuleView => ({
  id: row.id,
  tierId: row.tierId,
  tierName: row.tier.name,
  name: row.name,
  amountCents: row.amountCents,
  currency: row.tier.currency,
  period: row.period,
  ageDiscounts: ageDiscountsSchema.parse(row.ageDiscounts),
  ageReferenceDate: row.ageReferenceDate,
  proRata: row.proRata,
  archivedAt: row.archivedAt,
});

export async function listDuesRules(ctx: ServiceContext): Promise<DuesRuleView[]> {
  if (!canAny(ctx.actor, [PERMISSIONS.PAYMENTS_READ, PERMISSIONS.MEMBERSHIPS_MANAGE])) {
    assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  }
  const rows = await forTenant(ctx.tenant.id).duesRule.findMany({
    where: { archivedAt: null },
    include: { tier: { select: { name: true, currency: true } } },
    orderBy: [{ createdAt: 'asc' }],
  });
  return rows.map(toRuleView);
}

export async function createDuesRule(
  ctx: ServiceContext,
  input: CreateDuesRuleInput,
): Promise<DuesRuleView> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const tier = await uow.tx.membershipTier.findFirst({
      where: { id: input.tierId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!tier) throw new NotFoundError('Membership tier', 'tier_not_found');
    const existing = await uow.tx.duesRule.findFirst({ where: { tierId: tier.id } });
    if (existing) {
      throw new ConflictError(
        'dues_rule.exists',
        'This tier already has a dues rule; edit it instead',
      );
    }
    const row = await uow.tx.duesRule.create({
      data: {
        tenantId: ctx.tenant.id,
        tierId: tier.id,
        name: input.name ?? tier.name,
        amountCents: input.amountCents,
        period: input.period,
        ageDiscounts: input.ageDiscounts as unknown as Prisma.InputJsonValue,
        ageReferenceDate: input.ageReferenceDate ?? null,
        proRata: input.proRata,
      },
      include: { tier: { select: { name: true, currency: true } } },
    });
    await recordAudit(uow, ctx, {
      action: 'dues_rule.created',
      entityType: 'DuesRule',
      entityId: row.id,
      after: { tierId: tier.id, amountCents: input.amountCents, period: input.period },
    });
    return toRuleView(row);
  });
}

export async function updateDuesRule(
  ctx: ServiceContext,
  id: string,
  input: UpdateDuesRuleInput,
): Promise<DuesRuleView> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.duesRule.findFirst({ where: { id, archivedAt: null } });
    if (!before) throw new NotFoundError('Dues rule');
    const data: Prisma.DuesRuleUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.amountCents !== undefined) data.amountCents = input.amountCents;
    if (input.period !== undefined) data.period = input.period;
    if (input.ageDiscounts !== undefined)
      data.ageDiscounts = input.ageDiscounts as unknown as Prisma.InputJsonValue;
    if (input.ageReferenceDate !== undefined) data.ageReferenceDate = input.ageReferenceDate;
    if (input.proRata !== undefined) data.proRata = input.proRata;
    const row = await uow.tx.duesRule.update({
      where: { id },
      data,
      include: { tier: { select: { name: true, currency: true } } },
    });
    await recordAudit(uow, ctx, {
      action: 'dues_rule.updated',
      entityType: 'DuesRule',
      entityId: id,
      before: { amountCents: before.amountCents, period: before.period, proRata: before.proRata },
      after: input as Record<string, unknown>,
    });
    return toRuleView(row);
  });
}

/** Archiving (rather than deleting) keeps the rule readable on historical runs. */
export async function archiveDuesRule(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const rule = await uow.tx.duesRule.findFirst({ where: { id, archivedAt: null } });
    if (!rule) throw new NotFoundError('Dues rule');
    // Unique (tenant, tier): archived rules are deleted so the tier can get a new rule.
    await uow.tx.duesRule.delete({ where: { id } });
    await recordAudit(uow, ctx, {
      action: 'dues_rule.deleted',
      entityType: 'DuesRule',
      entityId: id,
    });
  });
}

/** Worked example for the rule form. */
export function exampleDues(input: DuesExampleInput) {
  const period = parsePeriod(input.periodKey);
  if (!period || period.kind !== input.period) {
    throw new ValidationError('The period does not match the rule type', [
      { path: 'periodKey', message: `Expected a ${input.period} period key` },
    ]);
  }
  const result = computeDuesAmount(
    {
      amountCents: input.amountCents,
      proRata: input.proRata,
      ageDiscounts: input.ageDiscounts,
      ageReferenceDate: input.ageReferenceDate,
    },
    period,
    {
      dateOfBirth: input.dateOfBirth ?? null,
      membershipStartsAt: input.membershipStartsAt ?? null,
    },
  );
  return {
    ...result,
    periodStart: period.start.toISOString().slice(0, 10),
    periodEnd: period.end.toISOString().slice(0, 10),
  };
}

// --- Plan ---------------------------------------------------------------------------------

interface InternalItem extends BillingPlanItem {
  membershipId: string;
  membershipStartsAt: Date;
}

interface InternalPlan {
  plan: BillingPlan;
  items: InternalItem[];
  skipped: BillingPlanSkip[];
  periodStart: Date;
  periodEnd: Date;
}

/**
 * Who would be billed what for a period, and who is skipped and why. Pure read:
 * the preview and the executor both use it, so what you preview is what runs.
 */
export async function computeBillingPlan(
  tenant: TenantContext,
  params: Pick<BillingRunParams, 'periodKey' | 'tierIds'>,
): Promise<InternalPlan> {
  const period = parsePeriod(params.periodKey);
  if (!period) {
    throw new ValidationError('Not a valid billing period', [
      { path: 'periodKey', message: 'Use 2026, 2026-S1, 2026-Q3, 2026-03 or once' },
    ]);
  }
  const db = forTenant(tenant.id);

  const allRules = await db.duesRule.findMany({
    where: {
      archivedAt: null,
      tier: { archivedAt: null },
      ...(params.tierIds ? { tierId: { in: params.tierIds } } : {}),
    },
    include: { tier: { select: { name: true } } },
  });
  const rules = allRules.filter((rule) => rule.period === period.kind);
  const rulesByTier = new Map(rules.map((rule) => [rule.tierId, rule]));

  const members = await db.member.findMany({
    where: { deletedAt: null, status: { in: ['ACTIVE', 'INACTIVE'] } },
    select: {
      id: true,
      status: true,
      firstName: true,
      preferredName: true,
      namePrefix: true,
      lastName: true,
      dateOfBirth: true,
      memberships: {
        where: {
          status: { in: ['PENDING', 'ACTIVE', 'PAST_DUE'] },
          tierId: { in: [...rulesByTier.keys()] },
          startsAt: { lte: period.end },
          OR: [{ endsAt: null }, { endsAt: { gte: period.start } }],
        },
        select: { id: true, tierId: true, startsAt: true },
        orderBy: { startsAt: 'desc' },
      },
    },
    orderBy: { id: 'asc' },
  });

  const billed = await db.invoice.findMany({
    where: {
      dedupeKey: { in: [...rulesByTier.keys()].map((tierId) => `${tierId}:${params.periodKey}`) },
    },
    select: { memberId: true, dedupeKey: true },
  });
  const billedKeys = new Set(billed.map((invoice) => `${invoice.memberId}|${invoice.dedupeKey}`));

  // A membership's own opening charge (created when the member joined a priced
  // tier) already bills that period; billing it again would double-charge. Only
  // charges that are not an invoice's payable side count, and voided ones do not.
  const openingCharges = await db.charge.findMany({
    where: {
      source: 'MEMBERSHIP',
      invoiceId: null,
      voidedAt: null,
      createdAt: { gte: period.start, lte: period.end },
      membershipId: { not: null },
    },
    select: { membershipId: true },
  });
  const chargedMemberships = new Set(openingCharges.map((charge) => charge.membershipId));

  const items: InternalItem[] = [];
  const skipped: BillingPlanSkip[] = [];

  for (const member of members) {
    const name = displayName(member);
    if (member.status !== 'ACTIVE') {
      skipped.push({ memberId: member.id, displayName: name, reason: 'member_not_active' });
      continue;
    }
    if (member.memberships.length === 0) {
      skipped.push({ memberId: member.id, displayName: name, reason: 'no_active_membership' });
      continue;
    }
    const seenTiers = new Set<string>();
    for (const membership of member.memberships) {
      if (seenTiers.has(membership.tierId)) continue;
      seenTiers.add(membership.tierId);
      const rule = rulesByTier.get(membership.tierId)!;
      if (
        billedKeys.has(`${member.id}|${membership.tierId}:${params.periodKey}`) ||
        chargedMemberships.has(membership.id)
      ) {
        skipped.push({
          memberId: member.id,
          displayName: name,
          reason: 'already_billed',
          tierId: membership.tierId,
        });
        continue;
      }
      const amount = computeDuesAmount(
        {
          amountCents: rule.amountCents,
          proRata: rule.proRata,
          ageDiscounts: ageDiscountsSchema.parse(rule.ageDiscounts),
          ageReferenceDate: rule.ageReferenceDate,
        },
        period,
        { dateOfBirth: member.dateOfBirth, membershipStartsAt: membership.startsAt },
      );
      if (amount.amountCents <= 0) {
        skipped.push({
          memberId: member.id,
          displayName: name,
          reason: 'zero_amount',
          tierId: membership.tierId,
        });
        continue;
      }
      items.push({
        memberId: member.id,
        displayName: name,
        tierId: membership.tierId,
        tierName: rule.tier.name,
        amountCents: amount.amountCents,
        listAmountCents: amount.listAmountCents,
        discount: amount.discount,
        membershipId: membership.id,
        membershipStartsAt: membership.startsAt,
      });
    }
  }

  const skippedByReason: Record<string, number> = {};
  for (const skip of skipped)
    skippedByReason[skip.reason] = (skippedByReason[skip.reason] ?? 0) + 1;

  const plan: BillingPlan = {
    periodKey: params.periodKey,
    periodStart: period.start.toISOString().slice(0, 10),
    periodEnd: period.end.toISOString().slice(0, 10),
    currency: tenant.currency,
    rulesUsed: rules.length,
    rulesIgnored: allRules.length - rules.length,
    candidates: members.length,
    invoiceCount: items.length,
    totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
    skippedCount: skipped.length,
    skippedByReason,
    items: items
      .slice(0, LIST_LIMIT)
      .map(({ membershipId: _m, membershipStartsAt: _s, ...rest }) => rest),
    skipped: skipped.slice(0, LIST_LIMIT),
  };
  return { plan, items, skipped, periodStart: period.start, periodEnd: period.end };
}

export async function previewBillingRun(
  ctx: ServiceContext,
  params: BillingRunParams,
): Promise<BillingPlan> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  return (await computeBillingPlan(ctx.tenant, params)).plan;
}

// --- Runs -----------------------------------------------------------------------------------

type RunRow = Prisma.BillingRunGetPayload<Record<string, never>>;

function toRunView(row: RunRow, openCents?: number, withSkipped = false): BillingRunView {
  return {
    id: row.id,
    kind: (row.params as { kind?: string } | null)?.kind === 'TAB' ? 'TAB' : 'DUES',
    periodKey: row.periodKey,
    status: row.status,
    candidates: row.candidates,
    invoicedCount: row.invoicedCount,
    skippedCount: row.skippedCount,
    totalCents: row.totalCents,
    ...(openCents !== undefined ? { openCents } : {}),
    currency: row.currency,
    ...(withSkipped ? { skipped: row.skipped as unknown as BillingPlanSkip[] } : {}),
    error: row.error,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** Creates the run and hands it to the worker; idempotent per (member, tier, period). */
export async function createBillingRun(
  ctx: ServiceContext,
  params: BillingRunParams,
): Promise<BillingRunView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const { plan } = await computeBillingPlan(ctx.tenant, params);
  if (plan.rulesUsed === 0) {
    throw new ConflictError(
      'billing_run.no_rules',
      'No dues rule matches this period type; create a dues rule first',
    );
  }

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const running = await uow.tx.billingRun.findFirst({
      where: { status: { in: ['PENDING', 'RUNNING'] } },
      select: { id: true },
    });
    if (running) {
      throw new ConflictError(
        'billing_run.in_progress',
        'Another billing run is still in progress',
      );
    }
    const run = await uow.tx.billingRun.create({
      data: {
        tenantId: ctx.tenant.id,
        periodKey: params.periodKey,
        params: JSON.parse(JSON.stringify(params)) as Prisma.InputJsonValue,
        candidates: plan.candidates,
        currency: ctx.tenant.currency,
        createdById: actorId(ctx.actor),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'billing_run.created',
      entityType: 'BillingRun',
      entityId: run.id,
      after: {
        periodKey: params.periodKey,
        expectedInvoices: plan.invoiceCount,
        expectedCents: plan.totalCents,
      },
    });
    uow.afterCommit(() => enqueue('billing', { tenantId: ctx.tenant.id, runId: run.id }));
    return toRunView(run);
  });
}

export async function listBillingRuns(
  ctx: ServiceContext,
  query: { limit: number; cursor?: string | undefined },
): Promise<Page<BillingRunView>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const rows = await forTenant(ctx.tenant.id).billingRun.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  const open = await openByRun(
    ctx.tenant.id,
    page.map((r) => r.id),
  );
  return {
    items: page.map((row) => toRunView(row, open.get(row.id) ?? 0)),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getBillingRun(ctx: ServiceContext, id: string): Promise<BillingRunView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const row = await forTenant(ctx.tenant.id).billingRun.findFirst({ where: { id } });
  if (!row) throw new NotFoundError('Billing run');
  const open = await openByRun(ctx.tenant.id, [id]);
  return toRunView(row, open.get(id) ?? 0, true);
}

/**
 * The invoices a run produced (as the invoice list shows them) plus, on the
 * first page, the members it skipped with their display name and reason.
 */
export async function listBillingRunItems(
  ctx: ServiceContext,
  runId: string,
  query: { limit: number; cursor?: string | undefined },
): Promise<BillingRunItems> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const run = await forTenant(ctx.tenant.id).billingRun.findFirst({
    where: { id: runId },
    select: { skipped: true },
  });
  if (!run) throw new NotFoundError('Billing run');
  const invoices = await listInvoices(ctx, { limit: query.limit, cursor: query.cursor, runId });
  return {
    ...invoices,
    skipped: query.cursor ? [] : (run.skipped as unknown as BillingPlanSkip[]),
  };
}

async function openByRun(tenantId: string, runIds: string[]): Promise<Map<string, number>> {
  if (runIds.length === 0) return new Map();
  const rows = await forTenant(tenantId).invoice.groupBy({
    by: ['billingRunId'],
    where: { billingRunId: { in: runIds }, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
    _sum: { totalCents: true, paidCents: true },
  });
  return new Map(
    rows.map((row) => [row.billingRunId!, (row._sum.totalCents ?? 0) - (row._sum.paidCents ?? 0)]),
  );
}

/**
 * Worker entry point. Safe to run again after a crash or retry: every invoice
 * is its own transaction and guarded by the (member, tier, period) key.
 */
export async function runBillingRun(tenantId: string, runId: string): Promise<void> {
  const db = systemClient();
  const run = await db.billingRun.findFirst({ where: { id: runId, tenantId } });
  if (!run) {
    logger.warn({ runId }, 'billing run vanished');
    return;
  }
  if (run.status === 'COMPLETED') return;
  // The activity tab roll-up shares the run table, history and queue; its planner is its own.
  if ((run.params as { kind?: string } | null)?.kind === 'TAB') return runTabRun(tenantId, runId);
  const tenant = await db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
    },
  });
  const ctx = systemContext(tenant, `billing-run:${runId}`);
  const params = run.params as unknown as BillingRunParams;

  await withTenantTransaction(tenantId, (uow) =>
    uow.tx.billingRun.update({
      where: { id: runId },
      data: { status: 'RUNNING', startedAt: run.startedAt ?? new Date(), error: null },
    }),
  );

  try {
    const { items, skipped, periodStart, periodEnd } = await computeBillingPlan(tenant, params);
    const settings = await loadBillingSettings(tenantId);
    const issueDate = params.issueDate ? new Date(params.issueDate) : new Date();
    const dueAt = params.dueAt
      ? new Date(params.dueAt)
      : new Date(
          Date.UTC(issueDate.getUTCFullYear(), issueDate.getUTCMonth(), issueDate.getUTCDate()) +
            settings.paymentTermDays * 86_400_000,
        );

    let invoiced = 0;
    let totalCents = 0;
    const allSkipped = [...skipped];

    for (const item of items) {
      try {
        const created = await withTenantTransaction(tenantId, async (uow) => {
          const exists = await uow.tx.invoice.findFirst({
            where: {
              memberId: item.memberId,
              dedupeKey: `${item.tierId}:${params.periodKey}`,
            },
            select: { id: true },
          });
          if (exists) return null;
          const invoice = await createInvoiceInTx(uow, ctx, {
            memberId: item.memberId,
            lines: [
              {
                description:
                  `${item.tierName} ${params.periodKey === 'once' ? '' : params.periodKey}`.trim(),
                unitCents: item.amountCents,
              },
            ],
            issueDate,
            dueAt,
            sendEmail: params.sendEmails,
            billingRunId: runId,
            tierId: item.tierId,
            periodKey: params.periodKey,
            membershipId: item.membershipId,
          });
          uow.publish({
            type: 'membership.renewed',
            payload: {
              membershipId: item.membershipId,
              memberId: item.memberId,
              tierId: item.tierId,
              invoiceId: invoice.id,
            },
          });
          await uow.tx.membership.update({
            where: { id: item.membershipId },
            data: {
              currentPeriodStart: periodStart,
              currentPeriodEnd: periodEnd < new Date('9000-01-01') ? periodEnd : null,
            },
          });
          return invoice;
        });
        if (created) {
          invoiced += 1;
          totalCents += created.totalCents;
        } else {
          allSkipped.push({
            memberId: item.memberId,
            displayName: item.displayName,
            reason: 'already_billed',
            tierId: item.tierId,
          });
        }
      } catch (error) {
        // A concurrent creation (unique key) is "already billed", not a failure.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          allSkipped.push({
            memberId: item.memberId,
            displayName: item.displayName,
            reason: 'already_billed',
            tierId: item.tierId,
          });
          continue;
        }
        throw error;
      }
      if (invoiced % 25 === 0) {
        await withTenantTransaction(tenantId, (uow) =>
          uow.tx.billingRun.update({
            where: { id: runId },
            data: { invoicedCount: invoiced, totalCents },
          }),
        );
      }
    }

    await withTenantTransaction(tenantId, async (uow) => {
      await uow.tx.billingRun.update({
        where: { id: runId },
        data: {
          status: 'COMPLETED',
          invoicedCount: invoiced,
          totalCents,
          skippedCount: allSkipped.length,
          skipped: allSkipped.slice(0, LIST_LIMIT) as unknown as Prisma.InputJsonValue,
          finishedAt: new Date(),
        },
      });
      uow.publish({
        type: 'billing_run.completed',
        payload: {
          runId,
          periodKey: params.periodKey,
          invoiced,
          totalCents,
          skipped: allSkipped.length,
        },
      });
      await recordAudit(uow, ctx, {
        action: 'billing_run.completed',
        entityType: 'BillingRun',
        entityId: runId,
        after: { invoiced, totalCents, skipped: allSkipped.length },
      });
    });
  } catch (error) {
    await withTenantTransaction(tenantId, (uow) =>
      uow.tx.billingRun.update({
        where: { id: runId },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message.slice(0, 500) : 'unknown',
        },
      }),
    );
    throw error;
  }
}

export { periodKindOf };
