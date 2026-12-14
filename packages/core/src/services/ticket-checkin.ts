import {
  CHECK_IN_TONES,
  type CheckInMethod,
  type CheckInOutcome,
  type CheckInResult,
  type CheckInTotals,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { actorId, type ServiceContext } from '../context';
import { NotFoundError } from '../errors';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import type { TicketOrderClaims } from './checkin-token';

/**
 * Check-in of public ticket orders (docs/public-ticketing.md). Called from
 * checkin-service once it has verified access to the activity; kept separate so
 * that file only learns one new branch. One order = one QR code = the party.
 */

type Totals = (activityId: string) => Promise<CheckInTotals>;

/** Paid ticket orders at the door, folded into the check-in totals. */
export async function ticketTotalsOf(
  tenantId: string,
  activityId: string,
): Promise<NonNullable<CheckInTotals['tickets']>> {
  const rows = await forTenant(tenantId).ticketOrder.findMany({
    where: { activityId, status: 'PAID' },
    select: { quantity: true, checkedInAt: true, arrivedCount: true },
  });
  const totals = { orders: 0, checkedInOrders: 0, expectedPeople: 0, arrivedPeople: 0 };
  for (const row of rows) {
    totals.orders += 1;
    totals.expectedPeople += row.quantity;
    if (row.checkedInAt) {
      totals.checkedInOrders += 1;
      totals.arrivedPeople += row.arrivedCount ?? row.quantity;
    }
  }
  return totals;
}

export async function ticketOrderResult(
  ctx: ServiceContext,
  outcome: CheckInOutcome,
  orderId: string | null,
  activityId: string,
  totals: Totals,
  otherActivity: { id: string; title: string } | null = null,
): Promise<CheckInResult> {
  const base: CheckInResult = {
    outcome,
    tone: CHECK_IN_TONES[outcome],
    signupId: null,
    member: null,
    ticket: null,
    expectedCount: 0,
    arrivedCount: null,
    checkedInAt: null,
    checkedInByName: null,
    method: null,
    payment: { status: 'NONE', openAmountCents: 0 },
    otherActivity,
    totals: await totals(activityId),
  };
  if (!orderId) return base;
  const order = await forTenant(ctx.tenant.id).ticketOrder.findFirst({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      quantity: true,
      buyerName: true,
      checkedInAt: true,
      arrivedCount: true,
      checkedInBy: true,
      checkInMethod: true,
      totalCents: true,
      ticketType: { select: { name: true } },
    },
  });
  if (!order) return base;
  const checker = order.checkedInBy
    ? await forTenant(ctx.tenant.id).member.findFirst({
        where: { id: order.checkedInBy },
        select: { firstName: true, preferredName: true, namePrefix: true, lastName: true },
      })
    : null;
  const checkedIn = order.checkedInAt !== null;
  return {
    ...base,
    ticket: {
      orderId: order.id,
      holderFirstName: order.buyerName?.trim().split(/\s+/)[0] ?? '',
      ticketTypeName: order.ticketType.name,
      quantity: order.quantity,
    },
    expectedCount: order.quantity,
    arrivedCount: checkedIn ? (order.arrivedCount ?? order.quantity) : null,
    checkedInAt: order.checkedInAt?.toISOString() ?? null,
    checkedInByName: checker ? displayName(checker) : null,
    method: checkedIn ? ((order.checkInMethod as CheckInMethod | null) ?? 'QR') : null,
    payment:
      order.status === 'PAID'
        ? { status: 'PAID', openAmountCents: 0 }
        : order.status === 'PENDING'
          ? { status: 'OPEN', openAmountCents: order.totalCents }
          : { status: 'NONE', openAmountCents: 0 },
  };
}

/** A scanned ticket order token. Access to the activity is already checked by the caller. */
export async function scanTicketOrder(
  ctx: ServiceContext,
  activity: { id: string; status: string },
  claims: TicketOrderClaims,
  arrivedCount: number | undefined,
  totals: Totals,
): Promise<CheckInResult> {
  const db = forTenant(ctx.tenant.id);
  if (claims.activityId !== activity.id) {
    const other = await db.activity.findFirst({
      where: { id: claims.activityId },
      select: { id: true, title: true },
    });
    return ticketOrderResult(
      ctx,
      other ? 'WRONG_ACTIVITY' : 'INVALID_CODE',
      null,
      activity.id,
      totals,
      other,
    );
  }
  const order = await db.ticketOrder.findFirst({
    where: { id: claims.orderId, activityId: activity.id },
    select: { id: true, status: true, quantity: true, checkedInAt: true },
  });
  const done = (outcome: CheckInOutcome, id: string | null = order?.id ?? null) =>
    ticketOrderResult(ctx, outcome, id, activity.id, totals);

  if (!order) return done('INVALID_CODE', null);
  if (activity.status === 'CANCELLED') return done('ACTIVITY_CANCELLED');
  if (order.status === 'CANCELLED') return done('TICKET_CANCELLED');
  if (order.status !== 'PAID') return done('TICKET_NOT_PAID');
  if (order.checkedInAt) return done('ALREADY_CHECKED_IN');

  const arrived = Math.min(Math.max(arrivedCount ?? order.quantity, 1), order.quantity);
  const claimed = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Conditional update: two scanners at once give one check-in.
    const { count } = await uow.tx.ticketOrder.updateMany({
      where: { id: order.id, status: 'PAID', checkedInAt: null },
      data: {
        checkedInAt: new Date(),
        arrivedCount: arrived,
        checkedInBy: actorId(ctx.actor),
        checkInMethod: 'QR',
      },
    });
    if (count === 0) return false;
    await recordAudit(uow, ctx, {
      action: 'ticket.checked_in',
      entityType: 'TicketOrder',
      entityId: order.id,
      after: { activityId: activity.id, arrivedCount: arrived, expected: order.quantity },
    });
    return true;
  });
  return done(claimed ? 'CHECKED_IN' : 'ALREADY_CHECKED_IN');
}

export async function adjustTicketCheckIn(
  ctx: ServiceContext,
  activityId: string,
  orderId: string,
  arrivedCount: number,
  totals: Totals,
): Promise<CheckInResult> {
  const order = await forTenant(ctx.tenant.id).ticketOrder.findFirst({
    where: { id: orderId, activityId, checkedInAt: { not: null } },
    select: { id: true, quantity: true, arrivedCount: true },
  });
  if (!order) throw new NotFoundError('Check-in');
  const next = Math.min(Math.max(arrivedCount, 1), order.quantity);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.ticketOrder.update({ where: { id: order.id }, data: { arrivedCount: next } });
    await recordAudit(uow, ctx, {
      action: 'ticket.check_in_adjusted',
      entityType: 'TicketOrder',
      entityId: order.id,
      before: { arrivedCount: order.arrivedCount },
      after: { arrivedCount: next },
    });
  });
  return ticketOrderResult(ctx, 'CHECKED_IN', order.id, activityId, totals);
}

export async function undoTicketCheckIn(
  ctx: ServiceContext,
  activityId: string,
  orderId: string,
): Promise<void> {
  const order = await forTenant(ctx.tenant.id).ticketOrder.findFirst({
    where: { id: orderId, activityId, checkedInAt: { not: null } },
    select: { id: true },
  });
  if (!order) throw new NotFoundError('Check-in');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.ticketOrder.update({
      where: { id: order.id },
      data: { checkedInAt: null, arrivedCount: null, checkedInBy: null, checkInMethod: null },
    });
    await recordAudit(uow, ctx, {
      action: 'ticket.check_in_undone',
      entityType: 'TicketOrder',
      entityId: order.id,
      after: { activityId },
    });
  });
}
