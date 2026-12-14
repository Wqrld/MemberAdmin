import {
  PERMISSIONS,
  type DebtorBucket,
  type DebtorList,
  type DebtorListQuery,
  type DebtorRow,
  type FinanceOverview,
} from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { displayName } from './auth-service';
import { isDirectDebitReady, loadBillingSettings } from './billing-settings-service';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

const DAY = 86_400_000;

/** Whole days past due (0 = due today or later is `not_due`). */
export function daysOverdue(dueAt: Date, now: Date): number {
  return Math.floor((now.getTime() - dueAt.getTime()) / DAY);
}

/**
 * Ageing bucket by days overdue: not yet due, 0-30, 31-60, 61-90, 90+.
 * An invoice due in the future is `not_due`; anything past its due date lands
 * in the first overdue bucket (day 0 included).
 */
export function ageBucket(dueAt: Date, now: Date): DebtorBucket {
  if (dueAt.getTime() > now.getTime()) return 'not_due';
  const days = daysOverdue(dueAt, now);
  if (days <= 30) return 'd0_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'd90_plus';
}

const emptyBuckets = (): Record<DebtorBucket, number> => ({
  not_due: 0,
  d0_30: 0,
  d31_60: 0,
  d61_90: 0,
  d90_plus: 0,
});

export async function listDebtors(
  ctx: ServiceContext,
  query: DebtorListQuery,
  now = new Date(),
): Promise<DebtorList> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const db = forTenant(ctx.tenant.id);

  const invoices = await db.invoice.findMany({
    where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
    select: {
      memberId: true,
      totalCents: true,
      creditedCents: true,
      paidCents: true,
      dueAt: true,
      member: {
        select: {
          id: true,
          email: true,
          firstName: true,
          preferredName: true,
          namePrefix: true,
          lastName: true,
        },
      },
    },
  });
  const mandates = await db.sepaMandate.findMany({
    where: { status: 'ACTIVE', memberId: { in: [...new Set(invoices.map((i) => i.memberId))] } },
    select: { memberId: true },
  });
  const withMandate = new Set(mandates.map((m) => m.memberId));

  const byMember = new Map<string, DebtorRow>();
  for (const invoice of invoices) {
    const open = invoiceOpenCents(invoice);
    if (open <= 0) continue;
    let row = byMember.get(invoice.memberId);
    if (!row) {
      row = {
        member: {
          id: invoice.member.id,
          displayName: displayName(invoice.member),
          email: invoice.member.email,
        },
        openCents: 0,
        overdueCents: 0,
        invoiceCount: 0,
        oldestDueAt: invoice.dueAt,
        maxDaysOverdue: 0,
        buckets: emptyBuckets(),
        hasMandate: withMandate.has(invoice.memberId),
        lastReminderAt: null,
      };
      byMember.set(invoice.memberId, row);
    }
    const bucket = ageBucket(invoice.dueAt, now);
    row.openCents += open;
    row.invoiceCount += 1;
    row.buckets[bucket] += open;
    if (bucket !== 'not_due') {
      row.overdueCents += open;
      row.maxDaysOverdue = Math.max(row.maxDaysOverdue, daysOverdue(invoice.dueAt, now));
    }
    if (invoice.dueAt < row.oldestDueAt) row.oldestDueAt = invoice.dueAt;
  }

  let rows = [...byMember.values()];
  if (query.bucket) rows = rows.filter((row) => row.buckets[query.bucket!] > 0);
  if (query.overdueOnly) rows = rows.filter((row) => row.overdueCents > 0);
  if (query.minOpenCents) rows = rows.filter((row) => row.openCents >= query.minOpenCents!);
  if (query.hasMandate !== undefined)
    rows = rows.filter((row) => row.hasMandate === query.hasMandate);
  if (query.q) {
    const needle = query.q.toLowerCase();
    rows = rows.filter(
      (row) =>
        row.member.displayName.toLowerCase().includes(needle) || row.member.email.includes(needle),
    );
  }

  const sign = query.direction === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const primary =
      query.sort === 'name'
        ? a.member.displayName.localeCompare(b.member.displayName)
        : query.sort === 'oldest'
          ? a.maxDaysOverdue - b.maxDaysOverdue
          : a.openCents - b.openCents;
    return (primary || a.member.id.localeCompare(b.member.id)) * sign;
  });

  const totals = { openCents: 0, overdueCents: 0, debtors: rows.length, buckets: emptyBuckets() };
  for (const row of rows) {
    totals.openCents += row.openCents;
    totals.overdueCents += row.overdueCents;
    for (const key of Object.keys(row.buckets) as DebtorBucket[])
      totals.buckets[key] += row.buckets[key];
  }

  const offset = query.cursor ? Math.max(0, Number.parseInt(query.cursor, 10) || 0) : 0;
  const items = rows.slice(offset, offset + query.limit);
  return {
    items,
    nextCursor: offset + query.limit < rows.length ? String(offset + query.limit) : null,
    totals,
    currency: ctx.tenant.currency,
  };
}

export async function getFinanceOverview(
  ctx: ServiceContext,
  query: { from?: Date | undefined; to?: Date | undefined },
  now = new Date(),
): Promise<FinanceOverview> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const db = forTenant(ctx.tenant.id);
  const from = query.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = query.to ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 1);
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const open = await db.invoice.findMany({
    where: { status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
    select: { memberId: true, totalCents: true, creditedCents: true, paidCents: true, dueAt: true },
  });
  let openCents = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  for (const invoice of open) {
    const amount = invoiceOpenCents(invoice);
    openCents += amount;
    if (invoice.dueAt < now) {
      overdueCents += amount;
      overdueCount += 1;
    }
  }
  const mandates = await db.sepaMandate.findMany({
    where: { status: 'ACTIVE', memberId: { in: [...new Set(open.map((i) => i.memberId))] } },
    select: { memberId: true },
  });
  const covered = new Set(mandates.map((m) => m.memberId));
  const openWithoutMandate = new Set(
    open.filter((i) => !covered.has(i.memberId)).map((i) => i.memberId),
  );

  const collected = await db.payment.aggregate({
    where: { status: 'PAID', paidAt: { gte: from, lte: to } },
    _sum: { amountCents: true },
    _count: true,
  });
  const upcoming = await db.collectionItem.aggregate({
    where: {
      status: 'PENDING',
      batch: { status: { in: ['CREATED', 'SUBMITTED'] }, requestedCollectionDate: { gte: today } },
    },
    _sum: { amountCents: true },
    _count: true,
  });
  const unmatched = await db.bankLine.aggregate({
    where: { status: 'UNMATCHED' },
    _sum: { amountCents: true },
    _count: true,
  });
  const settings = await loadBillingSettings(ctx.tenant.id);

  return {
    currency: ctx.tenant.currency,
    period: { from, to },
    openCents,
    openCount: open.length,
    overdueCents,
    overdueCount,
    collectedCents: collected._sum.amountCents ?? 0,
    collectedCount: collected._count,
    upcomingCollectionsCents: upcoming._sum.amountCents ?? 0,
    upcomingCollectionsCount: upcoming._count,
    unmatchedBankLines: unmatched._count,
    unmatchedBankCents: unmatched._sum.amountCents ?? 0,
    openWithoutMandateCount: openWithoutMandate.size,
    directDebitReady: isDirectDebitReady(settings),
  };
}
