import { forTenant, systemClient, withTenantTransaction, type Prisma } from '@memberadmin/database';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { recordAudit } from './audit-service';
import {
  releaseAllocationsForRefund,
  restoreReleasedAllocations,
  type ReleasedAllocation,
} from './payment-ledger';

/**
 * Refunds a paid payment through the provider (Mollie) or, with `manual`, only
 * records that the money went back by other means. Callers do the permission
 * check: the board's refund action needs payments:manage, a rejected sign-up
 * payment is refunded as part of the members:approve decision.
 */
export async function performRefund(
  ctx: ServiceContext,
  paymentId: string,
  input: {
    amountCents?: number | undefined;
    reason?: string | undefined;
    manual?: boolean | undefined;
  },
): Promise<void> {
  const payment = await forTenant(ctx.tenant.id).payment.findFirst({
    where: { id: paymentId },
    select: {
      id: true,
      status: true,
      amountCents: true,
      refundedCents: true,
      currency: true,
      provider: true,
      providerPaymentId: true,
    },
  });
  if (!payment) throw new NotFoundError('Payment');
  if (payment.status !== 'PAID') {
    throw new ConflictError('payment.not_refundable', 'Only paid payments can be refunded');
  }

  const refundable = payment.amountCents - payment.refundedCents;
  const amountCents = input.amountCents ?? refundable;
  if (amountCents <= 0 || amountCents > refundable) {
    throw new ValidationError('Refund amount exceeds what is left on this payment', [
      { path: 'amountCents', message: `At most ${refundable} cents can be refunded` },
    ]);
  }

  let providerRefundId: string | null = null;
  if (!input.manual && payment.provider === 'MOLLIE' && payment.providerPaymentId) {
    ({ providerRefundId } = await ports.payments(ctx.tenant.id).createRefund({
      providerPaymentId: payment.providerPaymentId,
      amountCents,
      currency: payment.currency,
      description: input.reason ?? undefined,
    }));
  }

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Money that goes back no longer settles the invoice (see releaseAllocationsForRefund).
    const released = await releaseAllocationsForRefund(uow, payment.id, amountCents);
    await uow.tx.refund.create({
      data: {
        tenantId: ctx.tenant.id,
        paymentId: payment.id,
        amountCents,
        currency: payment.currency,
        status: providerRefundId ? 'PENDING' : 'REFUNDED',
        reason: input.reason ?? null,
        providerRefundId,
        requestedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
        refundedAt: providerRefundId ? null : new Date(),
        releasedAllocations: released as unknown as Prisma.InputJsonValue,
      },
    });

    const refundedCents = payment.refundedCents + amountCents;
    await uow.tx.payment.update({
      where: { id: payment.id },
      data: {
        refundedCents,
        status: refundedCents >= payment.amountCents ? 'REFUNDED' : payment.status,
      },
    });

    uow.publish({
      type: 'payment.refunded',
      payload: { paymentId: payment.id, amountCents, currency: payment.currency },
    });
    await recordAudit(uow, ctx, {
      action: 'payment.refunded',
      entityType: 'Payment',
      entityId: payment.id,
      after: { amountCents, reason: input.reason ?? null },
    });
  });
}

const OPEN_REFUND = ['PENDING', 'QUEUED', 'PROCESSING'] as const;

/**
 * Brings the local refund rows of one payment in line with Mollie.
 *
 * Mollie reports refund progress only through the payment webhook, so this runs
 * from there and from the polling safety net. REFUNDED, FAILED and CANCELED are
 * terminal. performRefund counts a refund against the payment as soon as it is
 * requested; when Mollie then fails or cancels it, that amount is given back
 * (and a payment that had become REFUNDED is PAID again), which is what puts
 * a rejected applicant back in the "Terugbetaling nodig" queue.
 * Refunds we do not know (made in the Mollie dashboard) are left alone.
 */
export async function syncPaymentRefunds(
  tenant: TenantContext,
  paymentId: string,
  providerPaymentId: string,
): Promise<void> {
  const remote = await ports.payments(tenant.id).listRefunds(providerPaymentId);
  if (remote.length === 0) return;
  const ctx = systemContext(tenant, `mollie-refunds:${providerPaymentId}`);

  await withTenantTransaction(tenant.id, async (uow) => {
    const payment = await uow.tx.payment.findUnique({
      where: { id: paymentId },
      select: { amountCents: true, refundedCents: true, status: true },
    });
    if (!payment) return;
    let refundedCents = payment.refundedCents;
    let status = payment.status;

    for (const provider of remote) {
      const local = await uow.tx.refund.findFirst({
        where: { paymentId, providerRefundId: provider.providerRefundId },
        select: { id: true, status: true, amountCents: true, releasedAllocations: true },
      });
      if (!local || local.status === provider.status) continue;
      // Terminal states never move again (a late duplicate must not undo a reversal).
      if (!(OPEN_REFUND as readonly string[]).includes(local.status)) continue;

      await uow.tx.refund.update({
        where: { id: local.id },
        data: {
          status: provider.status,
          refundedAt: provider.status === 'REFUNDED' ? new Date() : null,
        },
      });

      if (provider.status === 'FAILED' || provider.status === 'CANCELED') {
        refundedCents = Math.max(0, refundedCents - local.amountCents);
        if (status === 'REFUNDED' && refundedCents < payment.amountCents) status = 'PAID';
        // The money stayed: it settles the charges it was taken off again.
        await restoreReleasedAllocations(
          uow,
          paymentId,
          local.releasedAllocations as unknown as ReleasedAllocation[],
        );
      }
      await recordAudit(uow, ctx, {
        action: 'refund.status_changed',
        entityType: 'Payment',
        entityId: paymentId,
        before: { status: local.status },
        after: { status: provider.status, providerRefundId: provider.providerRefundId },
      });
    }

    if (refundedCents !== payment.refundedCents || status !== payment.status) {
      await uow.tx.payment.update({ where: { id: paymentId }, data: { refundedCents, status } });
    }
  });
}

/**
 * Safety net for missed webhooks: re-syncs every payment that still has a
 * refund in flight for more than `olderThanMinutes`. Returns how many payments
 * were checked. One broken payment never stops the rest.
 */
export async function pollPendingRefunds(olderThanMinutes = 5): Promise<number> {
  const rows = await systemClient().refund.findMany({
    where: {
      status: { in: [...OPEN_REFUND] },
      providerRefundId: { not: null },
      createdAt: { lt: new Date(Date.now() - olderThanMinutes * 60_000) },
    },
    select: {
      paymentId: true,
      payment: {
        select: {
          providerPaymentId: true,
          tenant: {
            select: {
              id: true,
              slug: true,
              name: true,
              timezone: true,
              locale: true,
              currency: true,
              requiresApproval: true,
            },
          },
        },
      },
    },
    take: 500,
  });
  const seen = new Set<string>();
  let checked = 0;
  for (const row of rows) {
    if (seen.has(row.paymentId) || !row.payment.providerPaymentId) continue;
    seen.add(row.paymentId);
    try {
      await syncPaymentRefunds(row.payment.tenant, row.paymentId, row.payment.providerPaymentId);
      checked += 1;
    } catch (error) {
      logger.warn({ err: error, paymentId: row.paymentId }, 'refund poll failed');
    }
  }
  return checked;
}
