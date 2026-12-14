import { createHash, randomUUID } from 'node:crypto';
import {
  PERMISSIONS,
  TICKET_HOLD_MINUTES,
  type CreateTicketTypeInput,
  type RefundTicketOrderInput,
  type TicketCheckoutInput,
  type TicketCheckoutResult,
  type TicketOfferState,
  type TicketOfferView,
  type TicketOrderAdminView,
  type TicketOrderPublicView,
  type TicketSalesView,
  type TicketTypeView,
  type UpdateTicketTypeInput,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  systemClient,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission, canAny } from '../authz';
import { loadEnv } from '../config/env';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { getRedis } from '../redis';
import { formatWhen, visibilityFilter } from './activity-service';
import { recordAudit } from './audit-service';
import {
  extractTicketToken,
  signTicketOrderToken,
  ticketOrderUrl,
  verifyTicketOrderToken,
} from './checkin-token';
import { csvCell } from './full-export';
import { queueEmail } from './mailer';
import { performRefund } from './payment-refund';
import {
  checkSignupProof,
  issueSignupChallenge,
  signupEmailParts,
  type SignupChallenge,
} from './signup-protection';
import { promoteFromWaitlist } from './signup-service';

/**
 * Public ticketing for non-members (docs/public-ticketing.md).
 *
 * Seats: a held or sold order adds its quantity to `activities.registered_count`
 * (shared with member signups) and to `ticket_types.taken_count`. Both counters
 * only change under the activity row lock (`SELECT ... FOR UPDATE`), the same
 * lock `createSignup` takes, so tickets and signups cannot oversell each other.
 *
 * Money: the order is the receivable (buyers are not members, so there is no
 * Charge); Mollie payments point at it through `payments.ticket_order_id`.
 * Refunds never run inside the lock: the transaction decides, the refund call
 * follows after the commit.
 */

export const TICKET_BUYER_RETENTION_DAYS = 30;
export const UNPAID_ORDER_RETENTION_DAYS = 7;
export const TICKET_EMAIL_ATTEMPTS_PER_DAY = 8;
const HOLD_MS = TICKET_HOLD_MINUTES * 60_000;
const REUSE_WINDOW_MS = 10 * 60_000;
const DAY_MS = 86_400_000;

export const CANCEL_REASONS = {
  ACTIVITY_CANCELLED: 'ACTIVITY_CANCELLED',
  REFUNDED_BY_BOARD: 'REFUNDED_BY_BOARD',
  LATE_PAYMENT_NO_SEAT: 'LATE_PAYMENT_NO_SEAT',
  PAYMENT_UNAVAILABLE: 'PAYMENT_UNAVAILABLE',
} as const;

// --- helpers ---------------------------------------------------------------------

interface LockedActivity {
  id: string;
  status: string;
  capacity: number | null;
  registered_count: number;
  starts_at: Date;
  ends_at: Date;
  title: string;
  team_id: string | null;
  location_name: string | null;
  currency: string;
}

async function lockActivity(
  uow: UnitOfWork,
  activityId: string,
): Promise<LockedActivity | undefined> {
  const [row] = await uow.tx.$queryRaw<LockedActivity[]>`
    SELECT id, status, capacity, registered_count, starts_at, ends_at, title, team_id,
           location_name, currency
    FROM activities
    WHERE id = ${activityId}::uuid
    FOR UPDATE
  `;
  return row;
}

export const orderReference = (orderId: string): string =>
  `T-${orderId.replace(/-/g, '').slice(-8).toUpperCase()}`;

const firstNameOf = (name: string | null): string => name?.trim().split(/\s+/)[0] ?? '';

const intlLocale = (locale: string | null | undefined, fallback: string): string => {
  const base = (locale ?? fallback).toLowerCase();
  return base.startsWith('nl') ? 'nl-NL' : 'en-GB';
};

const money = (cents: number, currency: string, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);

export function ticketOrderToken(
  tenantId: string,
  order: { id: string; activityId: string },
): string {
  return signTicketOrderToken({ tenantId, activityId: order.activityId, orderId: order.id });
}

/** Seats left for a type: the lower of its quota and the activity capacity; null = no limit. */
function leftFor(
  type: { quota: number | null; takenCount: number },
  activity: { capacity: number | null; registeredCount: number },
): number | null {
  const byQuota = type.quota === null ? null : Math.max(0, type.quota - type.takenCount);
  const byCapacity =
    activity.capacity === null ? null : Math.max(0, activity.capacity - activity.registeredCount);
  if (byQuota === null) return byCapacity;
  if (byCapacity === null) return byQuota;
  return Math.min(byQuota, byCapacity);
}

function typeState(
  type: { salesStartAt: Date | null; salesEndAt: Date | null; membersOnly: boolean },
  activity: { status: string; startsAt: Date },
  left: number | null,
  isMember: boolean,
  now: Date,
): TicketOfferState {
  if (activity.status !== 'PUBLISHED') return 'ENDED';
  if (type.salesStartAt && now < type.salesStartAt) return 'NOT_YET';
  const end = type.salesEndAt ?? activity.startsAt;
  if (now >= end) return 'ENDED';
  if (type.membersOnly && !isMember) return 'MEMBERS_ONLY';
  if (left === 0) return 'SOLD_OUT';
  return 'ON_SALE';
}

/** Gives an order's seats back to both counters. Caller holds the activity lock. */
async function releaseSeats(
  uow: UnitOfWork,
  order: { activityId: string; ticketTypeId: string; quantity: number },
): Promise<void> {
  await uow.tx.activity.update({
    where: { id: order.activityId },
    data: { registeredCount: { decrement: order.quantity } },
  });
  await uow.tx.ticketType.update({
    where: { id: order.ticketTypeId },
    data: { takenCount: { decrement: order.quantity } },
  });
}

async function takeSeats(
  uow: UnitOfWork,
  order: { activityId: string; ticketTypeId: string; quantity: number },
): Promise<void> {
  await uow.tx.activity.update({
    where: { id: order.activityId },
    data: { registeredCount: { increment: order.quantity } },
  });
  await uow.tx.ticketType.update({
    where: { id: order.ticketTypeId },
    data: { takenCount: { increment: order.quantity } },
  });
}

/** Freed seats go to the member waiting list first, while the activity still lies ahead. */
async function promoteAfterRelease(
  uow: UnitOfWork,
  ctx: ServiceContext,
  activityId: string,
): Promise<void> {
  const activity = await uow.tx.activity.findUnique({
    where: { id: activityId },
    select: { status: true, title: true, startsAt: true, capacity: true, registeredCount: true },
  });
  if (!activity || activity.status !== 'PUBLISHED' || activity.startsAt <= new Date()) return;
  await promoteFromWaitlist(uow, ctx, {
    activityId,
    title: activity.title,
    startsAt: activity.startsAt,
    capacity: activity.capacity,
    registeredCount: activity.registeredCount,
  });
}

/** Expires the run-out holds of one activity. Caller holds the activity lock. */
async function expireStaleHoldsInTx(
  uow: UnitOfWork,
  activityId: string,
  now: Date,
): Promise<number> {
  const stale = await uow.tx.ticketOrder.findMany({
    where: { activityId, status: 'PENDING', holdExpiresAt: { lt: now } },
    select: { id: true, activityId: true, ticketTypeId: true, quantity: true },
  });
  let freed = 0;
  for (const order of stale) {
    const { count } = await uow.tx.ticketOrder.updateMany({
      where: { id: order.id, status: 'PENDING' },
      data: { status: 'EXPIRED', expiredAt: now },
    });
    if (count === 0) continue;
    await releaseSeats(uow, order);
    freed += order.quantity;
  }
  return freed;
}

interface MailOrder {
  id: string;
  activityId: string;
  buyerName: string | null;
  buyerEmail: string | null;
  memberId: string | null;
  locale: string | null;
  quantity: number;
  totalCents: number;
  currency: string;
}

async function queueTicketMail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  template: 'ticket.confirmed' | 'ticket.cancelled',
  order: MailOrder,
  extra: { reason?: string | null; refundCents?: number } = {},
): Promise<void> {
  if (!order.buyerEmail) return;
  const [activity, type] = await Promise.all([
    uow.tx.activity.findUnique({
      where: { id: order.activityId },
      select: { title: true, startsAt: true, locationName: true },
    }),
    uow.tx.ticketOrder.findUnique({
      where: { id: order.id },
      select: { ticketType: { select: { name: true } } },
    }),
  ]);
  if (!activity) return;
  const locale = intlLocale(order.locale, ctx.tenant.locale);
  const token = ticketOrderToken(ctx.tenant.id, order);
  const common = {
    // Lets the purge job find (and redact) this mail; the worker attaches the .ics by activity_id.
    ticket_order_id: order.id,
    activity_id: order.activityId,
    locale: order.locale ?? ctx.tenant.locale,
    first_name: firstNameOf(order.buyerName),
    title: activity.title,
    when_text: formatWhen(activity.startsAt, ctx.tenant.timezone, locale),
  };
  const vars =
    template === 'ticket.confirmed'
      ? {
          ...common,
          location: activity.locationName ?? '',
          ticket_type: type?.ticketType.name ?? '',
          quantity: String(order.quantity),
          amount: order.totalCents > 0 ? money(order.totalCents, order.currency, locale) : '',
          url: ticketOrderUrl(ctx.tenant, token),
        }
      : {
          ...common,
          reason: extra.reason ?? '',
          amount: extra.refundCents ? money(extra.refundCents, order.currency, locale) : '',
        };
  await queueEmail(uow, ctx, {
    template,
    toEmail: order.buyerEmail,
    memberId: order.memberId,
    vars,
  });
}

const mailOrderSelect = {
  id: true,
  activityId: true,
  ticketTypeId: true,
  buyerName: true,
  buyerEmail: true,
  memberId: true,
  locale: true,
  quantity: true,
  totalCents: true,
  currency: true,
  status: true,
} satisfies Prisma.TicketOrderSelect;

// --- the public side ----------------------------------------------------------------

async function loadVisibleActivity(ctx: ServiceContext, activityId: string) {
  const activity = await forTenant(ctx.tenant.id).activity.findFirst({
    where: { id: activityId, teamId: null, ...(await visibilityFilter(ctx)) },
    select: {
      id: true,
      title: true,
      startsAt: true,
      endsAt: true,
      timezone: true,
      locationName: true,
      locationAddress: true,
      status: true,
      capacity: true,
      registeredCount: true,
    },
  });
  if (!activity) throw new NotFoundError('Activity');
  return activity;
}

/** Ticket types on the public activity page, with what is left for the caller. */
export async function getTicketOffer(
  ctx: ServiceContext,
  activityId: string,
  now: Date = new Date(),
): Promise<TicketOfferView> {
  const activity = await loadVisibleActivity(ctx, activityId);
  const db = forTenant(ctx.tenant.id);
  const isMember = ctx.actor.type === 'MEMBER';
  const [types, stale, member] = await Promise.all([
    db.ticketType.findMany({
      where: { activityId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    // Holds that ran out but were not swept yet do not count as taken.
    db.ticketOrder.groupBy({
      by: ['ticketTypeId'],
      where: { activityId, status: 'PENDING', holdExpiresAt: { lt: now } },
      _sum: { quantity: true },
    }),
    ctx.actor.type === 'MEMBER'
      ? db.member.findFirst({
          where: { id: ctx.actor.memberId },
          select: {
            firstName: true,
            preferredName: true,
            lastName: true,
            namePrefix: true,
            email: true,
          },
        })
      : Promise.resolve(null),
  ]);
  const staleByType = new Map(stale.map((row) => [row.ticketTypeId, row._sum.quantity ?? 0]));
  const staleTotal = [...staleByType.values()].reduce((sum, n) => sum + n, 0);
  const capacityView = {
    capacity: activity.capacity,
    registeredCount: activity.registeredCount - staleTotal,
  };

  const offer = types.map((type) => {
    const left = leftFor(
      { quota: type.quota, takenCount: type.takenCount - (staleByType.get(type.id) ?? 0) },
      capacityView,
    );
    const state = typeState(type, activity, left, isMember, now);
    return {
      id: type.id,
      name: type.name,
      description: type.description,
      priceCents: type.priceCents,
      currency: type.currency,
      membersOnly: type.membersOnly,
      maxQuantity: state === 'ON_SALE' ? Math.min(type.maxPerOrder, left ?? type.maxPerOrder) : 0,
      left,
      state,
      salesStartAt: type.salesStartAt?.toISOString() ?? null,
      salesEndAt: type.salesEndAt?.toISOString() ?? null,
    };
  });

  return {
    activity: {
      id: activity.id,
      title: activity.title,
      startsAt: activity.startsAt.toISOString(),
      endsAt: activity.endsAt.toISOString(),
      timezone: activity.timezone,
      locationName: activity.locationName,
      status: activity.status,
    },
    open: offer.some((type) => type.state === 'ON_SALE'),
    holdMinutes: TICKET_HOLD_MINUTES,
    types: offer,
    buyer: member
      ? {
          name: [
            member.preferredName?.trim() || member.firstName,
            member.namePrefix,
            member.lastName,
          ]
            .filter(Boolean)
            .join(' '),
          email: member.email,
        }
      : null,
  };
}

/** The signed form token + proof-of-work for the checkout form. */
export async function issueTicketChallenge(
  ctx: ServiceContext,
  activityId: string,
): Promise<SignupChallenge> {
  await loadVisibleActivity(ctx, activityId);
  return issueSignupChallenge(ctx, `ticket:${activityId}`);
}

const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

/**
 * Checkout: holds the seats and starts the Mollie payment. Protected like the
 * public sign-up form (honeypot, signed token with minimum fill time,
 * proof-of-work, single use) plus a per-address daily limit; the per-IP limit
 * sits in the route.
 */
export async function createTicketCheckout(
  ctx: ServiceContext,
  activityId: string,
  input: TicketCheckoutInput,
  now: Date = new Date(),
): Promise<TicketCheckoutResult> {
  const proof = input.proof;
  if (proof?.website && proof.website.trim() !== '') {
    logger.warn({ tenantId: ctx.tenant.id, activityId }, 'ticket checkout honeypot');
    // A plausible answer; the token leads nowhere.
    return {
      orderToken: signTicketOrderToken({
        tenantId: ctx.tenant.id,
        activityId,
        orderId: randomUUID(),
      }),
      status: 'PENDING',
      checkoutUrl: null,
    };
  }
  if (!proof)
    throw new AppError(400, 'signup.protection_missing', 'Please reload the page and try again.');
  const { salt } = checkSignupProof(ctx, `ticket:${activityId}`, proof, now);

  const redis = getRedis();
  const claimKey = `ticket-pow:${ctx.tenant.id}:${salt}`;
  const claimed = await redis.set(claimKey, '1', 'EX', 25 * 3600, 'NX');
  if (claimed !== 'OK') {
    throw new AppError(
      400,
      'signup.token_replayed',
      'This form was already submitted. Please reload the page.',
    );
  }
  try {
    const { local, domain } = signupEmailParts(input.buyerEmail);
    const attemptKey = `ticket-email:${ctx.tenant.id}:${sha256Hex(`${local}@${domain}`)}`;
    const attempts = await redis.incr(attemptKey);
    if (attempts === 1) await redis.expire(attemptKey, 24 * 3600);
    if (attempts > TICKET_EMAIL_ATTEMPTS_PER_DAY) {
      throw new RateLimitError(
        await redis.ttl(attemptKey),
        'Too many orders for this email address today',
      );
    }
    return await placeOrder(ctx, activityId, input, now);
  } catch (error) {
    // A human fixing a typo or picking another type reuses the token; only a placed order burns it.
    if (error instanceof AppError && error.status < 500) await redis.del(claimKey);
    throw error;
  }
}

/** The order itself, without the bot protection (tests and internal callers). */
export async function placeOrder(
  ctx: ServiceContext,
  activityId: string,
  input: Omit<TicketCheckoutInput, 'proof'>,
  now: Date = new Date(),
): Promise<TicketCheckoutResult> {
  await loadVisibleActivity(ctx, activityId);

  let memberId: string | null = null;
  if (ctx.actor.type === 'MEMBER') {
    const member = await forTenant(ctx.tenant.id).member.findFirst({
      where: { id: ctx.actor.memberId, deletedAt: null, anonymizedAt: null },
      select: { id: true, status: true },
    });
    if (member) memberId = member.id;
  }

  const order = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const activity = await lockActivity(uow, activityId);
    if (!activity || activity.team_id) throw new NotFoundError('Activity');
    if (activity.status !== 'PUBLISHED') {
      throw new ConflictError('ticket.not_on_sale', 'Tickets for this activity are not on sale');
    }
    await expireStaleHoldsInTx(uow, activityId, now);

    const type = await uow.tx.ticketType.findFirst({
      where: { id: input.ticketTypeId, activityId, archivedAt: null },
    });
    if (!type) throw new NotFoundError('Ticket type', 'ticket_type_not_found');
    const counters = await uow.tx.activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { capacity: true, registeredCount: true, startsAt: true, status: true },
    });

    let isMember = false;
    if (type.membersOnly && memberId) {
      const member = await uow.tx.member.findUnique({
        where: { id: memberId },
        select: { status: true },
      });
      isMember = member?.status === 'ACTIVE';
    } else {
      isMember = memberId !== null;
    }
    const left = leftFor(type, counters);
    const state = typeState(type, counters, left, isMember, now);
    if (state === 'NOT_YET' || state === 'ENDED') {
      throw new ConflictError('ticket.sales_closed', 'Sales for this ticket are closed');
    }
    if (state === 'MEMBERS_ONLY') {
      throw new ForbiddenError('Sign in as a member to buy this ticket', 'ticket.members_only');
    }
    if (input.quantity > type.maxPerOrder) {
      throw new ValidationError(`At most ${type.maxPerOrder} tickets per order`, [
        { path: 'quantity', message: `At most ${type.maxPerOrder} tickets per order` },
      ]);
    }
    if (left !== null && left < input.quantity) {
      throw new ConflictError(
        'ticket.sold_out',
        left === 0 ? 'Sold out' : `Only ${left} ticket(s) left`,
      );
    }
    if (type.membersOnly && memberId) {
      const already = await uow.tx.ticketOrder.aggregate({
        where: { memberId, ticketTypeId: type.id, status: { in: ['PENDING', 'PAID'] } },
        _sum: { quantity: true },
      });
      if ((already._sum.quantity ?? 0) + input.quantity > type.maxPerOrder) {
        throw new ConflictError(
          'ticket.member_limit',
          `Members can buy at most ${type.maxPerOrder} of these tickets`,
        );
      }
    }

    const free = type.priceCents === 0;
    const created = await uow.tx.ticketOrder.create({
      data: {
        tenantId: ctx.tenant.id,
        activityId,
        ticketTypeId: type.id,
        memberId,
        status: free ? 'PAID' : 'PENDING',
        quantity: input.quantity,
        unitPriceCents: type.priceCents,
        totalCents: type.priceCents * input.quantity,
        currency: type.currency,
        buyerName: input.buyerName,
        buyerEmail: input.buyerEmail,
        locale: input.locale ?? null,
        holdExpiresAt: new Date(now.getTime() + HOLD_MS),
        paidAt: free ? now : null,
      },
      select: mailOrderSelect,
    });
    await takeSeats(uow, created);
    if (free) await queueTicketMail(uow, ctx, 'ticket.confirmed', created);
    await recordAudit(uow, ctx, {
      action: 'ticket.order_created',
      entityType: 'TicketOrder',
      entityId: created.id,
      // No buyer data in the audit log: it outlives the retention period.
      after: {
        activityId,
        ticketTypeId: type.id,
        quantity: input.quantity,
        totalCents: created.totalCents,
      },
    });
    return { ...created, title: activity.title };
  });

  const orderToken = ticketOrderToken(ctx.tenant.id, order);
  if (order.status === 'PAID') return { orderToken, status: 'PAID', checkoutUrl: null };

  try {
    const checkoutUrl = await startOrderPayment(ctx.tenant, order, orderToken);
    return { orderToken, status: 'PENDING', checkoutUrl };
  } catch (error) {
    logger.error({ err: error, orderId: order.id }, 'could not start the ticket payment');
    await releaseHold(ctx, order.id, CANCEL_REASONS.PAYMENT_UNAVAILABLE);
    throw new AppError(
      503,
      'payment.unavailable',
      'Online payment is not available right now. Please try again later.',
    );
  }
}

/** Gives the seats of a still-pending order back at once (Mollie down at checkout). */
async function releaseHold(ctx: ServiceContext, orderId: string, reason: string): Promise<void> {
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const order = await uow.tx.ticketOrder.findUnique({
      where: { id: orderId },
      select: mailOrderSelect,
    });
    if (!order) return;
    await lockActivity(uow, order.activityId);
    const { count } = await uow.tx.ticketOrder.updateMany({
      where: { id: orderId, status: 'PENDING' },
      data: { status: 'EXPIRED', expiredAt: new Date(), cancelReason: reason },
    });
    if (count > 0) await releaseSeats(uow, order);
  });
}

/** Creates (or reuses for 10 minutes) the Mollie payment of an order; returns the checkout URL. */
async function startOrderPayment(
  tenant: TenantContext,
  order: {
    id: string;
    activityId: string;
    memberId: string | null;
    totalCents: number;
    currency: string;
    title: string;
  },
  orderToken: string,
): Promise<string> {
  const db = forTenant(tenant.id);
  const reusable = await db.payment.findFirst({
    where: {
      ticketOrderId: order.id,
      status: 'PENDING',
      checkoutUrl: { not: null },
      createdAt: { gt: new Date(Date.now() - REUSE_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
    select: { checkoutUrl: true },
  });
  if (reusable?.checkoutUrl) return reusable.checkoutUrl;

  const env = loadEnv();
  // No buyer data goes to Mollie: the description names the activity only.
  const description = `${tenant.name} - ${order.title} (${orderReference(order.id)})`.slice(0, 255);
  const ctx = systemContext(tenant, `ticket-pay:${order.id}`);
  const payment = await withTenantTransaction(tenant.id, async (uow) => {
    const created = await uow.tx.payment.create({
      data: {
        tenantId: tenant.id,
        memberId: order.memberId,
        ticketOrderId: order.id,
        provider: 'MOLLIE',
        status: 'PENDING',
        amountCents: order.totalCents,
        currency: order.currency,
        description: description.slice(0, 300),
      },
      select: { id: true },
    });
    await recordAudit(uow, ctx, {
      action: 'payment.ticket_started',
      entityType: 'Payment',
      entityId: created.id,
      after: { ticketOrderId: order.id, amountCents: order.totalCents },
    });
    return created;
  });

  try {
    const provider = await ports.payments(tenant.id).createPayment({
      amountCents: order.totalCents,
      currency: order.currency,
      description,
      reference: payment.id,
      redirectUrl: `${ticketOrderUrl(tenant, orderToken)}?return=1`,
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
    return provider.checkoutUrl;
  } catch (error) {
    await db.payment.update({
      where: { id: payment.id },
      data: { status: 'FAILED', failureReason: 'checkout could not be started' },
    });
    throw error;
  }
}

async function loadOrderByToken(tenant: TenantContext, token: string) {
  const claims = verifyTicketOrderToken(extractTicketToken(token));
  // Unknown, forged and foreign-tenant tokens look the same.
  if (!claims || claims.tenantId !== tenant.id) throw new NotFoundError('Ticket');
  const order = await forTenant(tenant.id).ticketOrder.findFirst({
    where: { id: claims.orderId, activityId: claims.activityId },
    select: {
      ...mailOrderSelect,
      holdExpiresAt: true,
      cancelReason: true,
      checkedInAt: true,
      arrivedCount: true,
      ticketType: { select: { name: true } },
      activity: {
        select: {
          id: true,
          title: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          locationName: true,
          locationAddress: true,
          status: true,
        },
      },
      payments: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          status: true,
          amountCents: true,
          refundedCents: true,
          refunds: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { status: true, amountCents: true },
          },
        },
      },
    },
  });
  if (!order) throw new NotFoundError('Ticket');
  return order;
}

function paymentState(status: string | undefined): TicketOrderPublicView['payment'] {
  if (!status) return 'NONE';
  if (status === 'PAID' || status === 'REFUNDED' || status === 'CHARGED_BACK') return 'PAID';
  if (status === 'PENDING' || status === 'AUTHORIZED') return 'OPEN';
  return 'FAILED';
}

/** The buyer's ticket page (and the Mollie return page): first name only. */
export async function getTicketOrderPublic(
  tenant: TenantContext,
  token: string,
  now: Date = new Date(),
): Promise<TicketOrderPublicView> {
  const order = await loadOrderByToken(tenant, token);
  const paid = order.payments.find((p) => ['PAID', 'REFUNDED', 'CHARGED_BACK'].includes(p.status));
  const latest = paid ?? order.payments[0];
  const holdRunning = order.holdExpiresAt > now;
  const payment = paymentState(latest?.status);
  // A run-out hold the sweeper has not reached yet already reads as expired, unless money is on its way.
  const status =
    order.status === 'PENDING' && !holdRunning && payment !== 'OPEN' && payment !== 'PAID'
      ? 'EXPIRED'
      : order.status;
  const refund = paid?.refunds[0] ?? null;
  return {
    status,
    payment,
    firstName: firstNameOf(order.buyerName),
    ticketTypeName: order.ticketType.name,
    quantity: order.quantity,
    totalCents: order.totalCents,
    currency: order.currency,
    holdExpiresAt: order.holdExpiresAt.toISOString(),
    canRetry: order.status === 'PENDING' && holdRunning && payment !== 'PAID',
    activity: {
      id: order.activity.id,
      title: order.activity.title,
      startsAt: order.activity.startsAt.toISOString(),
      endsAt: order.activity.endsAt.toISOString(),
      timezone: order.activity.timezone,
      locationName: order.activity.locationName,
      locationAddress: order.activity.locationAddress,
      status: order.activity.status,
    },
    associationName: tenant.name,
    qrPayload: order.status === 'PAID' ? ticketOrderUrl(tenant, extractTicketToken(token)) : null,
    checkedInAt: order.checkedInAt?.toISOString() ?? null,
    arrivedCount: order.arrivedCount,
    cancelReason:
      order.status === 'CANCELLED' || status === 'EXPIRED' ? (order.cancelReason ?? null) : null,
    refund: refund ? { status: refund.status, amountCents: refund.amountCents } : null,
  };
}

/** "Pay again" on the ticket page, while the hold lasts. */
export async function retryTicketOrderPayment(
  tenant: TenantContext,
  token: string,
): Promise<{ status: 'checkout'; checkoutUrl: string } | { status: 'paid' | 'closed' }> {
  const order = await loadOrderByToken(tenant, token);
  if (order.status === 'PAID') return { status: 'paid' };
  if (order.status !== 'PENDING' || order.holdExpiresAt <= new Date()) return { status: 'closed' };
  if (order.payments.some((p) => p.status === 'PAID')) return { status: 'paid' };
  const checkoutUrl = await startOrderPayment(
    tenant,
    { ...order, title: order.activity.title },
    extractTicketToken(token),
  );
  return { status: 'checkout', checkoutUrl };
}

// --- payment webhook -------------------------------------------------------------------

/**
 * Called by `handlePaymentNotification` inside its transaction when a payment of
 * a ticket order became PAID. Returns true when that money has to go back (the
 * caller refunds after the commit): the order was cancelled meanwhile, the hold
 * ran out and the seat is gone, or another payment already paid the order.
 */
export async function settleTicketPaymentInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  paymentId: string,
  now: Date = new Date(),
): Promise<{ refund: boolean }> {
  const payment = await uow.tx.payment.findUnique({
    where: { id: paymentId },
    select: { ticketOrderId: true, amountCents: true },
  });
  if (!payment?.ticketOrderId) return { refund: false };
  const head = await uow.tx.ticketOrder.findUnique({
    where: { id: payment.ticketOrderId },
    select: { activityId: true },
  });
  if (!head) return { refund: false };
  // Lock order: activity first, then the order, the same as checkout and expiry.
  await lockActivity(uow, head.activityId);
  const order = await uow.tx.ticketOrder.findUniqueOrThrow({
    where: { id: payment.ticketOrderId },
    select: {
      ...mailOrderSelect,
      ticketType: { select: { archivedAt: true, quota: true, takenCount: true } },
    },
  });

  switch (order.status) {
    case 'PENDING': {
      await uow.tx.ticketOrder.update({
        where: { id: order.id },
        data: { status: 'PAID', paidAt: now },
      });
      await queueTicketMail(uow, ctx, 'ticket.confirmed', order);
      await recordAudit(uow, ctx, {
        action: 'ticket.order_paid',
        entityType: 'TicketOrder',
        entityId: order.id,
        after: { paymentId },
      });
      return { refund: false };
    }
    case 'PAID': {
      const other = await uow.tx.payment.count({
        where: {
          ticketOrderId: order.id,
          id: { not: paymentId },
          status: { in: ['PAID', 'REFUNDED'] },
        },
      });
      return { refund: other > 0 };
    }
    case 'EXPIRED': {
      const activity = await uow.tx.activity.findUniqueOrThrow({
        where: { id: order.activityId },
        select: { status: true, startsAt: true, capacity: true, registeredCount: true },
      });
      const left = leftFor(order.ticketType, activity);
      const fits =
        activity.status === 'PUBLISHED' &&
        activity.startsAt > now &&
        !order.ticketType.archivedAt &&
        (left === null || left >= order.quantity);
      if (fits) {
        await uow.tx.ticketOrder.update({
          where: { id: order.id },
          data: { status: 'PAID', paidAt: now, expiredAt: null, cancelReason: null },
        });
        await takeSeats(uow, order);
        await queueTicketMail(uow, ctx, 'ticket.confirmed', order);
        await recordAudit(uow, ctx, {
          action: 'ticket.order_paid_late',
          entityType: 'TicketOrder',
          entityId: order.id,
          after: { paymentId },
        });
        return { refund: false };
      }
      await uow.tx.ticketOrder.update({
        where: { id: order.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: CANCEL_REASONS.LATE_PAYMENT_NO_SEAT,
        },
      });
      await queueTicketMail(uow, ctx, 'ticket.cancelled', order, {
        reason: lateReason(order.locale ?? ctx.tenant.locale),
        refundCents: payment.amountCents,
      });
      await recordAudit(uow, ctx, {
        action: 'ticket.order_late_refund',
        entityType: 'TicketOrder',
        entityId: order.id,
        after: { paymentId },
      });
      return { refund: true };
    }
    case 'CANCELLED':
      return { refund: true };
  }
}

const lateReason = (locale: string): string =>
  locale.toLowerCase().startsWith('nl')
    ? 'Je betaling kwam binnen nadat de reservering was verlopen en er is geen plaats meer.'
    : 'Your payment arrived after the reservation had expired and there is no seat left.';

/** Refund a ticket payment that has to go back; never throws (the sales page shows "refund needed"). */
export async function refundTicketPaymentQuietly(
  tenant: TenantContext,
  paymentId: string,
  reason: string,
): Promise<void> {
  try {
    await performRefund(systemContext(tenant, `ticket-refund:${paymentId}`), paymentId, { reason });
  } catch (error) {
    logger.warn({ err: error, paymentId }, 'ticket refund failed; the board must refund');
  }
}

// --- cancellations and refunds --------------------------------------------------------------

/**
 * The activity was cancelled: every held and sold order is cancelled, paid
 * buyers get an email and their money back. Runs after `cancelActivity`
 * commits. Never throws.
 */
export async function cancelTicketOrdersForActivity(
  ctx: ServiceContext,
  activityId: string,
  reason: string | null,
): Promise<number> {
  try {
    const paidOrderIds = await withTenantTransaction(ctx.tenant.id, async (uow) => {
      await lockActivity(uow, activityId);
      const orders = await uow.tx.ticketOrder.findMany({
        where: { activityId, status: { in: ['PENDING', 'PAID'] } },
        select: mailOrderSelect,
      });
      const paid: string[] = [];
      for (const order of orders) {
        await uow.tx.ticketOrder.update({
          where: { id: order.id },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: CANCEL_REASONS.ACTIVITY_CANCELLED,
          },
        });
        await releaseSeats(uow, order);
        if (order.status === 'PAID') {
          paid.push(order.id);
          await queueTicketMail(uow, ctx, 'ticket.cancelled', order, {
            reason,
            refundCents: order.totalCents,
          });
        }
      }
      if (orders.length > 0) {
        await recordAudit(uow, ctx, {
          action: 'ticket.orders_cancelled',
          entityType: 'Activity',
          entityId: activityId,
          after: { orders: orders.length, paid: paid.length },
        });
      }
      return paid;
    });
    if (paidOrderIds.length > 0) {
      const payments = await forTenant(ctx.tenant.id).payment.findMany({
        where: { ticketOrderId: { in: paidOrderIds }, status: 'PAID' },
        select: { id: true },
      });
      for (const payment of payments) {
        await refundTicketPaymentQuietly(ctx.tenant, payment.id, 'Activity cancelled');
      }
    }
    return paidOrderIds.length;
  } catch (error) {
    logger.error(
      { err: error, activityId },
      'could not cancel ticket orders of a cancelled activity',
    );
    return 0;
  }
}

/**
 * Board refund of one order: cancels it (seats back, waiting list promoted) and
 * refunds the whole amount through Mollie, or with `manual` only records that
 * the money went back otherwise. On an order that is already cancelled with
 * money outstanding it retries the refund.
 */
export async function refundTicketOrder(
  ctx: ServiceContext,
  orderId: string,
  input: RefundTicketOrderInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const db = forTenant(ctx.tenant.id);
  const order = await db.ticketOrder.findFirst({ where: { id: orderId }, select: mailOrderSelect });
  if (!order) throw new NotFoundError('Ticket order');
  if (order.status !== 'PAID' && order.status !== 'CANCELLED') {
    throw new ConflictError('ticket.not_refundable', 'Only paid orders can be refunded');
  }
  const payment = await db.payment.findFirst({
    where: { ticketOrderId: orderId, status: 'PAID' },
    orderBy: { paidAt: 'asc' },
    select: { id: true, amountCents: true, refundedCents: true },
  });
  if (order.status === 'CANCELLED' && (!payment || payment.refundedCents >= payment.amountCents)) {
    throw new ConflictError('payment.not_refundable', 'Nothing to refund');
  }

  if (order.status === 'PAID') {
    await withTenantTransaction(ctx.tenant.id, async (uow) => {
      await lockActivity(uow, order.activityId);
      const { count } = await uow.tx.ticketOrder.updateMany({
        where: { id: orderId, status: 'PAID' },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelReason: CANCEL_REASONS.REFUNDED_BY_BOARD,
        },
      });
      if (count === 0) return;
      await releaseSeats(uow, order);
      await promoteAfterRelease(uow, ctx, order.activityId);
      await queueTicketMail(uow, ctx, 'ticket.cancelled', order, {
        reason: input.reason ?? null,
        refundCents: payment ? payment.amountCents - payment.refundedCents : 0,
      });
      await recordAudit(uow, ctx, {
        action: 'ticket.order_refunded',
        entityType: 'TicketOrder',
        entityId: orderId,
        after: { manual: input.manual, reason: input.reason ?? null },
      });
    });
  }
  if (payment && payment.refundedCents < payment.amountCents) {
    await performRefund(ctx, payment.id, {
      reason: input.reason ?? 'Ticket refunded',
      manual: input.manual,
    });
  }
}

// --- worker jobs ----------------------------------------------------------------------------

/** Expires one run-out hold (worker). Returns whether it was still pending. */
export async function expireTicketHold(
  tenant: TenantContext,
  orderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const ctx = systemContext(tenant, `ticket-expiry:${orderId}`);
  return withTenantTransaction(tenant.id, async (uow) => {
    const order = await uow.tx.ticketOrder.findUnique({
      where: { id: orderId },
      select: mailOrderSelect,
    });
    if (!order) return false;
    await lockActivity(uow, order.activityId);
    const { count } = await uow.tx.ticketOrder.updateMany({
      where: { id: orderId, status: 'PENDING', holdExpiresAt: { lt: now } },
      data: { status: 'EXPIRED', expiredAt: now },
    });
    if (count === 0) return false;
    await releaseSeats(uow, order);
    await promoteAfterRelease(uow, ctx, order.activityId);
    return true;
  });
}

/**
 * Retention: buyer name and email go 30 days after the activity ended, and 7
 * days after creation for orders that were never paid. Emails sent for the order
 * lose their address and variables. Amounts and dates stay for the books.
 */
export async function purgeTicketBuyerData(now: Date = new Date()): Promise<number> {
  const db = systemClient();
  const rows = await db.ticketOrder.findMany({
    where: {
      purgedAt: null,
      OR: [
        {
          activity: {
            endsAt: { lt: new Date(now.getTime() - TICKET_BUYER_RETENTION_DAYS * DAY_MS) },
          },
        },
        {
          status: { in: ['EXPIRED', 'CANCELLED'] },
          paidAt: null,
          createdAt: { lt: new Date(now.getTime() - UNPAID_ORDER_RETENTION_DAYS * DAY_MS) },
        },
      ],
    },
    select: { id: true, tenantId: true },
    take: 1000,
  });
  for (const row of rows) {
    await db.ticketOrder.update({
      where: { id: row.id },
      data: { buyerName: null, buyerEmail: null, purgedAt: now },
    });
    await db.emailMessage.updateMany({
      where: {
        tenantId: row.tenantId,
        template: { in: ['ticket.confirmed', 'ticket.cancelled'] },
        payload: { path: ['ticket_order_id'], equals: row.id },
      },
      data: { toEmail: 'redacted@invalid', payload: { ticket_order_id: row.id } },
    });
  }
  return rows.length;
}

// --- board: ticket types ------------------------------------------------------------------

function assertCanSee(ctx: ServiceContext): void {
  if (
    !canAny(ctx.actor, [
      PERMISSIONS.ACTIVITIES_WRITE,
      PERMISSIONS.SIGNUPS_READ,
      PERMISSIONS.PAYMENTS_READ,
    ])
  ) {
    throw new ForbiddenError(
      `Missing permission: ${PERMISSIONS.SIGNUPS_READ}`,
      'missing_permission',
    );
  }
}

type TypeRow = Prisma.TicketTypeGetPayload<object>;

async function typeCounts(tenantId: string, activityId: string) {
  const rows = await forTenant(tenantId).ticketOrder.groupBy({
    by: ['ticketTypeId', 'status'],
    where: { activityId, status: { in: ['PENDING', 'PAID'] } },
    _sum: { quantity: true, totalCents: true },
  });
  const sold = new Map<string, number>();
  const held = new Map<string, number>();
  const revenue = new Map<string, number>();
  for (const row of rows) {
    const qty = row._sum.quantity ?? 0;
    if (row.status === 'PAID') {
      sold.set(row.ticketTypeId, (sold.get(row.ticketTypeId) ?? 0) + qty);
      revenue.set(
        row.ticketTypeId,
        (revenue.get(row.ticketTypeId) ?? 0) + (row._sum.totalCents ?? 0),
      );
    } else held.set(row.ticketTypeId, (held.get(row.ticketTypeId) ?? 0) + qty);
  }
  return { sold, held, revenue };
}

function typeView(
  type: TypeRow,
  counts: { sold: Map<string, number>; held: Map<string, number> },
): TicketTypeView {
  return {
    id: type.id,
    activityId: type.activityId,
    name: type.name,
    description: type.description,
    priceCents: type.priceCents,
    currency: type.currency,
    quota: type.quota,
    membersOnly: type.membersOnly,
    maxPerOrder: type.maxPerOrder,
    salesStartAt: type.salesStartAt?.toISOString() ?? null,
    salesEndAt: type.salesEndAt?.toISOString() ?? null,
    sortOrder: type.sortOrder,
    archivedAt: type.archivedAt?.toISOString() ?? null,
    soldCount: counts.sold.get(type.id) ?? 0,
    heldCount: counts.held.get(type.id) ?? 0,
  };
}

export async function listTicketTypes(
  ctx: ServiceContext,
  activityId: string,
): Promise<TicketTypeView[]> {
  assertCanSee(ctx);
  const db = forTenant(ctx.tenant.id);
  const activity = await db.activity.findFirst({ where: { id: activityId }, select: { id: true } });
  if (!activity) throw new NotFoundError('Activity');
  const [types, counts] = await Promise.all([
    db.ticketType.findMany({
      where: { activityId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    typeCounts(ctx.tenant.id, activityId),
  ]);
  return types.map((type) => typeView(type, counts));
}

export async function createTicketType(
  ctx: ServiceContext,
  activityId: string,
  input: CreateTicketTypeInput,
): Promise<TicketTypeView> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const activity = await uow.tx.activity.findUnique({
      where: { id: activityId },
      select: { status: true, teamId: true, currency: true },
    });
    if (!activity) throw new NotFoundError('Activity');
    if (activity.teamId)
      throw new ConflictError('activity.team_event', 'Team trainings do not sell tickets');
    if (activity.status === 'CANCELLED') {
      throw new ConflictError('activity.cancelled', 'A cancelled activity cannot be edited');
    }
    const count = await uow.tx.ticketType.count({ where: { activityId, archivedAt: null } });
    const type = await uow.tx.ticketType.create({
      data: {
        tenantId: ctx.tenant.id,
        activityId,
        name: input.name,
        description: input.description ?? null,
        priceCents: input.priceCents,
        currency: activity.currency,
        quota: input.quota ?? null,
        membersOnly: input.membersOnly,
        maxPerOrder: input.maxPerOrder,
        salesStartAt: input.salesStartAt ?? null,
        salesEndAt: input.salesEndAt ?? null,
        sortOrder: input.sortOrder ?? count,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'ticket.type_created',
      entityType: 'TicketType',
      entityId: type.id,
      after: { activityId, name: type.name, priceCents: type.priceCents, quota: type.quota },
    });
    return typeView(type, { sold: new Map(), held: new Map() });
  });
}

export async function updateTicketType(
  ctx: ServiceContext,
  typeId: string,
  input: UpdateTicketTypeInput,
): Promise<TicketTypeView> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  const head = await forTenant(ctx.tenant.id).ticketType.findFirst({
    where: { id: typeId, archivedAt: null },
    select: { activityId: true },
  });
  if (!head) throw new NotFoundError('Ticket type');
  const type = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Under the activity lock: a quota check must not race a checkout.
    await lockActivity(uow, head.activityId);
    const before = await uow.tx.ticketType.findUniqueOrThrow({ where: { id: typeId } });
    if (input.quota != null && input.quota < before.takenCount) {
      throw new ConflictError(
        'ticket.quota_below_taken',
        `${before.takenCount} tickets of this type are already sold or held`,
      );
    }
    const data: Prisma.TicketTypeUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description ?? null;
    if (input.priceCents !== undefined) data.priceCents = input.priceCents;
    if (input.quota !== undefined) data.quota = input.quota ?? null;
    if (input.membersOnly !== undefined) data.membersOnly = input.membersOnly;
    if (input.maxPerOrder !== undefined) data.maxPerOrder = input.maxPerOrder;
    if (input.salesStartAt !== undefined) data.salesStartAt = input.salesStartAt ?? null;
    if (input.salesEndAt !== undefined) data.salesEndAt = input.salesEndAt ?? null;
    if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
    const after = await uow.tx.ticketType.update({ where: { id: typeId }, data });
    await recordAudit(uow, ctx, {
      action: 'ticket.type_updated',
      entityType: 'TicketType',
      entityId: typeId,
      before: { name: before.name, priceCents: before.priceCents, quota: before.quota },
      after: { name: after.name, priceCents: after.priceCents, quota: after.quota },
    });
    return after;
  });
  return typeView(type, await typeCounts(ctx.tenant.id, type.activityId));
}

/** Deletes a type nobody ordered; one with orders is archived (hidden from sale, kept for the books). */
export async function deleteTicketType(
  ctx: ServiceContext,
  typeId: string,
): Promise<{ archived: boolean }> {
  assertPermission(ctx, PERMISSIONS.ACTIVITIES_WRITE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const type = await uow.tx.ticketType.findUnique({
      where: { id: typeId },
      select: { id: true, archivedAt: true },
    });
    if (!type || type.archivedAt) throw new NotFoundError('Ticket type');
    const orders = await uow.tx.ticketOrder.count({ where: { ticketTypeId: typeId } });
    if (orders > 0) {
      await uow.tx.ticketType.update({ where: { id: typeId }, data: { archivedAt: new Date() } });
    } else {
      await uow.tx.ticketType.delete({ where: { id: typeId } });
    }
    await recordAudit(uow, ctx, {
      action: orders > 0 ? 'ticket.type_archived' : 'ticket.type_deleted',
      entityType: 'TicketType',
      entityId: typeId,
    });
    return { archived: orders > 0 };
  });
}

// --- board: sales -------------------------------------------------------------------------

const OPEN_REFUND = ['PENDING', 'QUEUED', 'PROCESSING'];

export async function getTicketSales(
  ctx: ServiceContext,
  activityId: string,
): Promise<TicketSalesView> {
  assertCanSee(ctx);
  const db = forTenant(ctx.tenant.id);
  const activity = await db.activity.findFirst({
    where: { id: activityId },
    select: {
      id: true,
      title: true,
      startsAt: true,
      status: true,
      capacity: true,
      registeredCount: true,
      currency: true,
    },
  });
  if (!activity) throw new NotFoundError('Activity');
  const [types, counts, orders] = await Promise.all([
    db.ticketType.findMany({
      where: { activityId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    typeCounts(ctx.tenant.id, activityId),
    db.ticketOrder.findMany({
      // Unpaid orders whose hold ran out are noise on the sales page.
      where: { activityId, OR: [{ status: { not: 'EXPIRED' } }, { payments: { some: {} } }] },
      orderBy: { createdAt: 'desc' },
      take: 2000,
      select: {
        id: true,
        status: true,
        ticketTypeId: true,
        quantity: true,
        totalCents: true,
        currency: true,
        buyerName: true,
        buyerEmail: true,
        memberId: true,
        purgedAt: true,
        createdAt: true,
        paidAt: true,
        cancelledAt: true,
        cancelReason: true,
        checkedInAt: true,
        arrivedCount: true,
        payments: {
          where: { status: { in: ['PAID', 'REFUNDED', 'CHARGED_BACK'] } },
          orderBy: { paidAt: 'asc' },
          select: {
            id: true,
            status: true,
            amountCents: true,
            refundedCents: true,
            refunds: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } },
          },
        },
      },
    }),
  ]);
  const typeName = new Map(types.map((t) => [t.id, t.name]));

  let refundedCents = 0;
  let refundsNeeded = 0;
  const orderViews: TicketOrderAdminView[] = orders.map((order) => {
    const payment = order.payments[0] ?? null;
    for (const p of order.payments) refundedCents += p.refundedCents;
    const refundStatus = payment?.refunds[0]?.status ?? null;
    // Money still with us for an order that is not valid, or a second payment on a paid order.
    const outstanding = order.payments.some(
      (p, index) =>
        p.status === 'PAID' &&
        p.refundedCents < p.amountCents &&
        (order.status !== 'PAID' || index > 0),
    );
    const refundNeeded = outstanding && !(refundStatus && OPEN_REFUND.includes(refundStatus));
    if (refundNeeded) refundsNeeded += 1;
    return {
      id: order.id,
      reference: orderReference(order.id),
      status: order.status,
      ticketTypeId: order.ticketTypeId,
      ticketTypeName: typeName.get(order.ticketTypeId) ?? '',
      quantity: order.quantity,
      totalCents: order.totalCents,
      currency: order.currency,
      buyerName: order.buyerName,
      buyerEmail: order.buyerEmail,
      memberId: order.memberId,
      purged: order.purgedAt !== null,
      createdAt: order.createdAt.toISOString(),
      paidAt: order.paidAt?.toISOString() ?? null,
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
      cancelReason: order.cancelReason,
      checkedInAt: order.checkedInAt?.toISOString() ?? null,
      arrivedCount: order.arrivedCount,
      payment: payment
        ? {
            id: payment.id,
            status: payment.status,
            amountCents: payment.amountCents,
            refundedCents: payment.refundedCents,
            refundStatus,
          }
        : null,
      refundNeeded,
    };
  });

  const typeViews = types.map((type) => ({
    ...typeView(type, counts),
    revenueCents: counts.revenue.get(type.id) ?? 0,
  }));
  const grossCents = orders
    .filter((o) => o.paidAt !== null)
    .reduce((sum, o) => sum + o.payments.reduce((s, p) => s + p.amountCents, 0), 0);
  return {
    activity: {
      id: activity.id,
      title: activity.title,
      startsAt: activity.startsAt.toISOString(),
      status: activity.status,
      capacity: activity.capacity,
      registeredCount: activity.registeredCount,
    },
    types: typeViews,
    totals: {
      soldTickets: typeViews.reduce((sum, t) => sum + t.soldCount, 0),
      heldTickets: typeViews.reduce((sum, t) => sum + t.heldCount, 0),
      grossCents,
      refundedCents,
      netCents: grossCents - refundedCents,
      currency: activity.currency,
      refundsNeeded,
    },
    orders: orderViews,
  };
}

/** CSV of the orders of one activity, `;` + decimal comma for Dutch associations. */
export async function exportTicketSalesCsv(
  ctx: ServiceContext,
  activityId: string,
): Promise<{ filename: string; body: string }> {
  const sales = await getTicketSales(ctx, activityId);
  const nl = ctx.tenant.locale.toLowerCase().startsWith('nl');
  const sep = nl ? ';' : ',';
  const amount = (cents: number): string => {
    const text = (cents / 100).toFixed(2);
    return nl ? text.replace('.', ',') : text;
  };
  const cell = (value: string): string => {
    const quoted = csvCell(value);
    return nl && quoted.includes(';') && !quoted.startsWith('"') ? `"${quoted}"` : quoted;
  };
  const header = [
    'reference',
    'status',
    'ticket_type',
    'quantity',
    'amount',
    'currency',
    'buyer_name',
    'buyer_email',
    'ordered_at',
    'paid_at',
    'cancelled_at',
    'refunded',
    'checked_in_at',
    'arrived',
  ];
  const lines = [header.join(sep)];
  for (const o of sales.orders) {
    lines.push(
      [
        o.reference,
        o.status,
        cell(o.ticketTypeName),
        String(o.quantity),
        amount(o.totalCents),
        o.currency,
        cell(o.purged ? '(purged)' : (o.buyerName ?? '')),
        cell(o.buyerEmail ?? ''),
        o.createdAt,
        o.paidAt ?? '',
        o.cancelledAt ?? '',
        amount(o.payment?.refundedCents ?? 0),
        o.checkedInAt ?? '',
        o.arrivedCount === null ? '' : String(o.arrivedCount),
      ].join(sep),
    );
  }
  const slug =
    sales.activity.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'activity';
  return { filename: `tickets-${slug}.csv`, body: `\uFEFF${lines.join('\r\n')}\r\n` };
}
