import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import { systemContext, type TenantContext } from '../context';
import { logger } from '../observability/logger';
import { recordAudit } from './audit-service';
import { formatMoney } from './billing-service';
import { loadBillingSettings } from './billing-settings-service';
import { queueEmail } from './mailer';
import { applyStatusChange } from './member-service';
import {
  EXPIRABLE_MEMBERSHIP,
  EXPIRY_WARNING_DAYS,
  NOT_IN_FLIGHT,
  UNPAID_EXPIRY_REASON,
  laterDay,
  localDay,
  localDayAfterDue,
  localDayFromNow,
  localDaysOverdue,
} from './unpaid-dues';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

const DAY = 86_400_000;
const WARNING_TEMPLATE = 'member.expiry-warning';

export interface UnpaidDuesResult {
  warned: number;
  expired: number;
}

/**
 * Warns and then deactivates members whose dues stay unpaid, for associations
 * that turned `expireUnpaidEnabled` on. Runs nightly; safe to run more often.
 *
 * Who qualifies: an ACTIVE member, not exempt, with an open dues invoice (from a
 * billing run, so it has a tier) whose tier has a live membership. Left alone,
 * because someone is already dealing with the debt: members with a partially
 * paid dues invoice, invoices in a pending direct-debit batch, void/credited
 * ones. Invoices without a tier (manual, activity, the activity tab roll-up)
 * never count either way: an overdue tab invoice is chased by reminders, it
 * does not end a membership.
 *
 * Two steps, so it is never a surprise:
 * 1. Once the oldest open invoice is `grace - EXPIRY_WARNING_DAYS` days overdue
 *    the member gets a warning naming the date the membership becomes inactive
 *    (stored on the mail log; at least a week away, even when the setting is
 *    switched on late).
 * 2. From that date, and `grace` days past due, the member becomes INACTIVE
 *    (status history `UNPAID_EXPIRY_REASON`), `unpaidExpiredAt` is set, the
 *    membership EXPIRED and `membership.expired` goes through the outbox.
 *
 * Paying brings them back automatically: see `membership-reactivation`. If the
 * board reactivates a member by hand while the debt is open, the earlier warning
 * is stale and the member gets a fresh one (and another week). Days are counted
 * in the association's timezone.
 */
export async function processUnpaidDues(
  tenant: TenantContext,
  now: Date = new Date(),
): Promise<UnpaidDuesResult> {
  const result: UnpaidDuesResult = { warned: 0, expired: 0 };
  const settings = await loadBillingSettings(tenant.id);
  if (!settings.expireUnpaidEnabled) return result;

  const grace = settings.expireUnpaidGraceDays;
  const warnAt = grace - EXPIRY_WARNING_DAYS;
  const today = localDay(now, tenant.timezone);
  const db = forTenant(tenant.id);

  // Over-fetch by a day (local midnight can shift the boundary); exact days are checked below.
  const invoices = await db.invoice.findMany({
    where: {
      status: 'OPEN',
      tierId: { not: null },
      dueAt: { lte: new Date(now.getTime() - (warnAt - 1) * DAY) },
      member: { deletedAt: null, status: 'ACTIVE', expiryExempt: false },
      ...NOT_IN_FLIGHT,
    },
    orderBy: { dueAt: 'asc' },
    take: 1000,
    select: {
      id: true,
      number: true,
      memberId: true,
      tierId: true,
      dueAt: true,
      totalCents: true,
      creditedCents: true,
      paidCents: true,
      currency: true,
      member: { select: { email: true, firstName: true } },
    },
  });
  const overdue = invoices.filter(
    (invoice) => localDaysOverdue(invoice.dueAt, now, tenant.timezone) >= warnAt,
  );
  if (overdue.length === 0) return result;

  const memberIds = [...new Set(overdue.map((invoice) => invoice.memberId))];
  const [arranged, memberships, warnings, reactivations] = await Promise.all([
    // Only a partly paid DUES invoice means someone is dealing with this debt. A partly paid
    // activity-tab or manual invoice says nothing about the contribution.
    db.invoice.findMany({
      where: { memberId: { in: memberIds }, status: 'PARTIALLY_PAID', tierId: { not: null } },
      select: { memberId: true },
    }),
    db.membership.findMany({
      where: {
        memberId: { in: memberIds },
        status: { in: [...EXPIRABLE_MEMBERSHIP] },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
      select: { memberId: true, tierId: true },
    }),
    db.emailMessage.findMany({
      where: { template: WARNING_TEMPLATE, memberId: { in: memberIds } },
      select: { memberId: true, payload: true, createdAt: true },
    }),
    db.memberStatusChange.groupBy({
      by: ['memberId'],
      where: { memberId: { in: memberIds }, toStatus: 'ACTIVE' },
      _max: { createdAt: true },
    }),
  ]);
  /** A warning older than the member's last (re)activation is stale: the board stepped in, so start over. */
  const lastActivated = new Map(reactivations.map((row) => [row.memberId, row._max.createdAt]));
  const skip = new Set(arranged.map((row) => row.memberId));
  const live = new Set(memberships.map((row) => `${row.memberId}:${row.tierId}`));
  /** `${memberId}:${invoiceId}` -> the date the warning promised. */
  const promised = new Map<string, string>();
  for (const { memberId, payload, createdAt } of warnings) {
    const p = payload as { invoiceId?: string; expiresOn?: string } | null;
    const activated = memberId ? lastActivated.get(memberId) : null;
    if (activated && createdAt < activated) continue;
    if (memberId && p?.invoiceId && p.expiresOn)
      promised.set(`${memberId}:${p.invoiceId}`, p.expiresOn);
  }

  const ctx = systemContext(tenant, 'expiry:unpaid');
  const env = loadEnv();

  for (const memberId of memberIds) {
    if (skip.has(memberId)) continue;
    const mine = overdue.filter(
      (invoice) => invoice.memberId === memberId && live.has(`${memberId}:${invoice.tierId}`),
    );
    const oldest = mine[0]; // ordered by dueAt
    if (!oldest) continue;

    const expiresOn = promised.get(`${memberId}:${oldest.id}`);
    try {
      if (!expiresOn) {
        // Never a surprise: warn first, and give at least EXPIRY_WARNING_DAYS from now.
        const date = laterDay(
          localDayAfterDue(oldest.dueAt, grace, tenant.timezone),
          localDayFromNow(now, EXPIRY_WARNING_DAYS, tenant.timezone),
        );
        await withTenantTransaction(tenant.id, async (uow) => {
          await queueEmail(uow, ctx, {
            template: WARNING_TEMPLATE,
            toEmail: oldest.member.email,
            memberId,
            vars: {
              invoiceId: oldest.id,
              expiresOn: date,
              firstName: oldest.member.firstName,
              amount: formatMoney(
                mine.reduce((sum, invoice) => sum + invoiceOpenCents(invoice), 0),
                oldest.currency,
                tenant.locale,
              ),
              invoiceNumbers: mine.map((invoice) => invoice.number).join(', '),
              expiresText: new Intl.DateTimeFormat(tenant.locale, {
                dateStyle: 'long',
                timeZone: 'UTC',
              }).format(new Date(`${date}T00:00:00Z`)),
              url: tenantUrl(env, tenant, '/payments'),
            },
          });
        });
        result.warned++;
        continue;
      }
      if (today < expiresOn || localDaysOverdue(oldest.dueAt, now, tenant.timezone) < grace)
        continue;
      if (
        await expireMember(
          tenant,
          memberId,
          mine.map((invoice) => invoice.id),
          grace,
          now,
        )
      ) {
        result.expired++;
      }
    } catch (error) {
      logger.error(
        { err: error, tenantId: tenant.id, memberId },
        'unpaid dues processing failed for member',
      );
    }
  }
  return result;
}

/** One member in one transaction, re-checking that the debt is still open. */
async function expireMember(
  tenant: TenantContext,
  memberId: string,
  invoiceIds: string[],
  graceDays: number,
  now: Date,
): Promise<boolean> {
  const ctx = systemContext(tenant, 'expiry:unpaid');
  return withTenantTransaction(tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null, status: 'ACTIVE', expiryExempt: false },
      select: { id: true, status: true, leftAt: true, joinedAt: true },
    });
    if (!member) return false;

    const stillOpen = await uow.tx.invoice.findMany({
      where: { id: { in: invoiceIds }, status: 'OPEN', ...NOT_IN_FLIGHT },
      select: { id: true, tierId: true },
    });
    if (stillOpen.length === 0) return false;

    const memberships = await uow.tx.membership.findMany({
      where: {
        memberId,
        tierId: { in: stillOpen.map((invoice) => invoice.tierId!) },
        status: { in: [...EXPIRABLE_MEMBERSHIP] },
        OR: [{ endsAt: null }, { endsAt: { gt: now } }],
      },
      select: { id: true, tierId: true },
    });
    if (memberships.length === 0) return false;

    await applyStatusChange(uow, ctx, member, 'INACTIVE', { reason: UNPAID_EXPIRY_REASON });
    // After the status change: any change clears the mark, this one sets it.
    await uow.tx.member.update({ where: { id: memberId }, data: { unpaidExpiredAt: now } });
    await uow.tx.membership.updateMany({
      where: { id: { in: memberships.map((membership) => membership.id) } },
      data: { status: 'EXPIRED' },
    });
    for (const membership of memberships) {
      uow.publish({
        type: 'membership.expired',
        payload: {
          membershipId: membership.id,
          memberId,
          tierId: membership.tierId,
          reason: 'unpaid',
          invoiceIds: stillOpen.map((invoice) => invoice.id),
        },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'membership.expired_unpaid',
      entityType: 'Member',
      entityId: memberId,
      after: {
        membershipIds: memberships.map((membership) => membership.id),
        invoiceIds: stillOpen.map((invoice) => invoice.id),
        graceDays,
      },
    });
    return true;
  });
}
