import {
  PERMISSIONS,
  type BillingPlanSkip,
  type BillingRunView,
  type MemberTabView,
  type TabActivityDetail,
  type TabCollectionMethod,
  type TabItemView,
  type TabMemberRow,
  type TabOverview,
  type TabPlan,
  type TabPlanSkip,
  type TabRunParams,
} from '@memberadmin/contracts';
import { Prisma, forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { assertPermission, assertSelfOrPermission } from '../authz';
import { actorId, systemContext, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import {
  dueTabPeriodKey,
  localDate,
  nextTabBillingDate,
  type ScheduledTabMode,
} from '../finance/tab-schedule';
import { logger } from '../observability/logger';
import { enqueue } from '../queue/queues';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { loadBillingSettings } from './billing-settings-service';
import { createInvoiceInTx } from './invoice-service';
import { loadTabSettings, type TabSettings } from './tab-items';
import { isModuleEnabled } from './module-service';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

export {
  createActivityCharge,
  loadTabSettings,
  releaseTabItemsOfInvoice,
  retractActivityCharges,
} from './tab-items';

/**
 * The activity tab.
 *
 * Money model (kept deliberately small, it reuses invoices, direct debit, bank
 * matching and reminders unchanged):
 *
 *  - A paid signup creates an activity `Charge` with status `ON_TAB` (not a
 *    debt yet: debtors, reminders and the pay views only look at OPEN /
 *    PARTIALLY_PAID).
 *  - A tab run turns ONE member's billable items into ONE invoice. The invoice
 *    owns a `TAB` charge (what payments allocate to); each item flips to
 *    `INVOICED` and points at it via `rolledUpIntoId`. Invoice lines are
 *    per activity.
 *  - The flip `ON_TAB -> INVOICED` is the idempotency guard: an item can be
 *    billed once, whatever happens to the run (retry, crash, two runs).
 *  - Voiding the invoice releases the items back to the tab (they are billed
 *    again); crediting it cancels them. Cancelling a signup whose item was
 *    already invoiced adds a negative `ON_TAB` credit item to the next run.
 */

const LIST_LIMIT = 500;
const TAB_STATUS = 'ON_TAB' as const;

// --- Reading -----------------------------------------------------------------------------------

const itemSelect = {
  id: true,
  memberId: true,
  description: true,
  amountCents: true,
  currency: true,
  createdAt: true,
  signup: {
    select: {
      guestCount: true,
      activity: { select: { id: true, title: true, startsAt: true } },
    },
  },
} satisfies Prisma.ChargeSelect;

type ItemRow = Prisma.ChargeGetPayload<{ select: typeof itemSelect }>;

/** An item is billed once its activity has started; credits are always billable. */
const isBillable = (row: ItemRow, now: Date): boolean =>
  row.amountCents < 0 || !row.signup || row.signup.activity.startsAt <= now;

function toItemView(row: ItemRow, now: Date): TabItemView {
  return {
    id: row.id,
    kind: row.amountCents < 0 ? 'CREDIT' : 'ACTIVITY',
    description: row.description,
    activityId: row.signup?.activity.id ?? null,
    activityTitle: row.signup?.activity.title ?? null,
    startsAt: row.signup?.activity.startsAt.toISOString() ?? null,
    guestCount: row.signup?.guestCount ?? 0,
    amountCents: row.amountCents,
    billable: isBillable(row, now),
  };
}

async function ranPeriods(tenantId: string): Promise<Set<string>> {
  const runs = await forTenant(tenantId).billingRun.findMany({
    where: {
      periodKey: { startsWith: 'tab-' },
      status: { in: ['PENDING', 'RUNNING', 'COMPLETED'] },
    },
    select: { periodKey: true },
    take: 50,
    orderBy: { createdAt: 'desc' },
  });
  return new Set(runs.map((run) => run.periodKey));
}

export async function nextTabDate(
  tenant: TenantContext,
  settings: TabSettings,
  now = new Date(),
): Promise<string | null> {
  if (settings.mode !== 'MONTHLY' && settings.mode !== 'QUARTERLY') return null;
  return nextTabBillingDate(
    settings.mode,
    settings.billingDay,
    localDate(now, tenant.timezone),
    await ranPeriods(tenant.id),
  );
}

/** Which members have an active mandate (and the association can actually collect). */
async function methodsFor(
  tenantId: string,
  memberIds: string[],
): Promise<Map<string, TabCollectionMethod>> {
  const result = new Map<string, TabCollectionMethod>();
  if (memberIds.length === 0) return result;
  const settings = await loadBillingSettings(tenantId);
  const ready = !!(settings.creditorId && settings.creditorIban && settings.creditorName);
  const mandates = ready
    ? await forTenant(tenantId).sepaMandate.findMany({
        where: { memberId: { in: memberIds }, status: 'ACTIVE' },
        select: { memberId: true },
      })
    : [];
  const withMandate = new Set(mandates.map((m) => m.memberId));
  for (const id of memberIds) result.set(id, withMandate.has(id) ? 'DIRECT_DEBIT' : 'PAYMENT_LINK');
  return result;
}

/** A member's own tab, or a member's tab for the board. */
export async function getMemberTab(ctx: ServiceContext, memberId: string): Promise<MemberTabView> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.PAYMENTS_READ);
  const settings = await loadTabSettings(ctx.tenant.id);
  const now = new Date();
  const rows = await forTenant(ctx.tenant.id).charge.findMany({
    where: { memberId, status: TAB_STATUS },
    select: itemSelect,
    orderBy: [{ createdAt: 'asc' }],
    take: LIST_LIMIT,
  });
  const items = rows.map((row) => toItemView(row, now));
  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  const billableCents = items
    .filter((item) => item.billable)
    .reduce((sum, item) => sum + item.amountCents, 0);
  const method = (await methodsFor(ctx.tenant.id, [memberId])).get(memberId) ?? 'PAYMENT_LINK';
  return {
    mode: settings.mode,
    currency: ctx.tenant.currency,
    items,
    totalCents,
    billableCents,
    nextBillingDate: await nextTabDate(ctx.tenant, settings, now),
    collectionMethod: method,
    minimumCents: settings.minimumCents,
    belowMinimum: billableCents > 0 && billableCents < settings.minimumCents,
  };
}

const memberSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
  status: true,
  deletedAt: true,
  anonymizedAt: true,
} as const;

/** Members who are not (or no longer) active: their tab is billed whatever the minimum says. */
const isFinalMember = (status: string): boolean => status !== 'ACTIVE' && status !== 'INACTIVE';

/** Everything open on the tab, per member and per activity. */
export async function getTabOverview(ctx: ServiceContext): Promise<TabOverview> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const settings = await loadTabSettings(ctx.tenant.id);
  const now = new Date();
  const rows = await forTenant(ctx.tenant.id).charge.findMany({
    where: { status: TAB_STATUS },
    select: { ...itemSelect, member: { select: memberSelect } },
    take: 5000,
  });
  const methods = await methodsFor(ctx.tenant.id, [...new Set(rows.map((r) => r.memberId))]);

  const members = new Map<string, TabMemberRow>();
  const activities = new Map<
    string,
    { title: string; startsAt: Date; count: number; total: number }
  >();
  for (const row of rows) {
    const entry =
      members.get(row.memberId) ??
      ({
        memberId: row.memberId,
        displayName: row.member.anonymizedAt ? '—' : displayName(row.member),
        itemCount: 0,
        totalCents: 0,
        billableCents: 0,
        collectionMethod: methods.get(row.memberId) ?? 'PAYMENT_LINK',
        final: isFinalMember(row.member.status),
      } satisfies TabMemberRow);
    entry.itemCount += 1;
    entry.totalCents += row.amountCents;
    if (isBillable(row, now)) entry.billableCents += row.amountCents;
    members.set(row.memberId, entry);

    const activity = row.signup?.activity;
    if (activity && row.amountCents > 0) {
      const a = activities.get(activity.id) ?? {
        title: activity.title,
        startsAt: activity.startsAt,
        count: 0,
        total: 0,
      };
      a.count += 1;
      a.total += row.amountCents;
      activities.set(activity.id, a);
    }
  }
  const memberRows = [...members.values()].sort((a, b) => b.totalCents - a.totalCents);
  return {
    mode: settings.mode,
    currency: ctx.tenant.currency,
    totalCents: memberRows.reduce((sum, m) => sum + m.totalCents, 0),
    billableCents: memberRows.reduce((sum, m) => sum + m.billableCents, 0),
    memberCount: memberRows.length,
    nextBillingDate: await nextTabDate(ctx.tenant, settings, now),
    members: memberRows,
    activities: [...activities.entries()]
      .map(([activityId, a]) => ({
        activityId,
        title: a.title,
        startsAt: a.startsAt.toISOString(),
        itemCount: a.count,
        totalCents: a.total,
      }))
      .sort((a, b) => b.startsAt.localeCompare(a.startsAt)),
  };
}

/** Who still owes for one activity: on the tab, on an open invoice, or already paid. */
export async function getActivityTab(
  ctx: ServiceContext,
  activityId: string,
): Promise<TabActivityDetail> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const db = forTenant(ctx.tenant.id);
  const activity = await db.activity.findUnique({
    where: { id: activityId },
    select: { id: true, title: true, startsAt: true },
  });
  if (!activity) throw new NotFoundError('Activity');
  const rows = await db.charge.findMany({
    where: {
      source: 'ACTIVITY',
      amountCents: { gt: 0 },
      signup: { activityId },
      status: { in: [TAB_STATUS, 'INVOICED', 'OPEN', 'PARTIALLY_PAID', 'PAID'] },
    },
    select: {
      id: true,
      status: true,
      amountCents: true,
      paidCents: true,
      voidedAt: true,
      member: { select: memberSelect },
      signup: { select: { guestCount: true } },
      rolledUpInto: {
        select: {
          invoice: {
            select: {
              id: true,
              number: true,
              status: true,
              paidCents: true,
              totalCents: true,
              creditedCents: true,
            },
          },
        },
      },
    },
    take: LIST_LIMIT,
  });
  return {
    activityId: activity.id,
    title: activity.title,
    startsAt: activity.startsAt.toISOString(),
    debtors: rows
      .map((row) => {
        const invoice = row.rolledUpInto?.invoice ?? null;
        const state =
          row.status === TAB_STATUS
            ? ('ON_TAB' as const)
            : row.status === 'PAID' || (invoice && invoiceOpenCents(invoice) === 0)
              ? ('PAID' as const)
              : ('OPEN' as const);
        return {
          memberId: row.member.id,
          displayName: row.member.anonymizedAt ? '—' : displayName(row.member),
          guestCount: row.signup?.guestCount ?? 0,
          amountCents: row.amountCents,
          state,
          invoiceNumber: invoice?.number ?? null,
          invoiceId: invoice?.id ?? null,
        };
      })
      .sort((a, b) => a.state.localeCompare(b.state) || a.displayName.localeCompare(b.displayName)),
  };
}

// --- Planning ------------------------------------------------------------------------------------

interface InternalMemberPlan {
  memberId: string;
  displayName: string;
  chargeIds: string[];
  lines: Array<{ description: string; unitCents: number }>;
  totalCents: number;
}

interface InternalTabPlan {
  plan: TabPlan;
  members: InternalMemberPlan[];
  skipped: TabPlanSkip[];
}

const formatLineDate = (date: Date, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(date);

function lineDescription(row: ItemRow, tenant: TenantContext): string {
  const nl = tenant.locale.toLowerCase().startsWith('nl');
  const title = row.signup?.activity.title ?? row.description;
  const when = row.signup
    ? ` (${formatLineDate(row.signup.activity.startsAt, tenant.locale, tenant.timezone)})`
    : '';
  const guests = row.signup?.guestCount
    ? nl
      ? `, jij + ${row.signup.guestCount} ${row.signup.guestCount === 1 ? 'gast' : 'gasten'}`
      : `, you + ${row.signup.guestCount} ${row.signup.guestCount === 1 ? 'guest' : 'guests'}`
    : '';
  const text = `${title}${when}${guests}`;
  return (row.amountCents < 0 ? `${nl ? 'Creditering' : 'Credit'}: ${text}` : text).slice(0, 300);
}

/**
 * Who would be billed what, and who is skipped and why. A pure read: the
 * preview and the executor use the same function, so what is previewed is what runs.
 */
export async function computeTabPlan(
  tenant: TenantContext,
  params: Pick<TabRunParams, 'memberIds' | 'includeBelowMinimum'>,
  now: Date = new Date(),
): Promise<InternalTabPlan> {
  const db = forTenant(tenant.id);
  const settings = await loadTabSettings(tenant.id);
  const rows = await db.charge.findMany({
    where: {
      status: TAB_STATUS,
      ...(params.memberIds ? { memberId: { in: params.memberIds } } : {}),
    },
    select: { ...itemSelect, member: { select: memberSelect } },
    orderBy: [{ memberId: 'asc' }, { createdAt: 'asc' }],
  });

  const byMember = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!isBillable(row, now)) continue;
    byMember.set(row.memberId, [...(byMember.get(row.memberId) ?? []), row]);
  }
  const methods = await methodsFor(tenant.id, [...byMember.keys()]);

  const members: InternalMemberPlan[] = [];
  const skipped: TabPlanSkip[] = [];
  for (const [memberId, items] of byMember) {
    const member = items[0]!.member;
    const name = member.anonymizedAt ? '—' : displayName(member);
    const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
    const skip = (reason: TabPlanSkip['reason']): void => {
      skipped.push({ memberId, displayName: name, reason, totalCents });
    };
    if (member.anonymizedAt) skip('member_anonymised');
    else if (member.deletedAt) skip('member_trashed');
    else if (totalCents === 0) skip('zero_total');
    else if (totalCents < 0) skip('credit_balance');
    else if (
      !params.includeBelowMinimum &&
      !isFinalMember(member.status) &&
      totalCents < settings.minimumCents
    ) {
      skip('below_minimum');
    } else {
      members.push({
        memberId,
        displayName: name,
        chargeIds: items.map((item) => item.id),
        lines: items.map((item) => ({
          description: lineDescription(item, tenant),
          unitCents: item.amountCents,
        })),
        totalCents,
      });
    }
  }

  const plan: TabPlan = {
    currency: tenant.currency,
    invoiceCount: members.length,
    totalCents: members.reduce((sum, m) => sum + m.totalCents, 0),
    items: members.slice(0, LIST_LIMIT).map((m) => ({
      memberId: m.memberId,
      displayName: m.displayName,
      totalCents: m.totalCents,
      lineCount: m.lines.length,
      collectionMethod: methods.get(m.memberId) ?? 'PAYMENT_LINK',
    })),
    skipped: skipped.slice(0, LIST_LIMIT),
  };
  return { plan, members, skipped };
}

export async function previewTabRun(ctx: ServiceContext, params: TabRunParams): Promise<TabPlan> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  return (await computeTabPlan(ctx.tenant, params)).plan;
}

// --- Runs -------------------------------------------------------------------------------------------

const pad = (n: number): string => String(n).padStart(2, '0');

/** Manual runs get a key of their own, so they never block the scheduled one. */
function manualPeriodKey(now: Date, timeZone: string): string {
  const d = localDate(now, timeZone);
  return `tab-${d.year}${pad(d.month)}${pad(d.day)}`;
}

async function createRun(
  ctx: ServiceContext,
  params: TabRunParams,
  periodKey: string,
  scheduled: boolean,
): Promise<{ run: BillingRunView; empty: boolean }> {
  const { plan } = await computeTabPlan(ctx.tenant, params);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const running = await uow.tx.billingRun.findFirst({
      where: { status: { in: ['PENDING', 'RUNNING'] } },
      select: { id: true },
    });
    if (running)
      throw new ConflictError(
        'billing_run.in_progress',
        'Another billing run is still in progress',
      );
    const run = await uow.tx.billingRun.create({
      data: {
        tenantId: ctx.tenant.id,
        periodKey,
        params: JSON.parse(
          JSON.stringify({ ...params, kind: 'TAB', scheduled }),
        ) as Prisma.InputJsonValue,
        candidates: plan.invoiceCount + plan.skipped.length,
        currency: ctx.tenant.currency,
        createdById: actorId(ctx.actor),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'tab_run.created',
      entityType: 'BillingRun',
      entityId: run.id,
      after: {
        periodKey,
        scheduled,
        expectedInvoices: plan.invoiceCount,
        expectedCents: plan.totalCents,
      },
    });
    uow.afterCommit(() => enqueue('billing', { tenantId: ctx.tenant.id, runId: run.id }));
    return {
      empty: plan.invoiceCount === 0,
      run: {
        id: run.id,
        kind: 'TAB' as const,
        periodKey,
        status: run.status,
        candidates: run.candidates,
        invoicedCount: 0,
        skippedCount: 0,
        totalCents: 0,
        currency: run.currency,
        error: null,
        createdAt: run.createdAt,
        startedAt: null,
        finishedAt: null,
      },
    };
  });
}

/** "Bill now": the board bills the tab outside the schedule. */
export async function createTabRun(
  ctx: ServiceContext,
  params: TabRunParams,
): Promise<BillingRunView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const { plan } = await computeTabPlan(ctx.tenant, params);
  if (plan.invoiceCount === 0) {
    throw new ConflictError(
      'tab_run.nothing_to_bill',
      'There is nothing to bill on the tab right now',
    );
  }
  return (await createRun(ctx, params, manualPeriodKey(new Date(), ctx.tenant.timezone), false))
    .run;
}

/**
 * Worker entry point of a tab run. Every member is its own transaction and the
 * item status flip is the guard, so a retry after a crash bills nobody twice.
 */
export async function runTabRun(tenantId: string, runId: string): Promise<void> {
  const db = systemClient();
  const run = await db.billingRun.findFirst({ where: { id: runId, tenantId } });
  if (!run || run.status === 'COMPLETED') return;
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
  const ctx = systemContext(tenant, `tab-run:${runId}`);
  const params = run.params as unknown as TabRunParams;

  await withTenantTransaction(tenantId, (uow) =>
    uow.tx.billingRun.update({
      where: { id: runId },
      data: { status: 'RUNNING', startedAt: run.startedAt ?? new Date(), error: null },
    }),
  );

  try {
    const { members, skipped } = await computeTabPlan(tenant, params);
    const nl = tenant.locale.toLowerCase().startsWith('nl');
    const upTo = formatLineDate(new Date(), tenant.locale, tenant.timezone);
    const description = nl ? `Activiteiten t/m ${upTo}` : `Activities up to ${upTo}`;
    const allSkipped: Array<BillingPlanSkip | TabPlanSkip> = [...skipped];
    let invoiced = 0;
    let totalCents = 0;

    for (const member of members) {
      try {
        const created = await withTenantTransaction(tenantId, async (uow) => {
          // Claim the items. If any changed since the plan (cancelled, already billed), roll back and skip.
          const claimed = await uow.tx.charge.updateMany({
            where: { id: { in: member.chargeIds }, status: TAB_STATUS },
            data: { status: 'INVOICED' },
          });
          if (claimed.count !== member.chargeIds.length) throw new TabChangedError();
          const invoice = await createInvoiceInTx(uow, ctx, {
            memberId: member.memberId,
            lines: member.lines,
            description,
            sendEmail: params.sendEmails,
            billingRunId: runId,
            periodKey: run.periodKey,
            chargeSource: 'TAB',
          });
          await uow.tx.charge.updateMany({
            where: { id: { in: member.chargeIds } },
            data: { rolledUpIntoId: invoice.chargeId },
          });
          return invoice;
        });
        invoiced += 1;
        totalCents += created.totalCents;
      } catch (error) {
        if (error instanceof TabChangedError) {
          allSkipped.push({
            memberId: member.memberId,
            displayName: member.displayName,
            reason: 'changed',
            totalCents: member.totalCents,
          } as never);
          continue;
        }
        throw error;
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
          periodKey: run.periodKey,
          invoiced,
          totalCents,
          skipped: allSkipped.length,
        },
      });
      await recordAudit(uow, ctx, {
        action: 'tab_run.completed',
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

class TabChangedError extends Error {
  constructor() {
    super('tab items changed while billing');
  }
}

/**
 * Daily scheduler (worker): starts the run of the current period when the
 * billing day has arrived and no run exists for it yet. A missed day is caught
 * up on a later day of the same period. Returns the number of runs started.
 */
export async function startDueTabRuns(now: Date = new Date()): Promise<number> {
  const tenants = await systemClient().tenant.findMany({
    where: {
      deletedAt: null,
      status: { in: ['TRIAL', 'ACTIVE'] },
      billingSettings: { tabMode: { in: ['MONTHLY', 'QUARTERLY'] } },
    },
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
  let started = 0;
  for (const tenant of tenants) {
    try {
      if (!(await isModuleEnabled(tenant, 'tab'))) continue;
      const settings = await loadTabSettings(tenant.id);
      if (settings.mode !== 'MONTHLY' && settings.mode !== 'QUARTERLY') continue;
      const key = dueTabPeriodKey(
        settings.mode as ScheduledTabMode,
        settings.billingDay,
        localDate(now, tenant.timezone),
        await ranPeriods(tenant.id),
      );
      if (!key) continue;
      const ctx = systemContext(tenant, 'scheduler:tab');
      const params: TabRunParams = { includeBelowMinimum: false, sendEmails: true };
      // Even with nothing to bill the run is recorded: it marks the period as done, so items that
      // arrive later wait for the next billing day instead of being billed on an arbitrary one.
      const { empty } = await createRun(ctx, params, key, true);
      started += empty ? 0 : 1;
      logger.info({ tenantId: tenant.id, key, empty }, 'tab run started');
    } catch (error) {
      logger.error({ err: error, tenantId: tenant.id }, 'scheduled tab run failed to start');
    }
  }
  return started;
}

/** Bills what a member who is leaving still owes for activities that have taken place. */
export async function queueFinalTab(tenant: TenantContext, memberId: string): Promise<void> {
  try {
    const settings = await loadTabSettings(tenant.id);
    if (settings.mode === 'OFF') return;
    const params: TabRunParams = {
      memberIds: [memberId],
      includeBelowMinimum: true,
      sendEmails: true,
    };
    const { plan } = await computeTabPlan(tenant, params);
    if (plan.invoiceCount === 0) return;
    await createRun(
      systemContext(tenant, 'resignation:final-tab'),
      params,
      manualPeriodKey(new Date(), tenant.timezone),
      false,
    );
  } catch (error) {
    // Never fail a resignation over this. If another run is busy the member is picked up by the
    // next one: members who left skip the minimum.
    logger.warn({ err: error, tenantId: tenant.id, memberId }, 'final tab run not started');
  }
}

/** The treasurer gives up on a tab (e.g. an anonymised member): items are written off, not deleted. */
export async function writeOffTab(
  ctx: ServiceContext,
  memberId: string,
  reason?: string,
): Promise<{ writtenOff: number }> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const result = await uow.tx.charge.updateMany({
      where: { memberId, status: TAB_STATUS },
      data: { status: 'WRITTEN_OFF', voidedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'tab.written_off',
      entityType: 'Member',
      entityId: memberId,
      after: { items: result.count, reason: reason ?? null },
    });
    return { writtenOff: result.count };
  });
}
