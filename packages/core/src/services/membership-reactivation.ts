import type { UnitOfWork } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import { systemContext } from '../context';
import { recordAudit } from './audit-service';
import { loadBillingSettings } from './billing-settings-service';
import { queueEmail } from './mailer';
import { applyStatusChange } from './member-service';
import { PAID_REACTIVATION_REASON, localDaysOverdue } from './unpaid-dues';

/**
 * Brings a member back after their debt is settled. Called inside the
 * transaction that marks an invoice PAID, voids it or credits it, so every
 * payment channel (Mollie, CAMT match, manual "mark as paid") is covered.
 *
 * Only a member WE deactivated (`unpaidExpiredAt` set, still INACTIVE) is
 * touched; a member the board made inactive by hand stays as they are. If a
 * dues invoice is still overdue past the grace period the member stays inactive
 * (otherwise the nightly job would just deactivate them again): reactivation
 * happens when the last such invoice is settled. Not a payment-amount rule: a
 * partial payment does not count, the invoice must be paid, voided or credited.
 *
 * Writes the status history entry, restores EXPIRED memberships to ACTIVE,
 * audits, publishes `membership.renewed` and queues the welcome-back mail.
 * Returns whether the member was reactivated.
 */
export async function reactivateAfterSettlement(
  uow: UnitOfWork,
  memberId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const member = await uow.tx.member.findFirst({
    where: { id: memberId, deletedAt: null, status: 'INACTIVE', unpaidExpiredAt: { not: null } },
    select: { id: true, status: true, leftAt: true, joinedAt: true, email: true, firstName: true },
  });
  if (!member) return false;

  const tenant = await uow.tx.tenant.findUniqueOrThrow({
    where: { id: uow.tenantId },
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
  const { expireUnpaidGraceDays } = await loadBillingSettings(tenant.id, uow.tx);
  const unpaid = await uow.tx.invoice.findMany({
    where: { memberId, status: { in: ['OPEN', 'PARTIALLY_PAID'] }, tierId: { not: null } },
    select: { dueAt: true },
  });
  if (
    unpaid.some(
      (invoice) => localDaysOverdue(invoice.dueAt, now, tenant.timezone) >= expireUnpaidGraceDays,
    )
  ) {
    return false;
  }

  const ctx = systemContext(tenant, 'expiry:reactivate');
  await applyStatusChange(uow, ctx, member, 'ACTIVE', { reason: PAID_REACTIVATION_REASON });

  const expired = await uow.tx.membership.findMany({
    where: { memberId, status: 'EXPIRED', OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
    select: { id: true, tierId: true },
  });
  if (expired.length > 0) {
    await uow.tx.membership.updateMany({
      where: { id: { in: expired.map((membership) => membership.id) } },
      data: { status: 'ACTIVE' },
    });
  }
  for (const membership of expired) {
    uow.publish({
      type: 'membership.renewed',
      payload: { membershipId: membership.id, memberId, tierId: membership.tierId, reason: 'paid' },
    });
  }
  await recordAudit(uow, ctx, {
    action: 'member.reactivated_after_payment',
    entityType: 'Member',
    entityId: memberId,
    after: { membershipIds: expired.map((membership) => membership.id) },
  });
  await queueEmail(uow, ctx, {
    template: 'member.welcome-back',
    toEmail: member.email,
    memberId,
    vars: { firstName: member.firstName, url: tenantUrl(loadEnv(), tenant, '/') },
  });
  return true;
}
