import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { decryptIban } from '../src/finance/iban-store';
import { decideApplication, getMember, signUp } from '../src/services/member-service';
import { createSignupForm, getPublicSignupForm } from '../src/services/signup-form-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const IBAN = 'NL91ABNA0417164300';

describe.skipIf(!available)('mandate and pay link on sign-up', () => {
  let t: TestTenant;
  let anon: ServiceContext;
  let tierId: string;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@mandate.test`;
  const form = (slug: string, extra: Record<string, unknown>) =>
    createSignupForm(t.boardCtx, {
      slug,
      title: slug,
      tierId,
      customFieldIds: [],
      consents: [],
      requiresApproval: true,
      paymentOnSignup: false,
      mandateOnSignup: false,
      embedAllowedOrigins: [],
      active: true,
      ...extra,
    } as never);
  const base = (n: string, slug: string) => ({
    firstName: n,
    lastName: 'Lid',
    email: email(n),
    acceptTerms: true as const,
    formSlug: slug,
  });
  const mandate = { iban: IBAN, accountHolder: 'N. Lid', accepted: true as const };

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('smand');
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
    await t?.cleanup();
  });

  it('hides the mandate section and ignores it while the creditor ID is missing', async () => {
    const f = await form('nocreditor', { mandateOnSignup: true });
    expect(f.creditorReady).toBe(false);
    expect((await getPublicSignupForm(anon, 'nocreditor')).mandate).toBeNull();
    const r = await signUp(anon, { ...base('nocred', 'nocreditor'), mandate } as never);
    expect(r.mandateRequested).toBe(false);
    const app = await forTenant(t.tenant.id).membershipApplication.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(app.mandateIbanEncrypted).toBeNull();
  });

  it('stores the encrypted mandate, creates an ACTIVE mandate on approval', async () => {
    await updateBillingSettings(t.boardCtx, {
      creditorId: 'NL69ZZZ123456780000',
      creditorName: 'Test Vereniging',
      creditorIban: 'NL91ABNA0417164300',
      creditorBic: 'ABNANL2A',
    } as never);
    await form('withmandate', { mandateOnSignup: true });
    const pub = await getPublicSignupForm(anon, 'withmandate');
    expect(pub.mandate).toMatchObject({
      creditorName: 'Test Vereniging',
      creditorId: 'NL69ZZZ123456780000',
    });
    expect(pub.mandate!.consentText).toContain('NL69ZZZ123456780000');

    await expect(signUp(anon, base('nomandate', 'withmandate') as never)).rejects.toMatchObject({
      code: 'validation_failed',
    });

    const r = await signUp(anon, { ...base('ok', 'withmandate'), mandate } as never);
    expect(r).toMatchObject({ status: 'PENDING_APPROVAL', mandateRequested: true });
    const app = await forTenant(t.tenant.id).membershipApplication.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(decryptIban(app.mandateIbanEncrypted!)).toBe(IBAN);
    expect(app.mandateConsentIp).toBe('203.0.113.9');
    expect(app.mandateConsentText).toContain('Test Vereniging');
    expect(
      await forTenant(t.tenant.id).sepaMandate.count({ where: { memberId: r.memberId } }),
    ).toBe(0);

    const pending = await getMember(t.boardCtx, r.memberId);
    expect(pending.application?.mandate).toMatchObject({
      ibanMasked: 'NL91 •••• •••• 00',
      accountHolder: 'N. Lid',
    });

    await decideApplication(t.boardCtx, r.memberId, { decision: 'APPROVED' });
    const m = await forTenant(t.tenant.id).sepaMandate.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(m).toMatchObject({
      status: 'ACTIVE',
      signedVia: 'APP',
      sequence: 'FRST',
      consentIp: '203.0.113.9',
      creditorId: 'NL69ZZZ123456780000',
    });
    expect(m.reference).toMatch(/^MNDT-\d{6}$/);
    expect(m.signedAt.toISOString().slice(0, 10)).toBe(
      app.mandateSignedAt!.toISOString().slice(0, 10),
    );
    const member = await forTenant(t.tenant.id).member.findUniqueOrThrow({
      where: { id: r.memberId },
    });
    expect(member.ibanHash).toBe(m.ibanHash);
    const after = await forTenant(t.tenant.id).membershipApplication.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(after.mandateIbanEncrypted).toBeNull();
    // A mandate holder pays by direct debit: no pay link.
    expect(await forTenant(t.tenant.id).invoice.count({ where: { memberId: r.memberId } })).toBe(0);
  });

  it('discards the IBAN when the board rejects', async () => {
    const r = await signUp(anon, { ...base('rej', 'withmandate'), mandate } as never);
    await decideApplication(t.boardCtx, r.memberId, { decision: 'REJECTED', reason: 'no' });
    const app = await forTenant(t.tenant.id).membershipApplication.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(app).toMatchObject({
      mandateIbanEncrypted: null,
      mandateIbanHash: null,
      mandateAccountHolder: null,
    });
    expect(
      await forTenant(t.tenant.id).sepaMandate.count({ where: { memberId: r.memberId } }),
    ).toBe(0);
  });

  it('creates the mandate at once when the form needs no approval', async () => {
    await form('instant', { mandateOnSignup: true, requiresApproval: false });
    const r = await signUp(anon, { ...base('inst', 'instant'), mandate } as never);
    expect(r.status).toBe('ACTIVE');
    expect(
      await forTenant(t.tenant.id).sepaMandate.count({
        where: { memberId: r.memberId, status: 'ACTIVE' },
      }),
    ).toBe(1);
    const app = await forTenant(t.tenant.id).membershipApplication.findFirstOrThrow({
      where: { memberId: r.memberId },
    });
    expect(app.mandateIbanEncrypted).toBeNull();
  });

  it('wraps the first charge in an invoice with a pay link when payment is requested', async () => {
    await form('pay', { paymentOnSignup: true });
    const r = await signUp(anon, base('payer', 'pay') as never);
    expect(await forTenant(t.tenant.id).invoice.count({ where: { memberId: r.memberId } })).toBe(0);
    await decideApplication(t.boardCtx, r.memberId, { decision: 'APPROVED' });
    const invoices = await forTenant(t.tenant.id).invoice.findMany({
      where: { memberId: r.memberId },
      include: { charges: true },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]!.totalCents).toBe(2500);
    expect(invoices[0]!.charges).toHaveLength(1);
    const mail = await forTenant(t.tenant.id).emailMessage.findFirstOrThrow({
      where: { memberId: r.memberId, template: 'member.approved' },
    });
    const vars = mail.payload as Record<string, unknown>;
    expect(String(vars.payUrl)).toContain(invoices[0]!.payToken);
  });
});
