import { readFileSync } from 'node:fs';
import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { XMLParser } from 'fast-xml-parser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { registerPorts } from '../src/ports';
import {
  uploadBankStatement,
  ignoreBankLine,
  listUnmatchedLines,
  matchBankLineManually,
} from '../src/services/bank-service';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { handlePaymentNotification, reversePayment } from '../src/services/billing-service';
import { runBulkAction } from '../src/services/bulk-service';
import {
  createCollection,
  getCollection,
  markCollectionProcessed,
  previewCollection,
  renderCollectionXml,
  reverseCollectionItem,
  submitCollection,
} from '../src/services/collection-service';
import { getFinanceOverview, listDebtors } from '../src/services/debtors-service';
import { runBillingRun, previewBillingRun } from '../src/services/dues-service';
import { createDuesRule } from '../src/services/dues-service';
import {
  createInvoice,
  creditInvoice,
  getInvoice,
  getInvoicePdf,
  listInvoices,
  markInvoicePaid,
  voidInvoice,
} from '../src/services/invoice-service';
import { buildJournalRows } from '../src/services/journal-export';
import { createMandate, signOwnMandate } from '../src/services/mandate-service';
import {
  restoreReleasedAllocations,
  type ReleasedAllocation,
} from '../src/services/payment-ledger';
import { performRefund } from '../src/services/payment-refund';
import { getPayLinkInfo, startPayLinkCheckout } from '../src/services/pay-link-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const YEAR = new Date().getUTCFullYear();
let refCounter = 0;
/** Fixture with placeholders filled and a unique servicer-reference prefix (keys are dedupe-relevant). */
const fixture = (name: string, vars: Record<string, string>) => {
  let xml = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
    .split('REF-')
    .join(`U${++refCounter}-REF-`);
  for (const [key, value] of Object.entries(vars)) xml = xml.split(`{{${key}}}`).join(value);
  return Buffer.from(xml);
};
/** Minimal CAMT.053 with one direct-debit credit. */
const ddCreditCamt = (e2e: string, amount: string, ref: string) => `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>S-${ref}</Id>
<Acct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">${amount}</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-09</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef>
<NtryDtls><TxDtls><Refs><EndToEndId>${e2e}</EndToEndId></Refs></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
const nextBusinessDay = (daysAhead: number) => {
  const date = new Date(Date.now() + daysAhead * 86_400_000);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date;
};
const asMember = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('dues, invoices, SEPA, bank reconciliation', () => {
  let t: TestTenant;
  let tierId: string;
  const stamp = Date.now();
  const mk = (n: string) => t.createMember(`${n}-${stamp}@fin.test`);
  const invoiceFor = async (
    memberId: string,
    cents = 12_500,
    extra: Record<string, unknown> = {},
  ) =>
    createInvoice(t.boardCtx, {
      memberId,
      lines: [{ description: 'Contributie', quantity: 1, unitCents: cents }],
      sendEmail: false,
      ...extra,
    } as never);

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('fin');
    await updateBillingSettings(t.boardCtx, {
      creditorId: 'NL69ZZZ123456780000',
      creditorName: 'Test Vereniging',
      creditorIban: 'NL91ABNA0417164300',
      creditorBic: 'ABNANL2A',
      preNotificationDays: 7,
    } as never);
    const tier = await systemClient().membershipTier.create({
      data: { tenantId: t.tenant.id, name: 'Lid', priceCents: 12_000, currency: 'EUR' },
      select: { id: true },
    });
    tierId = tier.id;
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('numbers invoices gaplessly under concurrency', async () => {
    const memberId = await mk('num');
    const created = await Promise.all(Array.from({ length: 12 }, () => invoiceFor(memberId, 100)));
    const sequences = created.map((i) => Number(i.number.split('-')[1])).sort((a, b) => a - b);
    expect(sequences).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(created[0]!.number).toMatch(new RegExp(`^${YEAR}-\\d{4}$`));
    // a rolled-back creation must not burn a number
    await expect(
      createInvoice(t.boardCtx, {
        memberId: '00000000-0000-7000-8000-000000000000',
        lines: [{ description: 'x', quantity: 1, unitCents: 1 }],
        sendEmail: false,
      } as never),
    ).rejects.toThrow();
    const next = await invoiceFor(memberId, 100);
    expect(next.number).toBe(`${YEAR}-0013`);
  });

  it('renders a PDF for an invoice', async () => {
    const memberId = await mk('pdf');
    const invoice = await invoiceFor(memberId, 4_200);
    const pdf = await getInvoicePdf(t.memberCtx(memberId), invoice.id);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.filename).toBe(`invoice-${invoice.number}.pdf`);
    await expect(getInvoicePdf(t.memberCtx(await mk('other')), invoice.id)).rejects.toThrow(
      /permission|access/i,
    );
  });

  describe('billing run', () => {
    const members: string[] = [];
    let youth: string;
    beforeAll(async () => {
      for (const n of ['run-a', 'run-b']) members.push(await mk(n));
      youth = await mk('run-youth');
      members.push(youth);
      const nobody = await mk('run-none'); // active member without membership
      void nobody;
      await systemClient().member.update({
        where: { id: youth },
        data: { dateOfBirth: new Date(Date.UTC(YEAR - 16, 0, 1)) },
      });
      for (const id of members) {
        await systemClient().membership.create({
          data: {
            tenantId: t.tenant.id,
            memberId: id,
            tierId,
            status: 'ACTIVE',
            startsAt: new Date(Date.UTC(YEAR - 1, 0, 1)),
          },
        });
      }
      await createDuesRule(t.boardCtx, {
        tierId,
        amountCents: 12_000,
        period: 'YEARLY',
        ageDiscounts: [{ maxAge: 17, amountCents: 6_000 }],
        proRata: false,
      });
    });

    const startRun = async (periodKey: string) => {
      const run = await systemClient().billingRun.create({
        data: {
          tenantId: t.tenant.id,
          periodKey,
          params: { periodKey, sendEmails: false },
          currency: 'EUR',
        },
        select: { id: true },
      });
      await runBillingRun(t.tenant.id, run.id);
      return forTenant(t.tenant.id).billingRun.findUniqueOrThrow({ where: { id: run.id } });
    };
    const period = `${YEAR + 1}`;

    it('previews who is billed what and who is skipped', async () => {
      const plan = await previewBillingRun(t.boardCtx, { periodKey: period, sendEmails: true });
      expect(plan.invoiceCount).toBe(3);
      expect(plan.totalCents).toBe(12_000 * 2 + 6_000);
      expect(plan.items.find((i) => i.memberId === youth)).toMatchObject({
        amountCents: 6_000,
        discount: 'age',
      });
      expect(plan.skippedByReason['no_active_membership']).toBeGreaterThanOrEqual(1);
      // a monthly key does not match the yearly rule
      expect(
        (await previewBillingRun(t.boardCtx, { periodKey: `${YEAR + 1}-03`, sendEmails: true }))
          .rulesIgnored,
      ).toBe(1);
    });

    it('is idempotent per (member, tier, period)', async () => {
      const first = await startRun(period);
      expect(first).toMatchObject({ status: 'COMPLETED', invoicedCount: 3, totalCents: 30_000 });
      const second = await startRun(period);
      expect(second).toMatchObject({ status: 'COMPLETED', invoicedCount: 0, totalCents: 0 });
      expect(
        (second.skipped as Array<{ reason: string }>).filter((s) => s.reason === 'already_billed'),
      ).toHaveLength(3);
      const invoices = await forTenant(t.tenant.id).invoice.findMany({
        where: { periodKey: period },
      });
      expect(invoices).toHaveLength(3);
      expect(new Set(invoices.map((i) => i.number)).size).toBe(3);
      // the invoice carries a charge, so /billing/charges/me stays meaningful
      const charges = await forTenant(t.tenant.id).charge.findMany({
        where: { invoiceId: { in: invoices.map((i) => i.id) } },
      });
      expect(charges).toHaveLength(3);
    });

    it('lets a voided period be billed again on purpose', async () => {
      const [invoice] = await forTenant(t.tenant.id).invoice.findMany({
        where: { periodKey: period },
        take: 1,
      });
      await voidInvoice(t.boardCtx, invoice!.id, 'wrong amount');
      const rerun = await startRun(period);
      expect(rerun.invoicedCount).toBe(1);
    });

    it('bills members on a PENDING membership once, but not when their opening charge already covers the period', async () => {
      const pending = await mk('run-pending');
      const charged = await mk('run-charged');
      const db = systemClient();
      for (const id of [pending, charged]) {
        await db.membership.create({
          data: {
            tenantId: t.tenant.id,
            memberId: id,
            tierId,
            status: 'PENDING',
            startsAt: new Date(Date.UTC(YEAR, 0, 1)),
          },
        });
      }
      const chargedMembership = await db.membership.findFirstOrThrow({
        where: { memberId: charged },
        select: { id: true },
      });
      await db.charge.create({
        data: {
          tenantId: t.tenant.id,
          memberId: charged,
          membershipId: chargedMembership.id,
          source: 'MEMBERSHIP',
          description: 'Lid',
          amountCents: 12_000,
        },
      });
      const plan = await previewBillingRun(t.boardCtx, { periodKey: `${YEAR}`, sendEmails: false });
      expect(plan.items.some((i) => i.memberId === pending)).toBe(true);
      expect(plan.items.some((i) => i.memberId === charged)).toBe(false);
      expect(plan.skipped.find((s) => s.memberId === charged)).toMatchObject({
        reason: 'already_billed',
      });
      // run it twice: the pending member gets exactly one invoice
      await startRun(`${YEAR}`);
      await startRun(`${YEAR}`);
      const invoices = await forTenant(t.tenant.id).invoice.findMany({
        where: { memberId: pending, periodKey: `${YEAR}` },
      });
      expect(invoices).toHaveLength(1);
      expect(await forTenant(t.tenant.id).invoice.count({ where: { memberId: charged } })).toBe(0);
    });
  });

  describe('ledger: manual payment, credit, void', () => {
    it('marks paid, partially paid, and refuses void/credit semantics out of order', async () => {
      const memberId = await mk('ledger');
      const invoice = await invoiceFor(memberId, 10_000);
      const partial = await markInvoicePaid(t.boardCtx, invoice.id, {
        amountCents: 4_000,
        method: 'BANK_TRANSFER',
      });
      expect(partial).toMatchObject({
        status: 'PARTIALLY_PAID',
        paidCents: 4_000,
        openCents: 6_000,
      });
      await expect(voidInvoice(t.boardCtx, invoice.id)).rejects.toThrow(/credit/i);
      const paid = await markInvoicePaid(t.boardCtx, invoice.id, { method: 'CASH' });
      expect(paid).toMatchObject({ status: 'PAID', openCents: 0 });
      const charge = await forTenant(t.tenant.id).charge.findFirstOrThrow({
        where: { invoiceId: invoice.id },
      });
      expect(charge).toMatchObject({ status: 'PAID', paidCents: 10_000 });
      await creditInvoice(t.boardCtx, invoice.id, { reason: 'cancelled membership' });
      expect((await getInvoice(t.boardCtx, invoice.id)).status).toBe('CREDITED');
    });

    it('reverses a payment (storno) and reopens the invoice', async () => {
      const memberId = await mk('storno');
      const invoice = await invoiceFor(memberId, 5_000);
      await markInvoicePaid(t.boardCtx, invoice.id, { method: 'BANK_TRANSFER' });
      const detail = await getInvoice(t.boardCtx, invoice.id);
      await reversePayment(t.boardCtx, detail.payments[0]!.paymentId, 'bounced');
      const after = await getInvoice(t.boardCtx, invoice.id);
      expect(after).toMatchObject({ status: 'OPEN', paidCents: 0, openCents: 5_000 });
      expect(after.payments[0]!.status).toBe('CHARGED_BACK');
      await expect(reversePayment(t.boardCtx, detail.payments[0]!.paymentId)).rejects.toThrow(
        /paid/i,
      );
    });
  });

  describe('mandates and direct debit collection', () => {
    let m1: string, m2: string, m3: string;
    let batchId: string;
    const invoices: Record<string, { id: string; number: string }> = {};

    beforeAll(async () => {
      [m1, m2, m3] = [await mk('dd1'), await mk('dd2'), await mk('dd3')] as [
        string,
        string,
        string,
      ];
      await signOwnMandate(t.memberCtx(m1), {
        iban: 'NL91ABNA0417164300',
        accountHolder: 'A. Een',
        consent: true,
      } as never);
      await signOwnMandate(t.memberCtx(m2), {
        iban: 'NL02ABNA0123456789',
        accountHolder: 'B. Twee',
        consent: true,
      } as never);
      await createMandate(t.boardCtx, {
        memberId: m3,
        iban: 'NL39RABO0300065264',
        accountHolder: 'C. Drie',
        signedAt: new Date('2024-05-01'),
        signedVia: 'PAPER',
        alreadyCollected: true,
      } as never);
      invoices.m1 = await invoiceFor(m1, 12_500);
      invoices.m2 = await invoiceFor(m2, 7_550);
      invoices.m3 = await invoiceFor(m3, 10_000);
    });

    it('refuses a mandate without consent semantics and keeps one active per member', async () => {
      const again = await signOwnMandate(t.memberCtx(m1), {
        iban: 'NL02ABNA0123456789',
        accountHolder: 'A. Een',
        consent: true,
      } as never);
      expect(again.mandate).toMatchObject({ sequence: 'FRST', status: 'ACTIVE' });
      const mandates = await forTenant(t.tenant.id).sepaMandate.findMany({
        where: { memberId: m1 },
        orderBy: { createdAt: 'asc' },
      });
      expect(mandates.map((m) => m.status)).toEqual(['REVOKED', 'ACTIVE']);
      expect(new Set(mandates.map((m) => m.reference)).size).toBe(2);
    });

    it('revokes the mandate when the member is erased, so they are never collected from', async () => {
      const gone = await mk('erased');
      await createMandate(t.boardCtx, {
        memberId: gone,
        iban: 'NL86INGB0002445588',
        accountHolder: 'E. Rased',
        signedAt: new Date('2024-05-01'),
        signedVia: 'PAPER',
        alreadyCollected: true,
      } as never);
      const inv = await invoiceFor(gone, 5_000);
      const { anonymiseMember } = await import('../src/services/member-service');
      await anonymiseMember(t.boardCtx, gone);
      const mandates = await forTenant(t.tenant.id).sepaMandate.findMany({
        where: { memberId: gone },
      });
      expect(mandates.map((m) => m.status)).toEqual(['REVOKED']);
      const date = nextBusinessDay(10);
      const preview = await previewCollection(t.boardCtx, {
        requestedCollectionDate: date,
        dueBy: new Date(Date.now() + 40 * 86_400_000),
        invoiceIds: [inv.id],
      });
      expect(preview.itemCount).toBe(0);
      expect(preview.skipped.map((s) => s.reason)).toEqual(['no_active_mandate']);
    });

    it('builds a batch with FRST/RCUR split and a pain.008 file that adds up', async () => {
      const date = nextBusinessDay(10);
      const preview = await previewCollection(t.boardCtx, {
        requestedCollectionDate: date,
        dueBy: new Date(Date.now() + 40 * 86_400_000),
      });
      expect(preview.blockers).toEqual([]);
      const batch = await createCollection(t.boardCtx, {
        requestedCollectionDate: date,
        dueBy: new Date(Date.now() + 40 * 86_400_000),
        invoiceIds: Object.values(invoices).map((i) => i.id),
      });
      batchId = batch.id;
      expect(batch).toMatchObject({
        itemCount: 3,
        totalCents: 12_500 + 7_550 + 10_000,
        frstCount: 2,
        rcurCount: 1,
      });

      const { xml, filename } = await renderCollectionXml(t.tenant.id, batchId);
      expect(filename).toBe(`${batch.messageId}.xml`);
      const doc = new XMLParser({
        removeNSPrefix: true,
        parseTagValue: false,
        isArray: (n) => n === 'PmtInf',
      }).parse(xml).Document.CstmrDrctDbtInitn;
      expect(doc.GrpHdr.NbOfTxs).toBe('3');
      expect(doc.GrpHdr.CtrlSum).toBe('300.50');
      const sequences = (doc.PmtInf as Array<{ PmtTpInf: { SeqTp: string } }>).map(
        (p) => p.PmtTpInf.SeqTp,
      );
      expect(sequences).toEqual(['FRST', 'RCUR']);
      // deterministic re-download
      expect((await renderCollectionXml(t.tenant.id, batchId)).xml).toBe(xml);
      // the same invoices cannot go into a second batch
      await expect(
        createCollection(t.boardCtx, {
          requestedCollectionDate: date,
          dueBy: new Date(Date.now() + 40 * 86_400_000),
          invoiceIds: Object.values(invoices).map((i) => i.id),
        }),
      ).rejects.toThrow(/No open invoices/);
    });

    it('rejects weekend and too-soon collection dates', async () => {
      const saturday = new Date();
      saturday.setUTCDate(saturday.getUTCDate() + ((6 - saturday.getUTCDay() + 7) % 7 || 7) + 7);
      await expect(
        createCollection(t.boardCtx, { requestedCollectionDate: saturday }),
      ).rejects.toThrow(/business day/);
      await expect(
        createCollection(t.boardCtx, { requestedCollectionDate: new Date() }),
      ).rejects.toThrow();
    });

    it('moves mandates FRST -> RCUR once the batch is processed', async () => {
      await submitCollection(t.boardCtx, batchId);
      const processed = await markCollectionProcessed(t.boardCtx, batchId);
      expect(processed.status).toBe('PROCESSED');
      const sequences = await forTenant(t.tenant.id).sepaMandate.findMany({
        where: { status: 'ACTIVE', memberId: { in: [m1, m2, m3] } },
        select: { sequence: true },
      });
      expect(sequences.every((m) => m.sequence === 'RCUR')).toBe(true);
      const next = await invoiceFor(m1, 2_000);
      const preview = await previewCollection(t.boardCtx, {
        requestedCollectionDate: nextBusinessDay(10),
        dueBy: new Date(Date.now() + 40 * 86_400_000),
        invoiceIds: [next.id],
      });
      expect(preview.items.map((i) => i.sequence)).toEqual(['RCUR']);
    });

    it('collects via bank statement by end-to-end id', async () => {
      const result = await uploadBankStatement(t.boardCtx, {
        filename: 'dd.xml',
        body: fixture('camt053-sample.xml', {
          ACCOUNT_IBAN: 'NL91ABNA0417164300',
          E2E_DD1: invoices.m1!.number,
          E2E_DD2: invoices.m2!.number,
          NUM_TRANSFER: 'none',
          KNOWN_IBAN: 'NL00INGB0000000000',
          BATCH_TOTAL: '1.00',
          PMTINF_ID: 'unknown',
          BATCH_COUNT: '1',
        }),
      });
      expect(result.matched).toBe(2);
      // fixture amounts are 125.00 and 75.00; m2's invoice is 75.50, so it stays partially paid
      expect((await getInvoice(t.boardCtx, invoices.m1!.id)).status).toBe('PAID');
      expect((await getInvoice(t.boardCtx, invoices.m2!.id)).status).toBe('PARTIALLY_PAID');
      const items = (await getCollection(t.boardCtx, batchId)).items;
      expect(items.filter((i) => i.status === 'COLLECTED')).toHaveLength(2);
    });
  });

  describe('CAMT.053 matching tiers and re-upload', () => {
    let byE2e: { id: string; number: string };
    let byNumber: { id: string; number: string };
    let byIban: { id: string; number: string };
    let manual: { id: string; number: string };
    let uploadBody: Buffer;
    let accountIban: string;

    beforeAll(async () => {
      const [a, b, c, d] = [await mk('b1'), await mk('b2'), await mk('b3'), await mk('b4')] as [
        string,
        string,
        string,
        string,
      ];
      byE2e = await invoiceFor(a, 12_500);
      byNumber = await invoiceFor(b, 12_500);
      byIban = await invoiceFor(c, 12_500);
      manual = await invoiceFor(d, 12_500);
      // known IBAN on the member record (blind index), no mandate
      await systemClient().member.update({
        where: { id: c },
        data: await import('../src/services/member-service').then((m) =>
          m.ibanColumns('NL86INGB0002445588'),
        ),
      });
      accountIban = 'NL91ABNA0417164300';
      uploadBody = fixture('camt053-sample.xml', {
        ACCOUNT_IBAN: accountIban,
        E2E_DD1: byE2e.number,
        E2E_DD2: 'UNKNOWN-REF',
        NUM_TRANSFER: byNumber.number,
        KNOWN_IBAN: 'NL86INGB0002445588',
        BATCH_TOTAL: '9.99',
        PMTINF_ID: 'NOPE-FRST',
        BATCH_COUNT: '1',
      });
    });

    it('matches by end-to-end id, then invoice number, then IBAN + amount; queues the rest', async () => {
      const result = await uploadBankStatement(t.boardCtx, {
        filename: 'april.xml',
        body: uploadBody,
      });
      expect(result).toMatchObject({ lines: 7, newLines: 7, matched: 3, ignored: 1 });
      expect(result.unmatched).toBe(3); // 75.00 unknown ref, 40.00 donation, 9.99 batch
      const matched = await forTenant(t.tenant.id).bankLine.findMany({
        where: { status: 'MATCHED' },
        select: { matchMethod: true, matchedInvoiceId: true },
      });
      const methodFor = (id: string) => matched.find((l) => l.matchedInvoiceId === id)?.matchMethod;
      expect(methodFor(byE2e.id)).toBe('END_TO_END');
      expect(methodFor(byNumber.id)).toBe('INVOICE_NUMBER');
      expect(methodFor(byIban.id)).toBe('IBAN_AMOUNT');
      for (const invoice of [byE2e, byNumber, byIban]) {
        expect((await getInvoice(t.boardCtx, invoice.id)).status).toBe('PAID');
      }
    });

    it('is idempotent: re-uploading the file, or a re-export of the same entries, adds nothing', async () => {
      const same = await uploadBankStatement(t.boardCtx, {
        filename: 'april.xml',
        body: uploadBody,
      });
      expect(same).toMatchObject({ duplicateFile: true, newLines: 0 });
      // different bytes (an XML comment), same entries
      const reexport = await uploadBankStatement(t.boardCtx, {
        filename: 'april-2.xml',
        body: Buffer.concat([uploadBody, Buffer.from('<!-- export 2 -->')]),
      });
      expect(reexport).toMatchObject({
        duplicateFile: false,
        newLines: 0,
        duplicateLines: 7,
        matched: 0,
      });
      // still exactly one payment per matched invoice
      for (const invoice of [byE2e, byNumber, byIban]) {
        expect((await getInvoice(t.boardCtx, invoice.id)).payments).toHaveLength(1);
      }
    });

    it('lets the treasurer match or ignore what is left', async () => {
      const queue = await listUnmatchedLines(t.boardCtx, { limit: 20 });
      const donation = queue.items.find((l) => l.remittance === 'Donatie')!;
      const matched = await matchBankLineManually(t.boardCtx, donation.id, manual.id);
      expect(matched).toMatchObject({ status: 'MATCHED', matchMethod: 'MANUAL' });
      expect(await getInvoice(t.boardCtx, manual.id)).toMatchObject({
        status: 'PARTIALLY_PAID',
        paidCents: 4_000,
      });
      await expect(matchBankLineManually(t.boardCtx, donation.id, manual.id)).rejects.toThrow(
        /already/,
      );
      const other = queue.items.find((l) => l.id !== donation.id)!;
      await ignoreBankLine(t.boardCtx, other.id, 'not ours');
      expect(
        (await listUnmatchedLines(t.boardCtx, { limit: 20 })).items.find((l) => l.id === other.id),
      ).toBeUndefined();
    });

    it('needs payments:manage', async () => {
      const reader = asMember(t.boardCtx, [PERMISSIONS.PAYMENTS_READ]);
      await expect(
        uploadBankStatement(reader, { filename: 'x.xml', body: uploadBody }),
      ).rejects.toThrow(/permission/);
      await expect(listUnmatchedLines(reader, { limit: 5 })).resolves.toBeTruthy();
    });
  });

  describe('R-transactions from CAMT', () => {
    it('reverses a collected direct debit and reopens the invoice', async () => {
      const memberId = await mk('rtn');
      await signOwnMandate(t.memberCtx(memberId), {
        iban: 'NL02ABNA0123456789',
        accountHolder: 'R. Tn',
        consent: true,
      } as never);
      const invoice = await invoiceFor(memberId, 9_000);
      const batch = await createCollection(t.boardCtx, {
        requestedCollectionDate: nextBusinessDay(14),
        dueBy: new Date(Date.now() + 60 * 86_400_000),
        invoiceIds: [invoice.id],
      });
      await submitCollection(t.boardCtx, batch.id);
      const collected = await uploadBankStatement(t.boardCtx, {
        filename: 'c.xml',
        body: Buffer.from(ddCreditCamt(invoice.number, '90.00', `COLLECT-${stamp}`)),
      });
      expect(collected).toMatchObject({ matched: 1 });
      expect((await getInvoice(t.boardCtx, invoice.id)).status).toBe('PAID');
      const returned = await uploadBankStatement(t.boardCtx, {
        filename: 'r.xml',
        body: fixture('camt053-return.xml', {
          ACCOUNT_IBAN: 'NL91ABNA0417164300',
          E2E: invoice.number,
          AMOUNT: '90.00',
        }),
      });
      expect(returned).toMatchObject({ returns: 1, matched: 1 });
      const after = await getInvoice(t.boardCtx, invoice.id);
      expect(after).toMatchObject({ status: 'OPEN', paidCents: 0 });
      expect(after.collections[0]!.status).toBe('REVERSED');
      expect(after.payments[0]!.status).toBe('CHARGED_BACK');
      // the only collection was returned: the mandate must go back to FRST and the member must see the failure
      const mandate = await forTenant(t.tenant.id).sepaMandate.findFirstOrThrow({
        where: { memberId, status: 'ACTIVE' },
      });
      expect(mandate.sequence).toBe('FRST');
      const view = (
        await listInvoices(t.memberCtx(memberId), { memberId, limit: 50 } as never)
      ).items.find((i) => i.id === invoice.id)!;
      expect(view).toMatchObject({ collectionFailed: true, collectionMethod: 'PAYMENT_LINK' });
      // manual storno on an already reversed item is a no-op, not an error
      const detail = await getCollection(t.boardCtx, batch.id);
      await expect(
        reverseCollectionItem(t.boardCtx, detail.items[0]!.id, { reason: 'again' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('credit notes, refunds and journal history', () => {
    const DAY = 86_400_000;
    const around = () => ({ from: new Date(Date.now() - DAY), to: new Date(Date.now() + DAY) });
    const paymentOf = async (invoiceId: string) =>
      (await getInvoice(t.boardCtx, invoiceId)).payments[0]!.paymentId;

    it('credits part of an invoice with its own number, then the rest, keeping money to refund visible', async () => {
      const member = await mk('credit-partial');
      const invoice = await invoiceFor(member, 12_500);
      const first = await creditInvoice(t.boardCtx, invoice.id, {
        amountCents: 2_500,
        reason: 'student discount',
      });
      expect(first.number).toMatch(new RegExp(`^C${YEAR}-\\d{4}$`));
      let view = await getInvoice(t.boardCtx, invoice.id);
      expect(view).toMatchObject({
        status: 'OPEN',
        totalCents: 12_500,
        creditedCents: 2_500,
        openCents: 10_000,
      });
      expect(view.creditNotes).toEqual([
        expect.objectContaining({ number: first.number, amountCents: 2_500 }),
      ]);

      // Paying the reduced amount settles the invoice.
      await markInvoicePaid(t.boardCtx, invoice.id, { method: 'BANK_TRANSFER' } as never);
      view = await getInvoice(t.boardCtx, invoice.id);
      expect(view).toMatchObject({
        status: 'PAID',
        paidCents: 10_000,
        openCents: 0,
        overpaidCents: 0,
      });

      await expect(
        creditInvoice(t.boardCtx, invoice.id, { amountCents: 10_001 }),
      ).rejects.toMatchObject({
        code: 'validation_failed',
      });
      const rest = await creditInvoice(t.boardCtx, invoice.id, { reason: 'membership cancelled' });
      expect(rest.amountCents).toBe(10_000);
      expect(Number(rest.number.split('-')[1])).toBe(Number(first.number.split('-')[1]) + 1);
      view = await getInvoice(t.boardCtx, invoice.id);
      // Fully credited; the 100 euro received is not refunded yet, so it shows as overpaid.
      expect(view).toMatchObject({
        status: 'CREDITED',
        creditedCents: 12_500,
        paidCents: 10_000,
        overpaidCents: 10_000,
      });
      const charge = await forTenant(t.tenant.id).charge.findFirstOrThrow({
        where: { invoiceId: invoice.id },
      });
      expect(charge).toMatchObject({ status: 'VOID', amountCents: 0 });

      // The refund takes the overpaid money off the invoice.
      await performRefund(t.boardCtx, await paymentOf(invoice.id), {
        manual: true,
        reason: 'credited',
      });
      view = await getInvoice(t.boardCtx, invoice.id);
      expect(view).toMatchObject({ status: 'CREDITED', paidCents: 0, overpaidCents: 0 });

      const rows = (await buildJournalRows(t.boardCtx, around())).filter(
        (r) => r.invoiceNumber === invoice.number,
      );
      expect(rows.filter((r) => r.type === 'CREDIT_NOTE')).toEqual([
        expect.objectContaining({
          reference: first.number,
          cents: -2_500,
          description: 'student discount',
          category: 'OTHER',
        }),
        expect.objectContaining({ reference: rest.number, cents: -10_000 }),
      ]);
      expect(rows.filter((r) => r.type === 'REFUND')).toEqual([
        expect.objectContaining({ cents: -10_000 }),
      ]);
    });

    it('reopens an invoice when money goes back without a credit note, and restores it when the refund fails', async () => {
      const member = await mk('refund-reopen');
      const invoice = await invoiceFor(member, 5_000);
      await markInvoicePaid(t.boardCtx, invoice.id, { method: 'BANK_TRANSFER' } as never);
      const paymentId = await paymentOf(invoice.id);
      await performRefund(t.boardCtx, paymentId, { manual: true, amountCents: 2_000 });
      expect(await getInvoice(t.boardCtx, invoice.id)).toMatchObject({
        status: 'PARTIALLY_PAID',
        paidCents: 3_000,
        openCents: 2_000,
      });

      const refund = await forTenant(t.tenant.id).refund.findFirstOrThrow({ where: { paymentId } });
      expect(refund.releasedAllocations).toEqual([expect.objectContaining({ cents: 2_000 })]);
      await withTenantTransaction(t.tenant.id, (uow) =>
        restoreReleasedAllocations(
          uow,
          paymentId,
          refund.releasedAllocations as unknown as ReleasedAllocation[],
        ),
      );
      expect(await getInvoice(t.boardCtx, invoice.id)).toMatchObject({
        status: 'PAID',
        paidCents: 5_000,
      });
    });

    it('books a chargeback as its own row and keeps the original payment', async () => {
      const member = await mk('chargeback-journal');
      const invoice = await invoiceFor(member, 4_200);
      await markInvoicePaid(t.boardCtx, invoice.id, { method: 'BANK_TRANSFER' } as never);
      const before = (await buildJournalRows(t.boardCtx, around())).filter(
        (r) => r.invoiceNumber === invoice.number,
      );
      await reversePayment(t.boardCtx, await paymentOf(invoice.id), 'MD06');
      const after = (await buildJournalRows(t.boardCtx, around())).filter(
        (r) => r.invoiceNumber === invoice.number,
      );
      // Every earlier row is still there; the reversal is added.
      for (const row of before)
        expect(after).toContainEqual(expect.objectContaining({ type: row.type, cents: row.cents }));
      expect(after.filter((r) => r.type === 'PAYMENT')).toEqual([
        expect.objectContaining({ cents: 4_200 }),
      ]);
      expect(after.filter((r) => r.type === 'PAYMENT_REVERSED')).toEqual([
        expect.objectContaining({ cents: -4_200, description: 'MD06', status: 'CHARGED_BACK' }),
      ]);
    });

    it('prints the ledger code of the income category', async () => {
      await updateBillingSettings(t.boardCtx, {
        ledgerCodes: { OTHER: '8900', DUES: '8000' },
      } as never);
      await updateBillingSettings(t.boardCtx, { ledgerCodes: { DUES: '' } } as never);
      const member = await mk('ledger-code');
      const invoice = await invoiceFor(member, 1_000);
      const rows = await buildJournalRows(t.boardCtx, around());
      expect(
        rows.find((r) => r.type === 'INVOICE' && r.reference === invoice.number),
      ).toMatchObject({
        category: 'OTHER',
        ledgerCode: '8900',
      });
      const settings = await forTenant(t.tenant.id).billingSettings.findFirstOrThrow({});
      expect(settings.ledgerCodes).toMatchObject({ OTHER: '8900', DUES: null });
    });

    it('lists bank lines the app has no other row for, unless ignored as already booked', async () => {
      const ref = `BANKROW${stamp}`;
      const upload = (e2e: string, n: number) =>
        uploadBankStatement(t.boardCtx, {
          filename: `${e2e}.xml`,
          body: Buffer.from(ddCreditCamt(e2e, '12.34', `${ref}-${n}`)),
        });
      await upload(`${ref}-UNMATCHED`, 1);
      await upload(`${ref}-SPONSOR`, 2);
      await upload(`${ref}-MOLLIE`, 3);
      const lines = await forTenant(t.tenant.id).bankLine.findMany({
        where: { endToEndId: { startsWith: ref } },
      });
      const byE2e = new Map(lines.map((l) => [l.endToEndId, l.id]));
      await ignoreBankLine(t.boardCtx, byE2e.get(`${ref}-SPONSOR`)!, 'sponsor Acme', true);
      await ignoreBankLine(t.boardCtx, byE2e.get(`${ref}-MOLLIE`)!, 'Mollie settlement');

      const rows = (
        await buildJournalRows(t.boardCtx, {
          from: new Date('2026-11-08'),
          to: new Date('2026-11-10'),
        })
      ).filter((r) => r.type === 'BANK' && r.reference.startsWith(ref));
      expect(rows).toHaveLength(2);
      expect(rows).toContainEqual(
        expect.objectContaining({
          reference: `${ref}-UNMATCHED`,
          cents: 1_234,
          status: 'UNMATCHED',
        }),
      );
      expect(rows).toContainEqual(
        expect.objectContaining({
          reference: `${ref}-SPONSOR`,
          cents: 1_234,
          status: 'IGNORED',
          description: 'sponsor Acme',
        }),
      );
      await ignoreBankLine(t.boardCtx, byE2e.get(`${ref}-UNMATCHED`)!, 'test cleanup');
    });

    it('links every payment of a bank line that pays several invoices to that line', async () => {
      const member = await mk('multi-invoice-line');
      const a = await invoiceFor(member, 1_000);
      const b = await invoiceFor(member, 2_000);
      const ref = `MULTI${stamp}`;
      const camt = `<?xml version="1.0"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>S-${ref}</Id>
<Acct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">30.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-09</Dt></BookgDt><AcctSvcrRef>${ref}</AcctSvcrRef>
<NtryDtls><TxDtls><RmtInf><Ustrd>${a.number} ${b.number}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>`;
      expect(
        await uploadBankStatement(t.boardCtx, { filename: `${ref}.xml`, body: Buffer.from(camt) }),
      ).toMatchObject({ matched: 1 });
      const line = await forTenant(t.tenant.id).bankLine.findFirstOrThrow({
        where: { matchedInvoiceId: { in: [a.id, b.id] } },
      });
      const payments = await forTenant(t.tenant.id).payment.findMany({
        where: { bankLineId: line.id },
      });
      expect(payments.map((p) => p.amountCents).sort()).toEqual([1_000, 2_000]);
    });
  });

  describe('debtors and overview', () => {
    it('buckets open amounts by days overdue and sums them', async () => {
      const memberId = await mk('debtor');
      const mkAged = async (days: number, cents: number) => {
        const invoice = await invoiceFor(memberId, cents);
        await systemClient().invoice.update({
          where: { id: invoice.id },
          data: { dueAt: new Date(Date.now() - days * 86_400_000) },
        });
      };
      await mkAged(-10, 1_000); // not due
      await mkAged(10, 2_000);
      await mkAged(45, 3_000);
      await mkAged(75, 4_000);
      await mkAged(120, 5_000);
      const list = await listDebtors(t.boardCtx, {
        limit: 100,
        sort: 'openCents',
        direction: 'desc',
        q: undefined,
      } as never);
      const row = list.items.find((r) => r.member.id === memberId)!;
      expect(row.buckets).toEqual({
        not_due: 1_000,
        d0_30: 2_000,
        d31_60: 3_000,
        d61_90: 4_000,
        d90_plus: 5_000,
      });
      expect(row).toMatchObject({ openCents: 15_000, overdueCents: 14_000, invoiceCount: 5 });
      expect(row.maxDaysOverdue).toBe(120);
      const filtered = await listDebtors(t.boardCtx, {
        limit: 100,
        bucket: 'd90_plus',
        sort: 'oldest',
        direction: 'desc',
      } as never);
      expect(filtered.items.every((r) => r.buckets.d90_plus > 0)).toBe(true);
      expect(filtered.items.some((r) => r.member.id === memberId)).toBe(true);
      const overview = await getFinanceOverview(t.boardCtx, {});
      expect(overview.overdueCents).toBeGreaterThanOrEqual(14_000);
      expect(overview.directDebitReady).toBe(true);
      await expect(listDebtors(asMember(t.boardCtx, []), { limit: 5 } as never)).rejects.toThrow(
        /permission/,
      );
    });
  });

  describe('Mollie pay link (fake provider)', () => {
    it('creates, reuses and settles a payment through the webhook flow', async () => {
      const created: string[] = [];
      let status: 'PENDING' | 'PAID' = 'PENDING';
      registerPorts({
        payments: {
          async createPayment(request) {
            created.push(request.reference);
            return {
              providerPaymentId: `tr_fake_${created.length}_${stamp}`,
              status: 'PENDING',
              checkoutUrl: 'https://pay.example.test/checkout/abc',
              method: null,
              amountCents: request.amountCents,
              currency: request.currency,
              paidAt: null,
              failureReason: null,
              mandateId: null,
              customerId: null,
            };
          },
          async getPayment(id) {
            return {
              providerPaymentId: id,
              status,
              checkoutUrl: null,
              method: 'ideal',
              amountCents: 8_000,
              currency: 'EUR',
              paidAt: status === 'PAID' ? new Date() : null,
              failureReason: null,
              mandateId: null,
              customerId: null,
            };
          },
          async createCustomer() {
            return { customerId: 'cst_1' };
          },
          async createRefund() {
            return { providerRefundId: 're_1' };
          },
          async listRefunds() {
            return [];
          },
        },
      });
      const memberId = await mk('paylink');
      const invoice = await invoiceFor(memberId, 8_000);
      const token = (
        await forTenant(t.tenant.id).invoice.findUniqueOrThrow({ where: { id: invoice.id } })
      ).payToken;

      expect(await getPayLinkInfo(t.tenant, token)).toMatchObject({
        invoiceNumber: invoice.number,
        openCents: 8_000,
        status: 'OPEN',
      });
      await expect(getPayLinkInfo(t.tenant, 'x'.repeat(32))).rejects.toThrow(/not found/);

      const first = await startPayLinkCheckout(t.tenant, token);
      expect(first).toMatchObject({
        status: 'checkout',
        checkoutUrl: 'https://pay.example.test/checkout/abc',
      });
      const second = await startPayLinkCheckout(t.tenant, token);
      expect(created).toHaveLength(1); // reused, not recreated
      expect(second.status).toBe('checkout');

      status = 'PAID';
      await handlePaymentNotification(`tr_fake_1_${stamp}`);
      expect(await getInvoice(t.boardCtx, invoice.id)).toMatchObject({
        status: 'PAID',
        paidCents: 8_000,
      });
      expect(await startPayLinkCheckout(t.tenant, token)).toEqual({ status: 'paid' });
    });
  });

  describe('bulk invoice action', () => {
    it('creates one invoice per selected member, with a dry run that changes nothing', async () => {
      const [a, b] = [await mk('bulk1'), await mk('bulk2')];
      const action = {
        kind: 'invoice',
        description: 'Event deposit',
        amountCents: 2_500,
        sendEmail: false,
      } as never;
      const dry = await runBulkAction(t.boardCtx, { ids: [a, b], action, dryRun: true } as never);
      expect(dry).toMatchObject({ matched: 2, affected: 2 });
      expect(
        await forTenant(t.tenant.id).invoice.count({ where: { memberId: { in: [a, b] } } }),
      ).toBe(0);
      const real = await runBulkAction(t.boardCtx, { ids: [a, b], action, dryRun: false } as never);
      expect(real.affected).toBe(2);
      const made = await forTenant(t.tenant.id).invoice.findMany({
        where: { memberId: { in: [a, b] } },
      });
      expect(made.map((i) => i.totalCents)).toEqual([2_500, 2_500]);
      await expect(
        runBulkAction(t.boardCtx, {
          ids: [a],
          action: { kind: 'invoice' },
          dryRun: false,
        } as never),
      ).rejects.toThrow(/amountCents/);
    });
  });
});
