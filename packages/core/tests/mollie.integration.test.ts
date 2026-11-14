import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MollieAdapter } from '../src/adapters/mollie';
import { loadEnv, resetEnvCache } from '../src/config/env';
import type { ServiceContext } from '../src/context';
import { registerPorts, type PaymentPort } from '../src/ports';
import { handlePaymentNotification } from '../src/services/billing-service';
import { pollPendingRefunds } from '../src/services/payment-refund';
import { createInvoice, getInvoice } from '../src/services/invoice-service';
import { decideApplication, getMember, signUp } from '../src/services/member-service';
import { getPayLinkInfo, startPayLinkCheckout } from '../src/services/pay-link-service';
import { createSignupForm } from '../src/services/signup-form-service';
import {
  getSignupPaymentInfo,
  listApplicationPayments,
  refundApplicationPayment,
  retrySignupPayment,
} from '../src/services/signup-payment-service';
import { startFakeMollie, type FakeMollie } from './helpers/fake-mollie';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const KEY = 'test_fakekey1234567890';

describe('MOLLIE_API_BASE guard', () => {
  it('refuses a custom Mollie base in production unless explicitly allowed', () => {
    const base = {
      ...process.env,
      NODE_ENV: 'production',
      MOLLIE_API_BASE: 'http://127.0.0.1:1/v2',
    } as NodeJS.ProcessEnv;
    resetEnvCache();
    try {
      expect(() => loadEnv(base)).toThrow(/MOLLIE_API_BASE/);
      resetEnvCache();
      expect(() => loadEnv({ ...base, ALLOW_CUSTOM_MOLLIE_BASE: 'true' })).not.toThrow(
        /MOLLIE_API_BASE/,
      );
    } finally {
      resetEnvCache();
    }
  });
});

describe.skipIf(!available)('Mollie against the fake server', () => {
  let fake: FakeMollie;
  let t: TestTenant;
  let adapter: PaymentPort;
  let anon: ServiceContext;
  let tierId: string;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@mollie.test`;
  const idOf = (checkoutUrl: string) => checkoutUrl.split('/').pop()!;

  beforeAll(async () => {
    fake = await startFakeMollie({ apiKey: KEY, autoWebhook: false });
    adapter = new MollieAdapter(KEY, fake.baseUrl);
    registerTestPorts();
    registerPorts({ payments: adapter });
    t = await createTestTenant('mollie');
    anon = {
      ...t.boardCtx,
      actor: { type: 'ANONYMOUS', label: 'anonymous' },
      ipAddress: '203.0.113.9',
    } as ServiceContext;
    tierId = (
      await systemClient().membershipTier.create({
        data: {
          tenantId: t.tenant.id,
          name: 'Lid',
          priceCents: 2500,
          requiresApproval: false,
          selfServe: false,
        },
        select: { id: true },
      })
    ).id;
  });
  afterAll(async () => {
    await fake?.close();
    await t?.cleanup();
  });

  const form = (slug: string, extra: Record<string, unknown> = {}) =>
    createSignupForm(t.boardCtx, {
      slug,
      title: slug,
      tierId,
      customFieldIds: [],
      consents: [],
      requiresApproval: true,
      paymentOnSignup: true,
      mandateOnSignup: false,
      embedAllowedOrigins: [],
      active: true,
      ...extra,
    } as never);
  const apply = (n: string, slug: string) =>
    signUp(anon, {
      firstName: n,
      lastName: 'Lid',
      email: email(n),
      acceptTerms: true,
      formSlug: slug,
    } as never);

  describe('adapter', () => {
    it('speaks the Mollie v2 wire format and maps statuses', async () => {
      const created = await adapter.createPayment({
        amountCents: 1234,
        currency: 'EUR',
        description: 'Contributie',
        reference: 'ref-1',
        redirectUrl: 'http://x.test/back',
        webhookUrl: 'http://x.test/hook',
      });
      expect(created).toMatchObject({
        status: 'PENDING',
        amountCents: 1234,
        currency: 'EUR',
        method: null,
        paidAt: null,
      });
      expect(created.checkoutUrl).toBe(`${fake.origin}/checkout/${created.providerPaymentId}`);
      const raw = fake.payments.get(created.providerPaymentId)!;
      expect(raw.amount).toEqual({ currency: 'EUR', value: '12.34' });
      expect(raw.metadata).toEqual({ reference: 'ref-1' });

      await fake.finish(created.providerPaymentId, 'paid');
      expect(await adapter.getPayment(created.providerPaymentId)).toMatchObject({
        status: 'PAID',
        method: 'ideal',
        checkoutUrl: null,
      });
      for (const status of ['failed', 'canceled', 'expired'] as const) {
        const p = await adapter.createPayment({
          amountCents: 100,
          currency: 'EUR',
          description: 'x',
          reference: status,
          redirectUrl: 'http://x.test',
          webhookUrl: 'http://x.test/h',
        });
        await fake.finish(p.providerPaymentId, status);
        expect((await adapter.getPayment(p.providerPaymentId)).status).toBe(
          { failed: 'FAILED', canceled: 'CANCELLED', expired: 'EXPIRED' }[status],
        );
      }
    });

    it('refunds, and fails like Mollie on bad input', async () => {
      const p = await adapter.createPayment({
        amountCents: 1000,
        currency: 'EUR',
        description: 'x',
        reference: 'r',
        redirectUrl: 'http://x.test',
        webhookUrl: 'http://x.test/h',
      });
      await expect(
        adapter.createRefund({
          providerPaymentId: p.providerPaymentId,
          amountCents: 1000,
          currency: 'EUR',
        }),
      ).rejects.toThrow(/422/);
      await fake.finish(p.providerPaymentId, 'paid');
      await expect(
        adapter.createRefund({
          providerPaymentId: p.providerPaymentId,
          amountCents: 2000,
          currency: 'EUR',
        }),
      ).rejects.toThrow(/422/);
      const refund = await adapter.createRefund({
        providerPaymentId: p.providerPaymentId,
        amountCents: 400,
        currency: 'EUR',
        description: 'oops',
      });
      expect(refund.providerRefundId).toMatch(/^re_/);
      expect(fake.payments.get(p.providerPaymentId)!.amountRefunded).toEqual({
        currency: 'EUR',
        value: '4.00',
      });
      await expect(adapter.getPayment('tr_unknown')).rejects.toThrow(/404/);
      await expect(
        new MollieAdapter('wrong', fake.baseUrl).getPayment(p.providerPaymentId),
      ).rejects.toThrow(/401/);
    });
  });

  describe('refund sync', () => {
    beforeAll(async () => {
      await form('rfsync');
    });
    const rejectPaid = async (n: string) => {
      const r = await apply(n, 'rfsync');
      const id = idOf(r.checkoutUrl!);
      await fake.finish(id, 'paid');
      await handlePaymentNotification(id);
      await decideApplication(t.boardCtx, r.memberId, { decision: 'REJECTED' });
      const view = async () =>
        (await getMember(t.boardCtx, r.memberId)).application!.payment!;
      const refunds = () =>
        forTenant(t.tenant.id).refund.findMany({ where: { payment: { providerPaymentId: id } } });
      return { r, id, view, refunds };
    };

    it('follows a refund queued -> pending -> refunded through the webhook', async () => {
      const { id, view, refunds } = await rejectPaid('rf-ok');
      expect(fake.payments.get(id)!.refunds[0]!.status).toBe('queued');
      expect((await refunds())[0]!.status).toBe('PENDING');

      await fake.advanceRefunds(id);
      await handlePaymentNotification(id);
      expect((await refunds())[0]!.status).toBe('PENDING');
      expect(await view()).toMatchObject({ refundStatus: 'PENDING', refundNeeded: false });

      await fake.advanceRefunds(id);
      await handlePaymentNotification(id);
      expect((await refunds())[0]).toMatchObject({ status: 'REFUNDED' });
      expect((await refunds())[0]!.refundedAt).not.toBeNull();
      expect(await view()).toMatchObject({
        status: 'REFUNDED',
        refundStatus: 'REFUNDED',
        refundNeeded: false,
      });
      // A duplicate notification changes nothing.
      await handlePaymentNotification(id);
      expect((await refunds())[0]!.status).toBe('REFUNDED');
    });

    it('puts a failed refund back in "refund needed", and a retry can succeed', async () => {
      const { r, id, view, refunds } = await rejectPaid('rf-fail');
      await fake.advanceRefunds(id, 'failed');
      await handlePaymentNotification(id);
      expect((await refunds())[0]!.status).toBe('FAILED');
      expect(await view()).toMatchObject({
        status: 'PAID',
        refundNeeded: true,
        refundStatus: 'FAILED',
      });
      const payment = await forTenant(t.tenant.id).payment.findFirstOrThrow({
        where: { providerPaymentId: id },
      });
      expect(payment).toMatchObject({ status: 'PAID', refundedCents: 0 });
      expect(
        (await listApplicationPayments(t.boardCtx)).find((p) => p.memberId === r.memberId),
      ).toMatchObject({ refundNeeded: true, refundStatus: 'FAILED' });

      await refundApplicationPayment(t.boardCtx, r.memberId, { manual: false });
      await fake.advanceRefunds(id, 'canceled');
      await handlePaymentNotification(id);
      expect(await view()).toMatchObject({ refundNeeded: true, refundStatus: 'CANCELED' });

      await refundApplicationPayment(t.boardCtx, r.memberId, { manual: false });
      await fake.advanceRefunds(id, 'refunded');
      await handlePaymentNotification(id);
      expect(await view()).toMatchObject({
        status: 'REFUNDED',
        refundNeeded: false,
        refundStatus: 'REFUNDED',
      });
      expect((await refunds()).map((x) => x.status).sort()).toEqual([
        'CANCELED',
        'FAILED',
        'REFUNDED',
      ]);
    });

    it('polls refunds in flight when the webhook was missed', async () => {
      const { id, view, refunds } = await rejectPaid('rf-poll');
      await fake.advanceRefunds(id, 'refunded'); // no webhook delivered
      // Too young: left alone.
      await pollPendingRefunds();
      expect((await refunds())[0]!.status).toBe('PENDING');

      await systemClient().refund.updateMany({
        where: { paymentId: (await refunds())[0]!.paymentId },
        data: { createdAt: new Date(Date.now() - 10 * 60_000) },
      });
      expect(await pollPendingRefunds()).toBeGreaterThanOrEqual(1);
      expect((await refunds())[0]!.status).toBe('REFUNDED');
      expect(await view()).toMatchObject({ refundStatus: 'REFUNDED' });
      // Terminal refunds are not polled again.
      const before = await pollPendingRefunds();
      expect((await refunds())[0]!.status).toBe('REFUNDED');
      expect(before).toBeGreaterThanOrEqual(0);

      // Failure found by the poller reopens the refund need.
      const f = await rejectPaid('rf-poll2');
      await fake.advanceRefunds(f.id, 'failed');
      await systemClient().refund.updateMany({
        where: { payment: { providerPaymentId: f.id } },
        data: { createdAt: new Date(Date.now() - 10 * 60_000) },
      });
      await pollPendingRefunds();
      expect(await f.view()).toMatchObject({ refundNeeded: true, refundStatus: 'FAILED' });
    });
  });

  describe('pay link', () => {
    it('reuses a pending payment, retries after a failure, settles once on duplicate webhooks', async () => {
      const memberId = await t.createMember(email('paylink'));
      const invoice = await createInvoice(t.boardCtx, {
        memberId,
        lines: [{ description: 'Borrel', quantity: 1, unitCents: 1800 }],
        sendEmail: false,
      } as never);
      const token = (
        await forTenant(t.tenant.id).invoice.findUniqueOrThrow({ where: { id: invoice.id } })
      ).payToken;
      expect(await getPayLinkInfo(t.tenant, token)).toMatchObject({ lastPaymentStatus: null });

      const first = await startPayLinkCheckout(t.tenant, token);
      const again = await startPayLinkCheckout(t.tenant, token);
      expect(
        first.status === 'checkout' &&
          again.status === 'checkout' &&
          first.paymentId === again.paymentId,
      ).toBe(true);
      expect(await getPayLinkInfo(t.tenant, token)).toMatchObject({ lastPaymentStatus: 'PENDING' });

      const id1 = idOf((first as { checkoutUrl: string }).checkoutUrl);
      await fake.finish(id1, 'canceled');
      await handlePaymentNotification(id1);
      expect(await getPayLinkInfo(t.tenant, token)).toMatchObject({
        lastPaymentStatus: 'FAILED',
        status: 'OPEN',
      });

      const retry = await startPayLinkCheckout(t.tenant, token);
      const id2 = idOf((retry as { checkoutUrl: string }).checkoutUrl);
      expect(id2).not.toBe(id1);
      await fake.finish(id2, 'paid');
      await handlePaymentNotification(id2);
      await handlePaymentNotification(id2);
      const detail = await getInvoice(t.boardCtx, invoice.id);
      expect(detail).toMatchObject({ status: 'PAID', paidCents: 1800 });
      expect(detail.payments.filter((p) => p.status === 'PAID')).toHaveLength(1);
      expect(
        await forTenant(t.tenant.id).providerEvent.count({
          where: { externalId: { startsWith: id2 } },
        }),
      ).toBe(1);
      expect(await startPayLinkCheckout(t.tenant, token)).toEqual({ status: 'paid' });
    });

    it('answers a webhook for an unknown payment without calling Mollie', async () => {
      const before = fake.payments.size;
      await expect(handlePaymentNotification('tr_neverheardofit')).resolves.toBeUndefined();
      expect(fake.payments.size).toBe(before);
    });
  });

  describe('iDEAL on sign-up', () => {
    it('sends the applicant to checkout, books the payment on approval', async () => {
      await form('inline');
      const r = await apply('inl', 'inline');
      expect(r).toMatchObject({ status: 'PENDING_APPROVAL', paymentRequested: true });
      expect(r.checkoutUrl).toMatch(/\/checkout\/tr_/);
      expect(r.payToken).toBeTruthy();
      const id = idOf(r.checkoutUrl!);
      expect(fake.payments.get(id)!.amount.value).toBe('25.00');
      expect(fake.payments.get(id)!.redirectUrl).toContain(
        `/join/submitted?status=PENDING_APPROVAL&payment=true&t=${r.payToken}`,
      );

      expect(await getSignupPaymentInfo(t.tenant, r.payToken!)).toMatchObject({
        status: 'PENDING',
        amountCents: 2500,
        closed: false,
      });
      await fake.finish(id, 'failed');
      await handlePaymentNotification(id);
      expect(await getSignupPaymentInfo(t.tenant, r.payToken!)).toMatchObject({ status: 'FAILED' });

      const retry = await retrySignupPayment(t.tenant, r.payToken!);
      expect(retry.status).toBe('checkout');
      const id2 = idOf((retry as { checkoutUrl: string }).checkoutUrl);
      expect(id2).not.toBe(id);
      // retry within 10 minutes reuses
      expect(await retrySignupPayment(t.tenant, r.payToken!)).toMatchObject({
        checkoutUrl: `${fake.origin}/checkout/${id2}`,
      });

      await fake.finish(id2, 'paid');
      await handlePaymentNotification(id2);
      expect(await getSignupPaymentInfo(t.tenant, r.payToken!)).toMatchObject({ status: 'PAID' });
      expect((await getMember(t.boardCtx, r.memberId)).application!.payment).toMatchObject({
        status: 'PAID',
        amountCents: 2500,
        refundNeeded: false,
      });
      expect(await listApplicationPayments(t.boardCtx)).toEqual(
        expect.arrayContaining([expect.objectContaining({ memberId: r.memberId, status: 'PAID' })]),
      );
      expect(await retrySignupPayment(t.tenant, r.payToken!)).toEqual({ status: 'paid' });

      await decideApplication(t.boardCtx, r.memberId, { decision: 'APPROVED' });
      const invoices = await forTenant(t.tenant.id).invoice.findMany({
        where: { memberId: r.memberId },
      });
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({ status: 'PAID', paidCents: 2500 });
      const detail = await getMember(t.boardCtx, r.memberId);
      expect(detail.memberships[0]!.status).toBe('ACTIVE');
      expect(fake.payments.get(id2)!.refunds).toHaveLength(0);
    });

    it('refunds through Mollie when a paid applicant is rejected', async () => {
      const r = await apply('rej', 'inline');
      const id = idOf(r.checkoutUrl!);
      await fake.finish(id, 'paid');
      await handlePaymentNotification(id);
      await decideApplication(t.boardCtx, r.memberId, { decision: 'REJECTED', reason: 'Vol' });
      expect(fake.payments.get(id)!.refunds).toHaveLength(1);
      expect(fake.payments.get(id)!.refunds[0]!.amount.value).toBe('25.00');
      expect((await getMember(t.boardCtx, r.memberId)).application!.payment).toMatchObject({
        status: 'REFUNDED',
        refundNeeded: false,
      });
      expect(await getSignupPaymentInfo(t.tenant, r.payToken!)).toMatchObject({ closed: true });
      expect(await retrySignupPayment(t.tenant, r.payToken!)).toEqual({ status: 'closed' });
    });

    it('flags "refund needed" when Mollie cannot refund, and the board can retry or mark it', async () => {
      const r = await apply('flag', 'inline');
      const id = idOf(r.checkoutUrl!);
      await fake.finish(id, 'paid');
      await handlePaymentNotification(id);
      fake.failNextRefund();
      await decideApplication(t.boardCtx, r.memberId, { decision: 'REJECTED' });
      expect((await getMember(t.boardCtx, r.memberId)).application!.payment).toMatchObject({
        status: 'PAID',
        refundNeeded: true,
      });
      expect(
        (await listApplicationPayments(t.boardCtx)).find((p) => p.memberId === r.memberId),
      ).toMatchObject({ refundNeeded: true });
      await refundApplicationPayment(t.boardCtx, r.memberId, { manual: false });
      expect((await getMember(t.boardCtx, r.memberId)).application!.payment).toMatchObject({
        refundNeeded: false,
        status: 'REFUNDED',
      });
      expect(
        (await listApplicationPayments(t.boardCtx)).find((p) => p.memberId === r.memberId),
      ).toBeUndefined();

      const r2 = await apply('flag2', 'inline');
      const id2 = idOf(r2.checkoutUrl!);
      await fake.finish(id2, 'paid');
      await handlePaymentNotification(id2);
      fake.failNextRefund();
      await decideApplication(t.boardCtx, r2.memberId, { decision: 'REJECTED' });
      await refundApplicationPayment(t.boardCtx, r2.memberId, { manual: true });
      expect(fake.payments.get(id2)!.refunds).toHaveLength(0);
      expect((await getMember(t.boardCtx, r2.memberId)).application!.payment).toMatchObject({
        refundNeeded: false,
      });
    });

    it('refunds money that arrives after the rejection', async () => {
      const r = await apply('late', 'inline');
      const id = idOf(r.checkoutUrl!);
      await decideApplication(t.boardCtx, r.memberId, { decision: 'REJECTED' });
      await fake.finish(id, 'paid');
      await handlePaymentNotification(id);
      expect(fake.payments.get(id)!.refunds).toHaveLength(1);
    });

    it('without an approval step the payment settles the first invoice straight away', async () => {
      await form('noapproval', { requiresApproval: false });
      const r = await apply('noappr', 'noapproval');
      expect(r.status).toBe('ACTIVE');
      const id = idOf(r.checkoutUrl!);
      await fake.finish(id, 'paid');
      await handlePaymentNotification(id);
      const invoices = await forTenant(t.tenant.id).invoice.findMany({
        where: { memberId: r.memberId },
      });
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({ status: 'PAID', paidCents: 2500 });
    });

    it("falls back to today's behaviour: no checkout for free tiers, mandates or forms without the flag", async () => {
      await form('nopay', { paymentOnSignup: false });
      expect((await apply('nopay', 'nopay')).checkoutUrl).toBeNull();
      const free = await systemClient().membershipTier.create({
        data: {
          tenantId: t.tenant.id,
          name: 'Gratis',
          priceCents: 0,
          requiresApproval: false,
          selfServe: false,
        },
        select: { id: true },
      });
      await form('freeform', { tierId: free.id });
      const r = await apply('free', 'freeform');
      expect(r).toMatchObject({ checkoutUrl: null, payToken: null });
    });

    it('does not break the sign-up when Mollie is down', async () => {
      const dead = await startFakeMollie({ apiKey: KEY });
      const url = dead.baseUrl;
      await dead.close();
      registerPorts({ payments: new MollieAdapter(KEY, url) });
      try {
        const r = await apply('down', 'inline');
        expect(r).toMatchObject({ status: 'PENDING_APPROVAL', checkoutUrl: null });
        expect(r.payToken).toBeTruthy();
        expect(await getSignupPaymentInfo(t.tenant, r.payToken!)).toMatchObject({
          status: 'FAILED',
        });
      } finally {
        registerPorts({ payments: adapter });
      }
    });
  });
});
