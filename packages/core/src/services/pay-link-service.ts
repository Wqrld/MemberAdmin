import type { PayLinkInfo } from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import { systemContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { ports } from '../ports';
import { recordAudit } from './audit-service';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

const REUSE_WINDOW_MS = 10 * 60_000;

async function loadByToken(tenant: TenantContext, token: string) {
  const invoice = await forTenant(tenant.id).invoice.findFirst({
    where: { payToken: token },
    select: {
      id: true,
      number: true,
      memberId: true,
      status: true,
      totalCents: true,
      creditedCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      description: true,
      charges: { select: { id: true }, take: 1 },
    },
  });
  // Unknown token and foreign-tenant token look the same on purpose.
  if (!invoice) throw new NotFoundError('Payment link', 'pay_link_not_found');
  return invoice;
}

export async function getPayLinkInfo(tenant: TenantContext, token: string): Promise<PayLinkInfo> {
  const invoice = await loadByToken(tenant, token);
  const open = invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID';
  const chargeId = invoice.charges[0]?.id;
  const latest = chargeId
    ? await forTenant(tenant.id).payment.findFirst({
        where: { provider: 'MOLLIE', allocations: { some: { chargeId } } },
        orderBy: { createdAt: 'desc' },
        select: { status: true },
      })
    : null;
  const lastPaymentStatus =
    latest?.status === 'PENDING' || latest?.status === 'AUTHORIZED'
      ? ('PENDING' as const)
      : latest?.status === 'FAILED' ||
          latest?.status === 'EXPIRED' ||
          latest?.status === 'CANCELLED'
        ? ('FAILED' as const)
        : null;
  return {
    association: tenant.name,
    invoiceNumber: invoice.number,
    status: invoice.status,
    totalCents: invoice.totalCents,
    openCents: open ? invoiceOpenCents(invoice) : 0,
    currency: invoice.currency,
    dueAt: invoice.dueAt,
    description: invoice.description,
    lastPaymentStatus,
  };
}

export type PayLinkResult =
  | { status: 'checkout'; checkoutUrl: string; paymentId: string }
  | { status: 'paid' | 'void' | 'credited' };

/**
 * Creates (or reuses a recent) Mollie payment for the remaining amount of an
 * invoice and returns the checkout URL. No session: the token is the
 * capability. The Mollie webhook settles it through the normal payment flow.
 */
export async function startPayLinkCheckout(
  tenant: TenantContext,
  token: string,
): Promise<PayLinkResult> {
  const invoice = await loadByToken(tenant, token);
  if (invoice.status === 'PAID') return { status: 'paid' };
  if (invoice.status === 'VOID') return { status: 'void' };
  if (invoice.status === 'CREDITED') return { status: 'credited' };
  const chargeId = invoice.charges[0]?.id;
  if (!chargeId) throw new ConflictError('invoice.no_charge', 'Invoice has no payable charge');
  const remaining = invoiceOpenCents(invoice);
  const db = forTenant(tenant.id);

  const reusable = await db.payment.findFirst({
    where: {
      provider: 'MOLLIE',
      status: 'PENDING',
      amountCents: remaining,
      checkoutUrl: { not: null },
      createdAt: { gt: new Date(Date.now() - REUSE_WINDOW_MS) },
      allocations: { some: { chargeId } },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, checkoutUrl: true },
  });
  if (reusable?.checkoutUrl) {
    return { status: 'checkout', checkoutUrl: reusable.checkoutUrl, paymentId: reusable.id };
  }

  const ctx = systemContext(tenant, `paylink:${invoice.number}`);
  const env = loadEnv();
  const payment = await withTenantTransaction(tenant.id, async (uow) => {
    const created = await uow.tx.payment.create({
      data: {
        tenantId: tenant.id,
        memberId: invoice.memberId,
        provider: 'MOLLIE',
        status: 'PENDING',
        amountCents: remaining,
        currency: invoice.currency,
        description: `Invoice ${invoice.number}`,
        allocations: { create: [{ chargeId, amountCents: remaining }] },
      },
      select: { id: true },
    });
    await recordAudit(uow, ctx, {
      action: 'payment.paylink_started',
      entityType: 'Payment',
      entityId: created.id,
      after: { invoice: invoice.number, amountCents: remaining },
    });
    return created;
  });

  try {
    const provider = await ports.payments(tenant.id).createPayment({
      amountCents: remaining,
      currency: invoice.currency,
      description: `${tenant.name} - invoice ${invoice.number}`,
      reference: payment.id,
      redirectUrl: tenantUrl(env, tenant, `/pay/${token}/return`),
      webhookUrl: env.MOLLIE_WEBHOOK_URL,
    });
    if (!provider.checkoutUrl) {
      throw new ConflictError(
        'payment.no_checkout_url',
        'The provider did not return a checkout URL',
      );
    }
    await forTenant(tenant.id).payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: provider.providerPaymentId,
        checkoutUrl: provider.checkoutUrl,
        status: provider.status,
      },
    });
    return { status: 'checkout', checkoutUrl: provider.checkoutUrl, paymentId: payment.id };
  } catch (error) {
    await forTenant(tenant.id).payment.update({
      where: { id: payment.id },
      data: { status: 'FAILED', failureReason: 'checkout could not be started' },
    });
    throw error;
  }
}
