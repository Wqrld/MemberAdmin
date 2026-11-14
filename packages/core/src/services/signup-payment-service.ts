import {
  PERMISSIONS,
  type ApplicationPaymentView,
  type SignupPaymentInfo,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { generateToken } from '../security/crypto';
import { recordAudit } from './audit-service';
import { settleAllocations } from './payment-ledger';
import { performRefund } from './payment-refund';

/**
 * iDEAL on the sign-up form. The applicant pays the first dues amount before
 * anyone has approved them, so the payment belongs to the application
 * (`payments.application_id`) and has no allocation yet. Approval creates the
 * first invoice and allocates the money to it; rejection refunds it (or flags
 * "refund needed" when Mollie cannot).
 */

type AnyFindMany = (args: unknown) => Promise<unknown>;
interface PaymentRow {
  id: string;
  memberId: string | null;
  status: string;
  amountCents: number;
  currency: string;
  refundedCents: number;
  paidAt: Date | null;
  refunds: Array<{ status: ApplicationPaymentView['refundStatus'] & string }>;
}

const REUSE_WINDOW_MS = 10 * 60_000;

export const newSignupPayToken = (): string => generateToken(24);

async function loadByToken(tenant: TenantContext, token: string) {
  const application = await forTenant(tenant.id).membershipApplication.findFirst({
    where: { payToken: token },
    select: {
      id: true,
      memberId: true,
      decision: true,
      requestedTier: { select: { priceCents: true, currency: true, name: true } },
    },
  });
  // Unknown and foreign-tenant tokens look the same on purpose.
  if (!application) throw new NotFoundError('Payment link', 'pay_link_not_found');
  return application;
}

function mapStatus(status: string): 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' {
  if (status === 'PAID' || status === 'CHARGED_BACK') return 'PAID';
  if (status === 'REFUNDED') return 'REFUNDED';
  if (status === 'FAILED' || status === 'EXPIRED' || status === 'CANCELLED') return 'FAILED';
  return 'PENDING';
}

/** The payment that counts for an application: a paid one wins, else the newest. */
interface PaymentReader {
  payment: { findMany: (args: never) => unknown };
}

async function currentPayment(db: PaymentReader, applicationId: string) {
  const payments = (await (db.payment.findMany as AnyFindMany)({
    where: { applicationId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      memberId: true,
      status: true,
      amountCents: true,
      currency: true,
      refundedCents: true,
      paidAt: true,
      refunds: { select: { status: true }, orderBy: { createdAt: 'desc' }, take: 1 },
    },
  })) as PaymentRow[];
  return (
    payments.find((p) => p.status === 'PAID' || p.status === 'REFUNDED') ?? payments[0] ?? null
  );
}

export async function getSignupPaymentInfo(
  tenant: TenantContext,
  token: string,
): Promise<SignupPaymentInfo> {
  const application = await loadByToken(tenant, token);
  const payment = await currentPayment(forTenant(tenant.id), application.id);
  const status = payment ? mapStatus(payment.status) : 'PENDING';
  return {
    association: tenant.name,
    status: status === 'REFUNDED' ? 'PAID' : status,
    amountCents: payment?.amountCents ?? application.requestedTier?.priceCents ?? 0,
    currency: payment?.currency ?? application.requestedTier?.currency ?? tenant.currency,
    closed: application.decision === 'REJECTED' || application.decision === 'WITHDRAWN',
  };
}

/**
 * Creates (or reuses, for 10 minutes) the Mollie payment of an application and
 * returns its checkout URL. `returnQuery` is appended to `/join/submitted`.
 */
async function startForApplication(
  tenant: TenantContext,
  application: {
    id: string;
    memberId: string;
    amountCents: number;
    currency: string;
    description: string;
  },
  token: string,
  returnQuery: string,
): Promise<{ checkoutUrl: string; paymentId: string }> {
  const db = forTenant(tenant.id);
  const reusable = await db.payment.findFirst({
    where: {
      applicationId: application.id,
      status: 'PENDING',
      checkoutUrl: { not: null },
      amountCents: application.amountCents,
      createdAt: { gt: new Date(Date.now() - REUSE_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { id: true, checkoutUrl: true },
  });
  if (reusable?.checkoutUrl) return { checkoutUrl: reusable.checkoutUrl, paymentId: reusable.id };

  const env = loadEnv();
  const ctx = systemContext(tenant, `signup-pay:${application.id}`);
  const payment = await withTenantTransaction(tenant.id, async (uow) => {
    const created = await uow.tx.payment.create({
      data: {
        tenantId: tenant.id,
        memberId: application.memberId,
        applicationId: application.id,
        provider: 'MOLLIE',
        status: 'PENDING',
        amountCents: application.amountCents,
        currency: application.currency,
        description: application.description.slice(0, 300),
      },
      select: { id: true },
    });
    await recordAudit(uow, ctx, {
      action: 'payment.signup_started',
      entityType: 'Payment',
      entityId: created.id,
      after: { amountCents: application.amountCents },
    });
    return created;
  });

  try {
    const provider = await ports.payments(tenant.id).createPayment({
      amountCents: application.amountCents,
      currency: application.currency,
      description: application.description,
      reference: payment.id,
      redirectUrl: tenantUrl(env, tenant, `/join/submitted?${returnQuery}&t=${token}`),
      webhookUrl: env.MOLLIE_WEBHOOK_URL,
    });
    if (!provider.checkoutUrl) {
      throw new ConflictError(
        'payment.no_checkout_url',
        'The provider did not return a checkout URL',
      );
    }
    await db.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: provider.providerPaymentId,
        checkoutUrl: provider.checkoutUrl,
        status: provider.status,
      },
    });
    return { checkoutUrl: provider.checkoutUrl, paymentId: payment.id };
  } catch (error) {
    await db.payment.update({
      where: { id: payment.id },
      data: { status: 'FAILED', failureReason: 'checkout could not be started' },
    });
    throw error;
  }
}

/** Used by `signUp` right after its transaction commits. Never throws: the sign-up already succeeded. */
export async function startSignupPayment(
  tenant: TenantContext,
  memberId: string,
  returnQuery: string,
): Promise<string | null> {
  try {
    const application = await forTenant(tenant.id).membershipApplication.findFirst({
      where: { memberId },
      select: {
        id: true,
        payToken: true,
        requestedTier: { select: { priceCents: true, currency: true, name: true } },
      },
    });
    if (!application?.payToken || !application.requestedTier) return null;
    const { priceCents, currency, name } = application.requestedTier;
    const result = await startForApplication(
      tenant,
      {
        id: application.id,
        memberId,
        amountCents: priceCents,
        currency,
        description: `${tenant.name} - ${name}`,
      },
      application.payToken,
      returnQuery,
    );
    return result.checkoutUrl;
  } catch (error) {
    logger.error({ err: error, memberId }, 'could not start the sign-up payment');
    return null;
  }
}

/** "Try again" on `/join/submitted`. */
export async function retrySignupPayment(
  tenant: TenantContext,
  token: string,
): Promise<{ status: 'checkout'; checkoutUrl: string } | { status: 'paid' | 'closed' }> {
  const application = await loadByToken(tenant, token);
  if (application.decision === 'REJECTED' || application.decision === 'WITHDRAWN') {
    return { status: 'closed' };
  }
  const current = await currentPayment(forTenant(tenant.id), application.id);
  if (current && mapStatus(current.status) === 'PAID') return { status: 'paid' };
  const tier = application.requestedTier;
  if (!tier || tier.priceCents <= 0)
    throw new ConflictError('payment.nothing_due', 'Nothing to pay');
  const result = await startForApplication(
    tenant,
    {
      id: application.id,
      memberId: application.memberId,
      amountCents: tier.priceCents,
      currency: tier.currency,
      description: `${tenant.name} - ${tier.name}`,
    },
    token,
    'status=PENDING_APPROVAL&payment=true',
  );
  return { status: 'checkout', checkoutUrl: result.checkoutUrl };
}

/**
 * Allocates a PAID sign-up payment to the member's first open membership
 * charge, once approval has created it. Idempotent; a no-op while the
 * application is undecided (approval calls it again) or when nothing is open.
 */
export async function allocateSignupPaymentInTx(uow: UnitOfWork, paymentId: string): Promise<void> {
  const payment = await uow.tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      tenantId: true,
      status: true,
      memberId: true,
      amountCents: true,
      applicationId: true,
      allocations: { select: { id: true }, take: 1 },
    },
  });
  if (!payment?.applicationId || !payment.memberId) return;
  if (payment.status !== 'PAID' || payment.allocations.length > 0) return;

  const application = await uow.tx.membershipApplication.findUnique({
    where: { id: payment.applicationId },
    select: { decision: true },
  });
  if (application?.decision !== 'APPROVED') return;

  const charge = await uow.tx.charge.findFirst({
    where: {
      memberId: payment.memberId,
      membershipId: { not: null },
      status: { in: ['OPEN', 'PARTIALLY_PAID'] },
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true, amountCents: true, paidCents: true },
  });
  if (!charge) return;

  const allocated = Math.min(payment.amountCents, charge.amountCents - charge.paidCents);
  if (allocated <= 0) return;
  await uow.tx.paymentAllocation.create({
    data: {
      tenantId: payment.tenantId,
      paymentId: payment.id,
      chargeId: charge.id,
      amountCents: allocated,
    },
  });
  await settleAllocations(uow, payment.id);
}

/** Allocates every paid sign-up payment of a member (called on approval). */
export async function allocateSignupPaymentsForMember(
  uow: UnitOfWork,
  memberId: string,
): Promise<void> {
  const payments = await uow.tx.payment.findMany({
    where: { memberId, applicationId: { not: null }, status: 'PAID' },
    select: { id: true },
  });
  for (const payment of payments) await allocateSignupPaymentInTx(uow, payment.id);
}

export async function hasPaidSignupPayment(uow: UnitOfWork, memberId: string): Promise<boolean> {
  return (
    (await uow.tx.payment.count({
      where: { memberId, applicationId: { not: null }, status: 'PAID' },
    })) > 0
  );
}

/**
 * Rejection (or money arriving after a rejection): give the money back through
 * Mollie. When that fails the payment stays PAID and the application shows
 * "refund needed" to the board. Never throws.
 */
export async function refundSignupPayments(
  ctx: ServiceContext,
  memberId: string,
  reason: string,
): Promise<void> {
  const payments = await forTenant(ctx.tenant.id).payment.findMany({
    where: { memberId, applicationId: { not: null }, status: 'PAID' },
    select: { id: true },
  });
  for (const payment of payments) {
    try {
      await performRefund(ctx, payment.id, { reason });
    } catch (error) {
      logger.warn(
        { err: error, paymentId: payment.id },
        'sign-up refund failed; board must refund',
      );
    }
  }
}

/** Webhook found PAID for an application that was rejected in the meantime. */
export async function handleLateSignupPayment(
  ctx: ServiceContext,
  paymentId: string,
): Promise<void> {
  const payment = await forTenant(ctx.tenant.id).payment.findFirst({
    where: { id: paymentId },
    select: { memberId: true, applicationId: true },
  });
  if (!payment?.applicationId || !payment.memberId) return;
  const application = await forTenant(ctx.tenant.id).membershipApplication.findFirst({
    where: { id: payment.applicationId },
    select: { decision: true },
  });
  if (application?.decision === 'REJECTED' || application?.decision === 'WITHDRAWN') {
    await refundSignupPayments(ctx, payment.memberId, 'Application was rejected');
  }
}

// --- Board view -------------------------------------------------------------

export function toApplicationPaymentView(
  memberId: string,
  decision: ApplicationPaymentView['decision'],
  payment: NonNullable<Awaited<ReturnType<typeof currentPayment>>>,
): ApplicationPaymentView {
  const status = mapStatus(payment.status);
  return {
    memberId,
    paymentId: payment.id,
    status,
    amountCents: payment.amountCents,
    currency: payment.currency,
    paidAt: payment.paidAt,
    refundNeeded:
      (decision === 'REJECTED' || decision === 'WITHDRAWN') &&
      status === 'PAID' &&
      payment.refundedCents < payment.amountCents,
    refundStatus: payment.refunds[0]?.status ?? null,
    decision,
  };
}

export async function getApplicationPayment(
  db: PaymentReader,
  applicationId: string,
  memberId: string,
  decision: ApplicationPaymentView['decision'],
): Promise<ApplicationPaymentView | null> {
  const payment = await currentPayment(db, applicationId);
  return payment ? toApplicationPaymentView(memberId, decision, payment) : null;
}

/** Payments of everybody still in the queue plus rejected applicants whose money is not back yet. */
export async function listApplicationPayments(
  ctx: ServiceContext,
): Promise<ApplicationPaymentView[]> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  const db = forTenant(ctx.tenant.id);
  const applications = await db.membershipApplication.findMany({
    where: {
      decision: { in: ['PENDING', 'REJECTED'] },
      member: { deletedAt: null },
    },
    select: { id: true, memberId: true, decision: true },
  });
  const views: ApplicationPaymentView[] = [];
  for (const application of applications) {
    const view = await getApplicationPayment(
      db,
      application.id,
      application.memberId,
      application.decision,
    );
    if (!view) continue;
    if (application.decision === 'REJECTED' && !view.refundNeeded) continue;
    views.push(view);
  }
  return views;
}

/** Board: try the Mollie refund again, or record that the applicant was paid back by other means. */
export async function refundApplicationPayment(
  ctx: ServiceContext,
  memberId: string,
  input: { manual: boolean },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  const db = forTenant(ctx.tenant.id);
  const application = await db.membershipApplication.findFirst({
    where: { memberId },
    select: { id: true, decision: true },
  });
  if (!application) throw new NotFoundError('Application');
  if (application.decision !== 'REJECTED' && application.decision !== 'WITHDRAWN') {
    throw new ConflictError('application.not_rejected', 'Only rejected applicants are refunded');
  }
  const view = await getApplicationPayment(db, application.id, memberId, application.decision);
  if (!view?.refundNeeded) throw new ConflictError('payment.not_refundable', 'Nothing to refund');
  await performRefund(ctx, view.paymentId, {
    reason: 'Application was rejected',
    manual: input.manual,
  });
}
