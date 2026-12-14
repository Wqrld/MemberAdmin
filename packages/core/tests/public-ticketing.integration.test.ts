import { createHash } from 'node:crypto';
import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MollieAdapter } from '../src/adapters/mollie';
import { ANONYMOUS_ACTOR, type ServiceContext } from '../src/context';
import { AppError, ForbiddenError, NotFoundError } from '../src/errors';
import { registerPorts } from '../src/ports';
import { cancelActivity } from '../src/services/activity-service';
import { handlePaymentNotification } from '../src/services/billing-service';
import { scanCheckIn, undoTicketOrderCheckIn } from '../src/services/checkin-service';
import { signTicketOrderToken, verifyTicketOrderToken } from '../src/services/checkin-token';
import { buildJournalRows } from '../src/services/journal-export';
import { createSignup } from '../src/services/signup-service';
import { expireTicketHolds } from '../src/services/ticket-jobs';
import {
  createTicketCheckout,
  createTicketType,
  deleteTicketType,
  exportTicketSalesCsv,
  getTicketOffer,
  getTicketOrderPublic,
  getTicketSales,
  issueTicketChallenge,
  placeOrder,
  purgeTicketBuyerData,
  refundTicketOrder,
  retryTicketOrderPayment,
  updateTicketType,
} from '../src/services/ticket-service';
import { startFakeMollie, type FakeMollie } from './helpers/fake-mollie';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const KEY = 'test_fakekey_tickets_123456';

describe.skipIf(!available)('public ticketing', () => {
  let fake: FakeMollie;
  let t: TestTenant;
  let other: TestTenant;
  let anon: ServiceContext;
  const db = () => systemClient();
  const stamp = Date.now().toString(36);
  const mollieIdOf = (url: string) => url.split('/').pop()!;

  async function makeActivity(title: string, extra: Record<string, unknown> = {}) {
    const start = new Date(Date.now() + 7 * 86_400_000);
    return (
      await db().activity.create({
        data: {
          tenantId: t.tenant.id,
          title,
          slug: `${title.toLowerCase().replace(/\W+/g, '-')}-${Math.random().toString(36).slice(2, 7)}`,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          startsAt: start,
          endsAt: new Date(start.getTime() + 3 * 3_600_000),
          timezone: 'Europe/Amsterdam',
          ...extra,
        },
        select: { id: true },
      })
    ).id;
  }

  const type = (activityId: string, input: Record<string, unknown>) =>
    createTicketType(t.boardCtx, activityId, {
      membersOnly: false,
      maxPerOrder: 10,
      ...input,
    } as never);

  const buy = (
    activityId: string,
    ticketTypeId: string,
    quantity = 1,
    ctx: ServiceContext = anon,
    name = 'Sanne de Vries',
  ) =>
    placeOrder(ctx, activityId, {
      ticketTypeId,
      quantity,
      buyerName: name,
      buyerEmail: `buyer-${Math.random().toString(36).slice(2, 8)}@tickets.test`,
      locale: 'nl',
    });

  async function orderRow(orderToken: string) {
    const claims = verifyTicketOrderToken(orderToken)!;
    return db().ticketOrder.findUniqueOrThrow({ where: { id: claims.orderId } });
  }

  async function pay(checkoutUrl: string, status: 'paid' | 'failed' | 'canceled' = 'paid') {
    const id = mollieIdOf(checkoutUrl);
    await fake.finish(id, status);
    await handlePaymentNotification(id);
    return id;
  }

  const counters = async (activityId: string) =>
    db().activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { registeredCount: true },
    });

  beforeAll(async () => {
    fake = await startFakeMollie({ apiKey: KEY, autoWebhook: false });
    registerTestPorts();
    registerPorts({ payments: new MollieAdapter(KEY, fake.baseUrl) });
    t = await createTestTenant(`tickets-${stamp}`);
    other = await createTestTenant(`tickets-other-${stamp}`);
    anon = {
      tenant: t.tenant,
      actor: ANONYMOUS_ACTOR,
      requestId: 'test',
      ipAddress: '203.0.113.7',
    };
  });

  afterAll(async () => {
    await fake?.close();
    // Payments point at ticket orders; purgeTenant removes payments first.
    await t?.cleanup();
    await other?.cleanup();
  });

  it('sells within the quota under concurrency and shares the capacity with member signups', async () => {
    const activityId = await makeActivity('Concert', { capacity: 6, waitlistEnabled: false });
    const nonMember = await type(activityId, { name: 'Non-member', priceCents: 1250, quota: 3 });
    const student = await type(activityId, { name: 'Student', priceCents: 750 });

    // Eight buyers at once for a type with three tickets.
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => buy(activityId, nonMember.id)),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    expect(ok).toHaveLength(3);
    for (const r of results) {
      if (r.status === 'rejected') expect((r.reason as AppError).code).toBe('ticket.sold_out');
    }
    expect((await counters(activityId)).registeredCount).toBe(3);

    // Three seats left: signups and student tickets race for them.
    const members = await Promise.all(
      ['m1', 'm2', 'm3'].map((n) => t.createMember(`${n}-${stamp}@tickets.test`)),
    );
    const mixed = await Promise.allSettled([
      ...members.map((m) => createSignup(t.memberCtx(m), activityId, { guestCount: 0 })),
      buy(activityId, student.id),
      buy(activityId, student.id),
      buy(activityId, student.id),
    ]);
    expect(mixed.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect((await counters(activityId)).registeredCount).toBe(6);

    const offer = await getTicketOffer(anon, activityId);
    expect(offer.types.map((x) => x.state)).toEqual(['SOLD_OUT', 'SOLD_OUT']);
    expect(offer.open).toBe(false);

    const sales = await getTicketSales(t.boardCtx, activityId);
    expect(sales.types.find((x) => x.id === nonMember.id)).toMatchObject({
      heldCount: 3,
      soldCount: 0,
    });
    // A quota below what is already taken is refused.
    await expect(updateTicketType(t.boardCtx, nonMember.id, { quota: 2 })).rejects.toMatchObject({
      code: 'ticket.quota_below_taken',
    });
  });

  it('pays through Mollie, mails the ticket and shows the QR on the ticket page', async () => {
    const activityId = await makeActivity('Theatre', { capacity: 100 });
    const nonMember = await type(activityId, { name: 'Non-member', priceCents: 1500 });
    const result = await buy(activityId, nonMember.id, 2);
    expect(result.status).toBe('PENDING');
    expect(result.checkoutUrl).toContain('/checkout/');

    const before = await getTicketOrderPublic(t.tenant, result.orderToken);
    expect(before).toMatchObject({
      status: 'PENDING',
      payment: 'OPEN',
      canRetry: true,
      qrPayload: null,
    });
    expect(before.firstName).toBe('Sanne');

    // The return page can retry while the hold lasts; the pending payment is reused.
    const retry = await retryTicketOrderPayment(t.tenant, result.orderToken);
    expect(retry).toEqual({ status: 'checkout', checkoutUrl: result.checkoutUrl });

    const mollieId = await pay(result.checkoutUrl!);
    const after = await getTicketOrderPublic(t.tenant, result.orderToken);
    expect(after.status).toBe('PAID');
    expect(after.qrPayload).toContain(`/tickets/${result.orderToken}`);

    const order = await orderRow(result.orderToken);
    const mail = await db().emailMessage.findFirst({
      where: { tenantId: t.tenant.id, template: 'ticket.confirmed', toEmail: order.buyerEmail! },
    });
    expect(mail?.payload).toMatchObject({ quantity: '2', ticket_order_id: order.id, locale: 'nl' });

    // A duplicate webhook changes nothing.
    await handlePaymentNotification(mollieId);
    expect(await db().payment.count({ where: { ticketOrderId: order.id, status: 'PAID' } })).toBe(
      1,
    );
    expect(
      await db().emailMessage.count({
        where: { template: 'ticket.confirmed', toEmail: order.buyerEmail! },
      }),
    ).toBe(1);
    // No buyer data went to Mollie.
    expect(fake.payments.get(mollieId)!.description).not.toContain('Sanne');
  });

  it('expires a hold that was not paid and gives the seats back', async () => {
    const activityId = await makeActivity('Lecture', { capacity: 2 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 500 });
    const first = await buy(activityId, ticket.id, 2);
    await expect(buy(activityId, ticket.id)).rejects.toMatchObject({ code: 'ticket.sold_out' });

    const order = await orderRow(first.orderToken);
    await db().ticketOrder.update({
      where: { id: order.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    // The page already says expired before the sweeper ran? Not while the payment is open.
    expect((await getTicketOrderPublic(t.tenant, first.orderToken)).canRetry).toBe(false);

    expect(await expireTicketHolds()).toBeGreaterThanOrEqual(1);
    expect((await orderRow(first.orderToken)).status).toBe('EXPIRED');
    expect((await counters(activityId)).registeredCount).toBe(0);
    expect(await retryTicketOrderPayment(t.tenant, first.orderToken)).toEqual({ status: 'closed' });
  });

  it('checkout expires stale holds itself, without the worker', async () => {
    const activityId = await makeActivity('Lazy', { capacity: 1 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 500 });
    const first = await buy(activityId, ticket.id);
    await db().ticketOrder.update({
      where: { id: (await orderRow(first.orderToken)).id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    const second = await buy(activityId, ticket.id);
    expect(second.status).toBe('PENDING');
    expect((await orderRow(first.orderToken)).status).toBe('EXPIRED');
    expect((await counters(activityId)).registeredCount).toBe(1);
  });

  it('accepts a payment that arrives after the hold expired while a seat is free', async () => {
    const activityId = await makeActivity('Late but fine', { capacity: 3 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 900 });
    const order = await buy(activityId, ticket.id, 2);
    const row = await orderRow(order.orderToken);
    await db().ticketOrder.update({
      where: { id: row.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    // The sweeper sees an open payment at Mollie and expires the hold.
    await expireTicketHolds();
    expect((await orderRow(order.orderToken)).status).toBe('EXPIRED');

    await pay(order.checkoutUrl!);
    expect((await orderRow(order.orderToken)).status).toBe('PAID');
    expect((await counters(activityId)).registeredCount).toBe(2);
  });

  it('refunds a payment that arrives after the hold expired and the seat is gone', async () => {
    const activityId = await makeActivity('Late and full', { capacity: 2 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 900 });
    const late = await buy(activityId, ticket.id, 2);
    const lateRow = await orderRow(late.orderToken);
    await db().ticketOrder.update({
      where: { id: lateRow.id },
      data: { holdExpiresAt: new Date(Date.now() - 1000) },
    });
    await expireTicketHolds();
    // Someone else takes the seats in the meantime.
    const winner = await buy(activityId, ticket.id, 2);
    await pay(winner.checkoutUrl!);

    const mollieId = await pay(late.checkoutUrl!);
    const after = await orderRow(late.orderToken);
    expect(after.status).toBe('CANCELLED');
    expect(after.cancelReason).toBe('LATE_PAYMENT_NO_SEAT');
    expect(fake.payments.get(mollieId)!.refunds).toHaveLength(1);
    const payment = await db().payment.findFirstOrThrow({ where: { providerPaymentId: mollieId } });
    expect(payment.refundedCents).toBe(1800);
    expect((await counters(activityId)).registeredCount).toBe(2);
    expect(
      await db().emailMessage.count({
        where: { template: 'ticket.cancelled', toEmail: after.buyerEmail! },
      }),
    ).toBe(1);
  });

  it('refunds paid buyers when the activity is cancelled, and money that arrives afterwards', async () => {
    const activityId = await makeActivity('Cancelled gala', { capacity: 50 });
    const ticket = await type(activityId, { name: 'Gala', priceCents: 2500 });
    const paid = await buy(activityId, ticket.id, 2);
    const paidMollie = await pay(paid.checkoutUrl!);
    const pending = await buy(activityId, ticket.id, 1);

    await cancelActivity(t.boardCtx, activityId, {
      reason: 'Venue flooded',
      notifyParticipants: true,
    });

    const paidRow = await orderRow(paid.orderToken);
    expect(paidRow).toMatchObject({ status: 'CANCELLED', cancelReason: 'ACTIVITY_CANCELLED' });
    expect(fake.payments.get(paidMollie)!.refunds).toHaveLength(1);
    expect(
      (await db().payment.findFirstOrThrow({ where: { providerPaymentId: paidMollie } })).status,
    ).toBe('REFUNDED');
    const mail = await db().emailMessage.findFirstOrThrow({
      where: { template: 'ticket.cancelled', toEmail: paidRow.buyerEmail! },
    });
    expect(mail.payload).toMatchObject({ reason: 'Venue flooded' });
    expect((await orderRow(pending.orderToken)).status).toBe('CANCELLED');
    expect((await counters(activityId)).registeredCount).toBe(0);

    // The pending buyer still finishes paying at Mollie: the money goes straight back.
    const lateMollie = await pay(pending.checkoutUrl!);
    expect(fake.payments.get(lateMollie)!.refunds).toHaveLength(1);

    const page = await getTicketOrderPublic(t.tenant, paid.orderToken);
    expect(page.status).toBe('CANCELLED');
    expect(page.refund?.amountCents).toBe(5000);

    // Journal: sale, payment, cancellation and refund of the paid order.
    const rows = await buildJournalRows(t.boardCtx, {
      from: new Date(Date.now() - 86_400_000),
      to: new Date(Date.now() + 86_400_000),
    } as never);
    const ref = rows.find((r) => r.type === 'TICKET_SALE' && r.cents === 5000)!.reference;
    const mine = rows
      .filter((r) => r.reference === ref || r.invoiceNumber === ref)
      .map((r) => [r.type, r.cents]);
    expect(mine).toEqual(
      expect.arrayContaining([
        ['TICKET_SALE', 5000],
        ['PAYMENT', 5000],
        ['TICKET_CANCELLED', -5000],
      ]),
    );
  });

  it('lets the board refund one order; members without payments:manage cannot', async () => {
    const activityId = await makeActivity('Refundable', { capacity: 10, waitlistEnabled: true });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 1000 });
    const order = await buy(activityId, ticket.id, 3);
    await pay(order.checkoutUrl!);
    const row = await orderRow(order.orderToken);
    const someone = await t.createMember(`nobody-${stamp}@tickets.test`);

    await expect(
      refundTicketOrder(t.memberCtx(someone), row.id, { manual: false }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await refundTicketOrder(t.boardCtx, row.id, { manual: false, reason: 'Asked nicely' });
    const after = await orderRow(order.orderToken);
    expect(after).toMatchObject({ status: 'CANCELLED', cancelReason: 'REFUNDED_BY_BOARD' });
    expect((await counters(activityId)).registeredCount).toBe(0);
    await expect(refundTicketOrder(t.boardCtx, row.id, { manual: false })).rejects.toMatchObject({
      code: 'payment.not_refundable',
    });

    const sales = await getTicketSales(t.boardCtx, activityId);
    expect(sales.totals).toMatchObject({ grossCents: 3000, refundedCents: 3000, netCents: 0 });
    const csv = await exportTicketSalesCsv(t.boardCtx, activityId);
    expect(csv.body).toContain('CANCELLED');
  });

  it('sells member-priced tickets only to signed-in members, within the per-member limit', async () => {
    const activityId = await makeActivity('Members price', { capacity: 100 });
    const member = await type(activityId, {
      name: 'Member',
      priceCents: 500,
      membersOnly: true,
      maxPerOrder: 2,
    });
    await expect(buy(activityId, member.id)).rejects.toMatchObject({ code: 'ticket.members_only' });
    const memberId = await t.createMember(`price-${stamp}@tickets.test`);
    const ctx = t.memberCtx(memberId);
    const offer = await getTicketOffer(ctx, activityId);
    expect(offer.types[0]!.state).toBe('ON_SALE');
    expect(offer.buyer?.email).toBe(`price-${stamp}@tickets.test`);
    expect((await getTicketOffer(anon, activityId)).types[0]!.state).toBe('MEMBERS_ONLY');

    await buy(activityId, member.id, 2, ctx);
    await expect(buy(activityId, member.id, 1, ctx)).rejects.toMatchObject({
      code: 'ticket.member_limit',
    });
    expect(
      (await db().ticketOrder.findFirstOrThrow({ where: { ticketTypeId: member.id } })).memberId,
    ).toBe(memberId);
  });

  it('confirms free tickets at once, and archives types that have orders', async () => {
    const activityId = await makeActivity('Open lecture', { capacity: 100 });
    const free = await type(activityId, { name: 'Free', priceCents: 0 });
    const result = await buy(activityId, free.id, 2);
    expect(result).toMatchObject({ status: 'PAID', checkoutUrl: null });
    expect(await deleteTicketType(t.boardCtx, free.id)).toEqual({ archived: true });
    const unused = await type(activityId, { name: 'Unused', priceCents: 100 });
    expect(await deleteTicketType(t.boardCtx, unused.id)).toEqual({ archived: false });
  });

  it('protects the checkout like the sign-up form', async () => {
    const activityId = await makeActivity('Protected', { capacity: 10 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 0 });
    const input = {
      ticketTypeId: ticket.id,
      quantity: 1,
      buyerName: 'Bot Bot',
      buyerEmail: `pow-${stamp}@tickets.test`,
    };
    // Honeypot: a plausible answer, nothing stored.
    const fakeResult = await createTicketCheckout(anon, activityId, {
      ...input,
      proof: { token: 'x', number: 1, website: 'spam.example' },
    });
    await expect(getTicketOrderPublic(t.tenant, fakeResult.orderToken)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(createTicketCheckout(anon, activityId, input)).rejects.toMatchObject({
      code: 'signup.protection_missing',
    });

    const challenge = await issueTicketChallenge(anon, activityId);
    let n = 0;
    while (
      createHash('sha256').update(`${challenge.salt}${n}`).digest('hex') !== challenge.challenge
    )
      n += 1;
    const later = new Date(Date.now() + 5000);
    // Too fast is refused; after the minimum fill time it goes through, once.
    await expect(
      createTicketCheckout(anon, activityId, {
        ...input,
        proof: { token: challenge.token, number: n },
      }),
    ).rejects.toMatchObject({ code: 'signup.too_fast' });
    const ok = await createTicketCheckout(
      anon,
      activityId,
      { ...input, proof: { token: challenge.token, number: n } },
      later,
    );
    expect(ok.status).toBe('PAID');
    await expect(
      createTicketCheckout(
        anon,
        activityId,
        { ...input, proof: { token: challenge.token, number: n } },
        later,
      ),
    ).rejects.toMatchObject({ code: 'signup.token_replayed' });
  });

  it('checks a ticket in with the scanner and reports holder, type and count', async () => {
    const activityId = await makeActivity('Door', { capacity: 50 });
    const otherActivityId = await makeActivity('Other door', { capacity: 50 });
    const ticket = await type(activityId, { name: 'Non-member', priceCents: 1000 });
    const order = await buy(activityId, ticket.id, 3, anon, 'Pieter Post');
    await pay(order.checkoutUrl!);
    const row = await orderRow(order.orderToken);

    const url = `https://club.example/tickets/${order.orderToken}`;
    const result = await scanCheckIn(t.boardCtx, activityId, { code: url });
    expect(result).toMatchObject({
      outcome: 'CHECKED_IN',
      tone: 'success',
      member: null,
      ticket: {
        orderId: row.id,
        holderFirstName: 'Pieter',
        ticketTypeName: 'Non-member',
        quantity: 3,
      },
      expectedCount: 3,
      arrivedCount: 3,
      payment: { status: 'PAID' },
    });
    expect(result.totals.tickets).toMatchObject({
      orders: 1,
      checkedInOrders: 1,
      arrivedPeople: 3,
    });
    expect(result.totals.arrivedPeople).toBe(3);

    // Two phones at once: still one check-in.
    const again = await Promise.all([
      scanCheckIn(t.boardCtx, activityId, { code: order.orderToken }),
      scanCheckIn(t.boardCtx, activityId, { code: order.orderToken }),
    ]);
    expect(again.map((r) => r.outcome)).toEqual(['ALREADY_CHECKED_IN', 'ALREADY_CHECKED_IN']);

    const wrong = await scanCheckIn(t.boardCtx, otherActivityId, { code: order.orderToken });
    expect(wrong.outcome).toBe('WRONG_ACTIVITY');

    await undoTicketOrderCheckIn(t.boardCtx, activityId, row.id);
    expect(
      (await scanCheckIn(t.boardCtx, activityId, { code: order.orderToken, arrivedCount: 2 }))
        .arrivedCount,
    ).toBe(2);

    const unpaid = await buy(activityId, ticket.id, 1);
    expect((await scanCheckIn(t.boardCtx, activityId, { code: unpaid.orderToken })).outcome).toBe(
      'TICKET_NOT_PAID',
    );
    const refunded = await buy(activityId, ticket.id, 1);
    await pay(refunded.checkoutUrl!);
    await refundTicketOrder(t.boardCtx, (await orderRow(refunded.orderToken)).id, { manual: true });
    const cancelled = await scanCheckIn(t.boardCtx, activityId, { code: refunded.orderToken });
    expect(cancelled).toMatchObject({ outcome: 'TICKET_CANCELLED', tone: 'error' });

    // A forged token (signed for another tenant) is just an invalid code.
    const forged = signTicketOrderToken({ tenantId: other.tenant.id, activityId, orderId: row.id });
    expect((await scanCheckIn(t.boardCtx, activityId, { code: forged })).outcome).toBe(
      'INVALID_CODE',
    );
  });

  it('keeps orders and types of one association invisible to another (RLS)', async () => {
    const activityId = await makeActivity('Isolated', { capacity: 10 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 0 });
    const order = await buy(activityId, ticket.id);

    expect(await forTenant(other.tenant.id).ticketOrder.count()).toBe(0);
    expect(await forTenant(other.tenant.id).ticketType.count()).toBe(0);
    expect(await forTenant(t.tenant.id).ticketOrder.count()).toBeGreaterThan(0);
    await expect(getTicketOrderPublic(other.tenant, order.orderToken)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getTicketSales(other.boardCtx, activityId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      placeOrder({ ...anon, tenant: other.tenant }, activityId, {
        ticketTypeId: ticket.id,
        quantity: 1,
        buyerName: 'Cross Tenant',
        buyerEmail: 'x@tickets.test',
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    // A composite foreign key refuses a cross-tenant order even for a privileged writer.
    await expect(
      db().ticketOrder.create({
        data: {
          tenantId: other.tenant.id,
          activityId,
          ticketTypeId: ticket.id,
          quantity: 1,
          unitPriceCents: 0,
          totalCents: 0,
          holdExpiresAt: new Date(),
        },
      }),
    ).rejects.toThrow();
  });

  it('purges buyer data after the retention period and redacts the emails', async () => {
    const activityId = await makeActivity('Long ago', { capacity: 10 });
    const ticket = await type(activityId, { name: 'Entry', priceCents: 0 });
    const order = await buy(activityId, ticket.id, 1, anon, 'Old Buyer');
    const row = await orderRow(order.orderToken);
    const upcomingId = await makeActivity('Next week', { capacity: 10 });
    const upcomingType = await type(upcomingId, { name: 'Entry', priceCents: 0 });
    const recent = await buy(upcomingId, upcomingType.id, 1);
    await db().activity.update({
      where: { id: activityId },
      data: {
        startsAt: new Date(Date.now() - 41 * 86_400_000),
        endsAt: new Date(Date.now() - 40 * 86_400_000),
      },
    });

    expect(await purgeTicketBuyerData()).toBeGreaterThanOrEqual(1);
    const purged = await orderRow(order.orderToken);
    expect(purged).toMatchObject({ buyerName: null, buyerEmail: null });
    expect(purged.purgedAt).toBeInstanceOf(Date);
    expect(purged.totalCents).toBe(row.totalCents);
    const mail = await db().emailMessage.findFirstOrThrow({
      where: {
        tenantId: t.tenant.id,
        template: 'ticket.confirmed',
        payload: { path: ['ticket_order_id'], equals: row.id },
      },
    });
    expect(mail.toEmail).toBe('redacted@invalid');
    expect(mail.payload).toEqual({ ticket_order_id: row.id });
    // Upcoming orders keep their data.
    expect((await orderRow(recent.orderToken)).buyerName).toBe('Sanne de Vries');
    const sales = await getTicketSales(t.boardCtx, activityId);
    expect(sales.orders[0]).toMatchObject({ purged: true, buyerName: null });
  });
});
