import {
  PERMISSIONS,
  type ChargeListQuery,
  type ChargeView,
  type CreateChargeInput,
  type Page,
  type PaymentListQuery,
  type PaymentView,
  type StartCheckoutInput,
  type StartMembershipInput,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  systemClient,
  withSystemTransaction,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission, assertSelfOrPermission, can, isSelf } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { queueEmail } from './mailer';
import { reversePaymentInTx, settleAllocations } from './payment-ledger';
import { performRefund, syncPaymentRefunds } from './payment-refund';
import { allocateSignupPaymentInTx, handleLateSignupPayment } from './signup-payment-service';
import { refundTicketPaymentQuietly, settleTicketPaymentInTx } from './ticket-service';

const CHARGE_DUE_DAYS = 14;

/** Adds one billing period to a date, in whole calendar units. */
function addInterval(from: Date, interval: string): Date {
  const next = new Date(from);
  switch (interval) {
    case 'MONTHLY':
      next.setMonth(next.getMonth() + 1);
      break;
    case 'QUARTERLY':
      next.setMonth(next.getMonth() + 3);
      break;
    case 'YEARLY':
      next.setFullYear(next.getFullYear() + 1);
      break;
    default:
      return from;
  }
  return next;
}

export function formatMoney(cents: number, currency: string, locale = 'nl-NL'): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

// --- Memberships ------------------------------------------------------------

export async function startMembership(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  tierId: string,
  startsAt: Date = new Date(),
): Promise<{ id: string }> {
  const tier = await uow.tx.membershipTier.findFirst({
    where: { id: tierId, archivedAt: null },
    select: { id: true, billingInterval: true },
  });
  if (!tier) throw new NotFoundError('Membership tier', 'tier_not_found');

  const periodEnd =
    tier.billingInterval === 'ONE_TIME' ? null : addInterval(startsAt, tier.billingInterval);

  const membership = await uow.tx.membership.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId,
      tierId,
      status: 'PENDING',
      startsAt,
      currentPeriodStart: startsAt,
      currentPeriodEnd: periodEnd,
    },
    select: { id: true },
  });

  uow.publish({
    type: 'membership.started',
    payload: { membershipId: membership.id, memberId, tierId },
  });
  return membership;
}

/** Creates the charge for a membership's current period. */
export async function openMembershipCharge(
  uow: UnitOfWork,
  ctx: ServiceContext,
  membershipId: string,
): Promise<{ id: string } | null> {
  const membership = await uow.tx.membership.findUnique({
    where: { id: membershipId },
    select: {
      id: true,
      memberId: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      tier: { select: { name: true, priceCents: true, currency: true } },
    },
  });
  if (!membership) throw new NotFoundError('Membership');
  if (membership.tier.priceCents <= 0) return null;

  const charge = await uow.tx.charge.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: membership.memberId,
      membershipId: membership.id,
      source: 'MEMBERSHIP',
      description: membership.currentPeriodEnd
        ? `${membership.tier.name} (${membership.currentPeriodStart?.getFullYear()})`
        : membership.tier.name,
      amountCents: membership.tier.priceCents,
      currency: membership.tier.currency,
      dueAt: new Date(Date.now() + CHARGE_DUE_DAYS * 86_400_000),
    },
    select: { id: true, amountCents: true, currency: true },
  });

  uow.publish({
    type: 'charge.created',
    payload: {
      chargeId: charge.id,
      memberId: membership.memberId,
      amountCents: charge.amountCents,
      currency: charge.currency,
    },
  });
  return { id: charge.id };
}

// --- Checkout ---------------------------------------------------------------

/**
 * Starts a provider checkout for one or more open charges.
 *
 * The database write and the Mollie call are deliberately not in one
 * transaction: holding a transaction open across a network call to a third
 * party is how connection pools die. Instead the payment row is created first
 * in PENDING, and a payment that never receives a provider id is swept later.
 */
export async function startCheckout(
  ctx: ServiceContext,
  memberId: string,
  input: StartCheckoutInput,
): Promise<{ paymentId: string; checkoutUrl: string }> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.PAYMENTS_MANAGE);
  const env = loadEnv();

  const { paymentId, amountCents, currency, description } = await withTenantTransaction(
    ctx.tenant.id,
    async (uow) => {
      const charges = await uow.tx.charge.findMany({
        where: {
          id: { in: input.chargeIds },
          memberId,
          status: { in: ['OPEN', 'PARTIALLY_PAID'] },
        },
        select: { id: true, amountCents: true, paidCents: true, currency: true, description: true },
      });
      if (charges.length !== input.chargeIds.length) {
        throw new ValidationError('One or more charges are not payable', [
          { path: 'chargeIds', message: 'Unknown, already paid or not yours' },
        ]);
      }
      const currencies = new Set(charges.map((charge) => charge.currency));
      if (currencies.size > 1) {
        throw new ConflictError('payment.mixed_currency', 'Charges must share one currency');
      }

      const outstanding = charges.map((charge) => ({
        id: charge.id,
        amountCents: charge.amountCents - charge.paidCents,
      }));
      const total = outstanding.reduce((sum, charge) => sum + charge.amountCents, 0);
      if (total <= 0) {
        throw new ConflictError('payment.nothing_due', 'These charges are already settled');
      }

      const payment = await uow.tx.payment.create({
        data: {
          tenantId: ctx.tenant.id,
          memberId,
          provider: 'MOLLIE',
          status: 'PENDING',
          amountCents: total,
          currency: charges[0]!.currency,
          description: charges
            .map((charge) => charge.description)
            .join(', ')
            .slice(0, 300),
          allocations: {
            // No tenantId here: a nested create inherits it from the parent
            // through the composite relation.
            create: outstanding.map((charge) => ({
              chargeId: charge.id,
              amountCents: charge.amountCents,
            })),
          },
        },
        select: { id: true, amountCents: true, currency: true, description: true },
      });

      return {
        paymentId: payment.id,
        amountCents: payment.amountCents,
        currency: payment.currency,
        description: payment.description ?? 'Payment',
      };
    },
  );

  const provider = await ports.payments(ctx.tenant.id).createPayment({
    amountCents,
    currency,
    description,
    reference: paymentId,
    redirectUrl: tenantUrl(env, ctx.tenant, input.returnPath ?? `/payments/${paymentId}/return`),
    webhookUrl: env.MOLLIE_WEBHOOK_URL,
    ...(input.saveMandate ? { sequenceType: 'first' as const } : {}),
  });

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.payment.update({
      where: { id: paymentId },
      data: {
        providerPaymentId: provider.providerPaymentId,
        checkoutUrl: provider.checkoutUrl,
        status: provider.status,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'payment.checkout_started',
      entityType: 'Payment',
      entityId: paymentId,
      after: { amountCents, currency, provider: 'MOLLIE' },
    });
  });

  if (!provider.checkoutUrl) {
    throw new ConflictError(
      'payment.no_checkout_url',
      'The provider did not return a checkout URL',
    );
  }
  return { paymentId, checkoutUrl: provider.checkoutUrl };
}

/** Board records money that arrived outside the provider (bank transfer, cash). */
export async function recordManualPayment(
  ctx: ServiceContext,
  input: {
    memberId: string;
    chargeIds: string[];
    amountCents: number;
    method: 'BANK_TRANSFER' | 'CASH' | 'MANUAL';
    paidAt: Date;
    note?: string | undefined;
  },
): Promise<{ paymentId: string }> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const charges = await uow.tx.charge.findMany({
      where: { id: { in: input.chargeIds }, memberId: input.memberId },
      select: { id: true, amountCents: true, paidCents: true, currency: true },
    });
    if (charges.length !== input.chargeIds.length) throw new NotFoundError('Charge');

    const payment = await uow.tx.payment.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId: input.memberId,
        provider: input.method === 'CASH' ? 'CASH' : 'BANK_TRANSFER',
        status: 'PAID',
        amountCents: input.amountCents,
        currency: charges[0]?.currency ?? ctx.tenant.currency,
        description: input.note ?? 'Manual payment',
        paidAt: input.paidAt,
      },
      select: { id: true },
    });

    let remaining = input.amountCents;
    for (const charge of charges) {
      if (remaining <= 0) break;
      const due = charge.amountCents - charge.paidCents;
      const allocated = Math.min(due, remaining);
      remaining -= allocated;
      await uow.tx.paymentAllocation.create({
        data: {
          tenantId: ctx.tenant.id,
          paymentId: payment.id,
          chargeId: charge.id,
          amountCents: allocated,
        },
      });
    }

    await settleAllocations(uow, payment.id);
    await recordAudit(uow, ctx, {
      action: 'payment.recorded_manually',
      entityType: 'Payment',
      entityId: payment.id,
      after: { amountCents: input.amountCents, method: input.method },
    });
    return { paymentId: payment.id };
  });
}

// --- Provider webhook -------------------------------------------------------

/**
 * Handles a Mollie payment notification.
 *
 * Mollie only sends an id, never the state, so we always re-fetch: the webhook
 * is a hint that something changed, not the change itself. The event is
 * recorded before processing so a duplicate delivery of the same state is
 * dropped, and the state application is idempotent regardless.
 */
export async function handlePaymentNotification(providerPaymentId: string): Promise<void> {
  const db = systemClient();
  const payment = await db.payment.findFirst({
    where: { providerPaymentId },
    select: {
      id: true,
      tenantId: true,
      status: true,
      memberId: true,
      applicationId: true,
      ticketOrderId: true,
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
  });

  if (!payment) {
    // Answer 200 without calling Mollie: a retry storm for an id we cannot place helps nobody.
    logger.warn({ providerPaymentId }, 'payment notification for unknown payment');
    return;
  }

  const provider = await ports.payments(payment.tenantId).getPayment(providerPaymentId);

  const externalId = `${providerPaymentId}@${provider.status}`;
  const alreadySeen = await db.providerEvent
    .create({
      data: {
        tenantId: payment.tenantId,
        provider: 'MOLLIE',
        externalId,
        payload: provider as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    })
    .then(() => false)
    .catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return true;
      }
      throw error;
    });

  const tenant: TenantContext = payment.tenant;
  // Refund progress arrives as a webhook for the same payment id, so refunds are
  // synced on every notification, including ones whose payment state we already saw.
  const syncRefunds = async () => {
    try {
      await syncPaymentRefunds(tenant, payment.id, providerPaymentId);
    } catch (error) {
      logger.warn({ err: error, providerPaymentId }, 'refund sync failed; the poller will retry');
    }
  };

  if (alreadySeen) {
    logger.debug({ externalId }, 'duplicate payment notification ignored');
    await syncRefunds();
    return;
  }

  const ctx = systemContext(tenant, `mollie:${providerPaymentId}`);
  // Set inside the transaction: a ticket payment whose money has to go back (refunded after commit).
  let refundTicketPayment = false;

  await withTenantTransaction(tenant.id, async (uow) => {
    const current = await uow.tx.payment.findUnique({
      where: { id: payment.id },
      select: { status: true },
    });
    if (!current || current.status === provider.status) return;

    await uow.tx.payment.update({
      where: { id: payment.id },
      data: {
        status: provider.status,
        providerMethod: provider.method,
        paidAt: provider.paidAt,
        failureReason: provider.failureReason,
      },
    });

    if (provider.status === 'PAID') {
      await settleAllocations(uow, payment.id);
      // A sign-up payment has no charge until approval; allocate now if that already happened.
      if (payment.applicationId) await allocateSignupPaymentInTx(uow, payment.id);
      if (payment.ticketOrderId) {
        refundTicketPayment = (await settleTicketPaymentInTx(uow, ctx, payment.id)).refund;
      }
      await sendReceipt(uow, ctx, payment.id);
    } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(provider.status)) {
      uow.publish({
        type: 'payment.failed',
        payload: {
          paymentId: payment.id,
          memberId: payment.memberId,
          reason: provider.failureReason,
        },
      });
    }

    await recordAudit(uow, ctx, {
      action: 'payment.status_changed',
      entityType: 'Payment',
      entityId: payment.id,
      before: { status: current.status },
      after: { status: provider.status },
    });
  });

  await withSystemTransaction(tenant.id, async (uow) => {
    await uow.tx.providerEvent.updateMany({
      where: { provider: 'MOLLIE', externalId },
      data: { processedAt: new Date() },
    });
  });

  // Money that arrives for an application that was already rejected goes straight back.
  if (refundTicketPayment) {
    await refundTicketPaymentQuietly(tenant, payment.id, 'Ticket order no longer valid');
  }
  if (provider.status === 'PAID' && payment.applicationId) {
    await handleLateSignupPayment(ctx, payment.id);
  }
  await syncRefunds();
}

async function sendReceipt(uow: UnitOfWork, ctx: ServiceContext, paymentId: string): Promise<void> {
  const payment = await uow.tx.payment.findUnique({
    where: { id: paymentId },
    select: {
      amountCents: true,
      currency: true,
      description: true,
      member: { select: { id: true, email: true, firstName: true } },
    },
  });
  if (!payment?.member) return;

  await queueEmail(uow, ctx, {
    template: 'payment.receipt',
    toEmail: payment.member.email,
    memberId: payment.member.id,
    vars: {
      firstName: payment.member.firstName,
      amount: formatMoney(payment.amountCents, payment.currency, ctx.tenant.locale),
      description: payment.description ?? 'your payment',
    },
  });
}

// --- Refunds ----------------------------------------------------------------

export async function refundPayment(
  ctx: ServiceContext,
  paymentId: string,
  input: { amountCents?: number | undefined; reason?: string | undefined },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await performRefund(ctx, paymentId, input);
}

// --- Queries ----------------------------------------------------------------

export async function listOpenCharges(ctx: ServiceContext, memberId: string) {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.PAYMENTS_READ);
  return forTenant(ctx.tenant.id).charge.findMany({
    where: { memberId, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
    select: {
      id: true,
      description: true,
      amountCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      status: true,
      source: true,
      invoiceId: true,
      invoice: { select: { number: true } },
    },
    orderBy: [{ dueAt: 'asc' }, { createdAt: 'asc' }],
  });
}

// --- Board-facing listings and ad-hoc charges ------------------------------

const memberRefSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

const memberRef = (
  member: Parameters<typeof displayName>[0] & { id: string },
): { id: string; displayName: string } => ({ id: member.id, displayName: displayName(member) });

/**
 * Listings are for the treasurer (`payments:read`); a member may list their own
 * by filtering on their own id.
 */
function assertCanListFor(ctx: ServiceContext, memberId: string | undefined): void {
  if (memberId && isSelf(ctx.actor, memberId)) return;
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
}

export async function listCharges(
  ctx: ServiceContext,
  query: ChargeListQuery,
): Promise<Page<ChargeView>> {
  assertCanListFor(ctx, query.memberId);
  const where: Prisma.ChargeWhereInput = {};
  if (query.memberId) where.memberId = query.memberId;
  if (query.status) where.status = query.status;
  if (query.overdueOnly) {
    where.status = { in: ['OPEN', 'PARTIALLY_PAID'] };
    where.dueAt = { lt: new Date() };
  }

  const items = await forTenant(ctx.tenant.id).charge.findMany({
    where,
    select: {
      id: true,
      memberId: true,
      source: true,
      status: true,
      description: true,
      amountCents: true,
      paidCents: true,
      currency: true,
      dueAt: true,
      createdAt: true,
      member: { select: memberRefSelect },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: page.map(({ member, ...charge }) => ({ ...charge, member: memberRef(member) })),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function listPayments(
  ctx: ServiceContext,
  query: PaymentListQuery,
): Promise<Page<PaymentView>> {
  assertCanListFor(ctx, query.memberId);
  const where: Prisma.PaymentWhereInput = {};
  if (query.memberId) where.memberId = query.memberId;
  if (query.status) where.status = query.status;
  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from ? { gte: query.from } : {}),
      ...(query.to ? { lte: query.to } : {}),
    };
  }

  const items = await forTenant(ctx.tenant.id).payment.findMany({
    where,
    select: {
      id: true,
      memberId: true,
      provider: true,
      providerMethod: true,
      status: true,
      amountCents: true,
      refundedCents: true,
      currency: true,
      description: true,
      paidAt: true,
      createdAt: true,
      member: { select: memberRefSelect },
      allocations: { select: { chargeId: true, amountCents: true } },
      refunds: {
        select: { id: true, amountCents: true, status: true },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: page.map(({ member, ...payment }) => ({
      ...payment,
      member: member ? memberRef(member) : null,
    })),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

/** One payment: the member's own, or any with `payments:read`. */
export async function getPayment(ctx: ServiceContext, paymentId: string): Promise<PaymentView> {
  const row = await forTenant(ctx.tenant.id).payment.findFirst({
    where: { id: paymentId },
    select: {
      id: true,
      memberId: true,
      provider: true,
      providerMethod: true,
      status: true,
      amountCents: true,
      refundedCents: true,
      currency: true,
      description: true,
      paidAt: true,
      createdAt: true,
      member: { select: memberRefSelect },
      allocations: { select: { chargeId: true, amountCents: true } },
      refunds: {
        select: { id: true, amountCents: true, status: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  // Foreign payments look like missing ones to members without payments:read.
  if (
    !row ||
    (!isSelf(ctx.actor, row.memberId ?? '') && !can(ctx.actor, PERMISSIONS.PAYMENTS_READ))
  ) {
    throw new NotFoundError('Payment');
  }
  const { member, ...payment } = row;
  return { ...payment, member: member ? memberRef(member) : null };
}

/** Treasurer raises a one-off charge (a deposit, a fine, a shirt). */
export async function createCharge(
  ctx: ServiceContext,
  input: CreateChargeInput,
): Promise<ChargeView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: input.memberId, deletedAt: null },
      select: memberRefSelect,
    });
    if (!member) throw new NotFoundError('Member');

    const charge = await uow.tx.charge.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId: input.memberId,
        source: 'MANUAL',
        description: input.description,
        amountCents: input.amountCents,
        currency: input.currency,
        dueAt: input.dueAt ?? new Date(Date.now() + CHARGE_DUE_DAYS * 86_400_000),
      },
      select: {
        id: true,
        memberId: true,
        source: true,
        status: true,
        description: true,
        amountCents: true,
        paidCents: true,
        currency: true,
        dueAt: true,
        createdAt: true,
      },
    });
    uow.publish({
      type: 'charge.created',
      payload: {
        chargeId: charge.id,
        memberId: charge.memberId,
        amountCents: charge.amountCents,
        currency: charge.currency,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'charge.created',
      entityType: 'Charge',
      entityId: charge.id,
      after: {
        memberId: charge.memberId,
        amountCents: charge.amountCents,
        description: charge.description,
      },
    });
    return { ...charge, member: memberRef(member) };
  });
}

/**
 * Assigns a tier to a member (after approval, or at renewal). A renewal is a
 * new row, so the previous open membership is closed as of the new start.
 */
export async function assignMembership(
  ctx: ServiceContext,
  memberId: string,
  input: StartMembershipInput,
): Promise<{ membershipId: string; chargeId: string | null }> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError('Member');

    const startsAt = input.startsAt ?? new Date();
    const closed = await uow.tx.membership.updateMany({
      where: { memberId, status: { in: ['PENDING', 'ACTIVE', 'PAST_DUE'] }, endsAt: null },
      data: { endsAt: startsAt },
    });

    const membership = await startMembership(uow, ctx, memberId, input.tierId, startsAt);
    if (closed.count > 0) {
      uow.publish({
        type: 'membership.renewed',
        payload: { membershipId: membership.id, memberId, tierId: input.tierId },
      });
    }
    const charge = input.openCharge ? await openMembershipCharge(uow, ctx, membership.id) : null;
    // Nothing to pay (free tier, or the board waived the charge): active at once.
    if (!charge) {
      await uow.tx.membership.update({ where: { id: membership.id }, data: { status: 'ACTIVE' } });
    }

    await recordAudit(uow, ctx, {
      action: 'membership.assigned',
      entityType: 'Membership',
      entityId: membership.id,
      after: { memberId, tierId: input.tierId, chargeId: charge?.id ?? null },
    });
    return { membershipId: membership.id, chargeId: charge?.id ?? null };
  });
}

/** Treasurer marks a payment as reversed (chargeback, storno, bounced transfer). */
export async function reversePayment(
  ctx: ServiceContext,
  paymentId: string,
  reason?: string | undefined,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await reversePaymentInTx(uow, ctx, paymentId, reason ?? null);
    // A collected direct debit that is reversed is no longer "collected".
    await uow.tx.collectionItem.updateMany({
      where: { paymentId, status: 'COLLECTED' },
      data: { status: 'REVERSED', returnReason: reason?.slice(0, 300) ?? null },
    });
  });
}
