import { systemClient } from '@memberadmin/database';
import type { TenantContext } from '../context';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { handlePaymentNotification } from './billing-service';
import { expireTicketHold } from './ticket-service';

/**
 * Worker sweep for ticket holds that ran out (docs/public-ticketing.md). Lives
 * apart from ticket-service because it calls into the payment webhook path,
 * which itself calls ticket-service.
 *
 * Before releasing a hold whose Mollie payment is still open on our side, Mollie
 * is asked once: a payment that is in fact PAID (missed webhook) is processed as
 * a normal notification instead of being expired.
 */
export async function expireTicketHolds(now: Date = new Date()): Promise<number> {
  const rows = await systemClient().ticketOrder.findMany({
    where: { status: 'PENDING', holdExpiresAt: { lt: now } },
    orderBy: { holdExpiresAt: 'asc' },
    take: 200,
    select: {
      id: true,
      tenantId: true,
      payments: {
        where: { status: { in: ['PENDING', 'AUTHORIZED'] }, providerPaymentId: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { providerPaymentId: true },
      },
    },
  });
  const tenants = new Map<string, TenantContext>(
    (
      await systemClient().tenant.findMany({
        where: { id: { in: [...new Set(rows.map((row) => row.tenantId))] } },
        select: {
          id: true,
          slug: true,
          name: true,
          timezone: true,
          locale: true,
          currency: true,
          requiresApproval: true,
        },
      })
    ).map((tenant) => [tenant.id, tenant]),
  );
  let expired = 0;
  for (const row of rows) {
    const tenant = tenants.get(row.tenantId);
    if (!tenant) continue;
    try {
      let settled = false;
      for (const payment of row.payments) {
        const remote = await ports.payments(tenant.id).getPayment(payment.providerPaymentId!);
        if (remote.status !== 'PENDING' && remote.status !== 'AUTHORIZED') {
          await handlePaymentNotification(payment.providerPaymentId!);
          if (remote.status === 'PAID') settled = true;
        }
      }
      if (!settled && (await expireTicketHold(tenant, row.id, now))) expired += 1;
    } catch (error) {
      logger.warn(
        { err: error, orderId: row.id },
        'ticket hold expiry failed; retried next minute',
      );
    }
  }
  return expired;
}
