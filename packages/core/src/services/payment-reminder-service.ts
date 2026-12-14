import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import type { TenantContext } from '../context';
import { systemContext } from '../context';
import { logger } from '../observability/logger';
import { formatMoney } from './billing-service';
import { queueEmail } from './mailer';

const DAY = 86_400_000;

const formatDate = (date: Date, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);

/** Days after the due date before the first reminder goes out. */
export const REMINDER_GRACE_DAYS = 3;
/** Days between two reminders for the same charge. */
export const REMINDER_INTERVAL_DAYS = 7;
/** After this many reminders the debt is a matter for the treasurer, not for more mail. */
export const REMINDER_MAX = 3;

/**
 * Nudges members whose charge (and therefore invoice) is overdue.
 *
 * Runs daily and is safe to run more often: a charge is reminded once it is
 * `REMINDER_GRACE_DAYS` past due, then at most every `REMINDER_INTERVAL_DAYS`,
 * at most `REMINDER_MAX` times. The previous reminders are read from the
 * mail log (`payment.reminder` messages carry the charge id), so there is no
 * extra state to keep in step. Charges that are part of a direct-debit batch
 * that is still on its way are skipped: the bank is about to collect them.
 * Void and credited invoices have a VOID/REFUNDED charge and drop out on status.
 *
 * Returns the number of reminders queued.
 */
export async function queuePaymentReminders(
  tenant: TenantContext,
  now: Date = new Date(),
): Promise<number> {
  const ctx = systemContext(tenant, 'reminder:payments');
  const db = forTenant(tenant.id);

  const charges = await db.charge.findMany({
    where: {
      status: { in: ['OPEN', 'PARTIALLY_PAID'] },
      dueAt: { lte: new Date(now.getTime() - REMINDER_GRACE_DAYS * DAY) },
      member: { deletedAt: null, status: { in: ['ACTIVE', 'INACTIVE'] } },
      OR: [{ invoiceId: null }, { invoice: { status: { in: ['OPEN', 'PARTIALLY_PAID'] } } }],
      NOT: {
        invoice: {
          collectionItems: {
            some: { status: 'PENDING', batch: { status: { in: ['CREATED', 'SUBMITTED'] } } },
          },
        },
      },
    },
    orderBy: { dueAt: 'asc' },
    take: 500,
    select: {
      id: true,
      description: true,
      amountCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      memberId: true,
      member: { select: { email: true, firstName: true } },
    },
  });
  if (charges.length === 0) return 0;

  const sent = await db.emailMessage.findMany({
    where: {
      template: 'payment.reminder',
      memberId: { in: [...new Set(charges.map((charge) => charge.memberId))] },
    },
    select: { createdAt: true, payload: true },
  });
  const history = new Map<string, { count: number; last: number }>();
  for (const message of sent) {
    const chargeId = (message.payload as { chargeId?: string } | null)?.chargeId;
    if (!chargeId) continue;
    const entry = history.get(chargeId) ?? { count: 0, last: 0 };
    entry.count += 1;
    entry.last = Math.max(entry.last, message.createdAt.getTime());
    history.set(chargeId, entry);
  }

  const due = charges.filter((charge) => {
    const previous = history.get(charge.id);
    if (!previous) return true;
    return (
      previous.count < REMINDER_MAX && now.getTime() - previous.last >= REMINDER_INTERVAL_DAYS * DAY
    );
  });
  if (due.length === 0) return 0;

  const env = loadEnv();
  let queued = 0;
  await withTenantTransaction(tenant.id, async (uow) => {
    for (const charge of due) {
      const id = await queueEmail(uow, ctx, {
        template: 'payment.reminder',
        toEmail: charge.member.email,
        memberId: charge.memberId,
        optOutCategory: 'paymentReminders',
        vars: {
          chargeId: charge.id,
          firstName: charge.member.firstName,
          description: charge.description,
          amount: formatMoney(
            charge.amountCents - charge.paidCents,
            charge.currency,
            tenant.locale,
          ),
          dueText: charge.dueAt ? formatDate(charge.dueAt, tenant.locale) : null,
          url: tenantUrl(env, tenant, '/payments'),
        },
      });
      if (id) queued += 1;
    }
  });

  logger.info({ tenantId: tenant.id, count: queued }, 'payment reminders queued');
  return queued;
}
