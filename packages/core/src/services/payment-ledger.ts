import type { PaymentProvider } from '@memberadmin/database';
import type { UnitOfWork } from '@memberadmin/database';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { recordAudit } from './audit-service';
import { reactivateAfterSettlement } from './membership-reactivation';

/**
 * The money ledger: how payments settle charges, and how invoices follow their
 * charge. Shared by Mollie webhooks, manual payments, bank reconciliation and
 * direct-debit collections so that all of them move an invoice the same way.
 */

/**
 * Keeps an invoice in step with its (single) charge: paid amount, status,
 * paid-at, and the `invoice.paid` event on the transition. Void/credited
 * invoices are terminal and never touched.
 */
export async function syncInvoiceFromCharge(uow: UnitOfWork, chargeId: string): Promise<void> {
  const charge = await uow.tx.charge.findUnique({
    where: { id: chargeId },
    select: { invoiceId: true, paidCents: true, amountCents: true, status: true },
  });
  if (!charge?.invoiceId) return;

  const invoice = await uow.tx.invoice.findUnique({
    where: { id: charge.invoiceId },
    select: { id: true, memberId: true, status: true, totalCents: true, currency: true, number: true },
  });
  if (!invoice || invoice.status === 'VOID' || invoice.status === 'CREDITED') return;

  const paidCents = Math.min(charge.paidCents, invoice.totalCents);
  const status =
    paidCents >= invoice.totalCents ? 'PAID' : paidCents > 0 ? 'PARTIALLY_PAID' : 'OPEN';

  await uow.tx.invoice.update({
    where: { id: invoice.id },
    data: {
      paidCents,
      status,
      paidAt: status === 'PAID' ? new Date() : null,
    },
  });

  if (status === 'PAID') await reactivateAfterSettlement(uow, invoice.memberId);

  if (status === 'PAID' && invoice.status !== 'PAID') {
    uow.publish({
      type: 'invoice.paid',
      payload: {
        invoiceId: invoice.id,
        number: invoice.number,
        memberId: invoice.memberId,
        amountCents: invoice.totalCents,
        currency: invoice.currency,
      },
    });
  }
}

/**
 * Applies a payment's allocations to its charges and advances the memberships
 * they belong to. Idempotent: re-running it on an already-settled payment is a
 * no-op, which is what makes provider webhook replays harmless.
 */
export async function settleAllocations(uow: UnitOfWork, paymentId: string): Promise<void> {
  const payment = await uow.tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      memberId: true,
      amountCents: true,
      currency: true,
      allocations: {
        select: {
          amountCents: true,
          charge: {
            select: {
              id: true,
              amountCents: true,
              paidCents: true,
              status: true,
              membershipId: true,
              signupId: true,
              description: true,
            },
          },
        },
      },
    },
  });
  if (!payment) throw new NotFoundError('Payment');

  for (const allocation of payment.allocations) {
    const { charge } = allocation;
    if (charge.status === 'PAID') continue;

    const paidCents = Math.min(charge.amountCents, charge.paidCents + allocation.amountCents);
    const status = paidCents >= charge.amountCents ? 'PAID' : 'PARTIALLY_PAID';
    await uow.tx.charge.update({ where: { id: charge.id }, data: { paidCents, status } });
    await syncInvoiceFromCharge(uow, charge.id);

    if (status === 'PAID' && charge.membershipId) {
      await uow.tx.membership.update({
        where: { id: charge.membershipId },
        data: { status: 'ACTIVE' },
      });
    }
    // An activity spot held pending payment becomes a confirmed registration.
    if (status === 'PAID' && charge.signupId) {
      await uow.tx.activitySignup.updateMany({
        where: { id: charge.signupId, status: 'REGISTERED' },
        data: { updatedAt: new Date() },
      });
    }
  }

  uow.publish({
    type: 'payment.received',
    payload: {
      paymentId: payment.id,
      memberId: payment.memberId,
      amountCents: payment.amountCents,
      currency: payment.currency,
    },
  });
}

export interface InvoicePaymentInput {
  amountCents: number;
  provider: PaymentProvider;
  paidAt: Date;
  description: string;
  providerMethod?: string | undefined;
}

/**
 * Records money received for one invoice. The payment keeps the full amount;
 * the allocation is capped at what the invoice still owes (an overpayment is
 * visible as `amountCents - allocatedCents` and is for the treasurer to refund).
 */
export async function applyPaymentToInvoice(
  uow: UnitOfWork,
  ctx: ServiceContext,
  invoiceId: string,
  input: InvoicePaymentInput,
): Promise<{ paymentId: string; allocatedCents: number }> {
  const invoice = await uow.tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      number: true,
      memberId: true,
      status: true,
      totalCents: true,
      paidCents: true,
      currency: true,
      charges: { select: { id: true }, take: 1 },
    },
  });
  if (!invoice) throw new NotFoundError('Invoice');
  if (invoice.status !== 'OPEN' && invoice.status !== 'PARTIALLY_PAID') {
    throw new ConflictError('invoice.not_payable', `Invoice ${invoice.number} is ${invoice.status}`);
  }
  const chargeId = invoice.charges[0]?.id;
  if (!chargeId) throw new ConflictError('invoice.no_charge', 'Invoice has no payable charge');

  const remaining = invoice.totalCents - invoice.paidCents;
  const allocatedCents = Math.min(input.amountCents, remaining);

  const payment = await uow.tx.payment.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: invoice.memberId,
      provider: input.provider,
      providerMethod: input.providerMethod ?? null,
      status: 'PAID',
      amountCents: input.amountCents,
      currency: invoice.currency,
      description: input.description.slice(0, 300),
      paidAt: input.paidAt,
      allocations: { create: [{ chargeId, amountCents: allocatedCents }] },
    },
    select: { id: true },
  });

  await settleAllocations(uow, payment.id);
  await recordAudit(uow, ctx, {
    action: 'payment.recorded',
    entityType: 'Payment',
    entityId: payment.id,
    after: {
      invoiceId: invoice.id,
      number: invoice.number,
      amountCents: input.amountCents,
      provider: input.provider,
    },
  });
  return { paymentId: payment.id, allocatedCents };
}

/**
 * Storno / chargeback: the money did not stay. The payment is marked
 * CHARGED_BACK, its allocations come off the charges, and the invoice reopens.
 * Idempotent: only a PAID payment can be reversed.
 */
export async function reversePaymentInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  paymentId: string,
  reason: string | null,
): Promise<{ invoiceIds: string[] }> {
  const payment = await uow.tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      status: true,
      memberId: true,
      amountCents: true,
      currency: true,
      allocations: {
        select: {
          amountCents: true,
          charge: { select: { id: true, paidCents: true, amountCents: true, status: true, invoiceId: true } },
        },
      },
    },
  });
  if (!payment) throw new NotFoundError('Payment');
  if (payment.status !== 'PAID') {
    throw new ConflictError('payment.not_reversible', 'Only a paid payment can be reversed');
  }

  const invoiceIds: string[] = [];
  for (const { charge, amountCents } of payment.allocations) {
    if (charge.status === 'VOID' || charge.status === 'REFUNDED') continue;
    const paidCents = Math.max(0, charge.paidCents - amountCents);
    await uow.tx.charge.update({
      where: { id: charge.id },
      data: { paidCents, status: paidCents > 0 ? 'PARTIALLY_PAID' : 'OPEN' },
    });
    await syncInvoiceFromCharge(uow, charge.id);
    if (charge.invoiceId) invoiceIds.push(charge.invoiceId);
  }

  await uow.tx.payment.update({
    where: { id: payment.id },
    data: { status: 'CHARGED_BACK', failureReason: reason?.slice(0, 300) ?? null },
  });
  uow.publish({
    type: 'payment.reversed',
    payload: {
      paymentId: payment.id,
      memberId: payment.memberId,
      amountCents: payment.amountCents,
      currency: payment.currency,
      reason,
    },
  });
  await recordAudit(uow, ctx, {
    action: 'payment.reversed',
    entityType: 'Payment',
    entityId: payment.id,
    before: { status: 'PAID' },
    after: { status: 'CHARGED_BACK', reason },
  });
  return { invoiceIds };
}
