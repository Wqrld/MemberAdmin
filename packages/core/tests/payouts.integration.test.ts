import { readFileSync } from 'node:fs';
import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { encryptIban, hashIban } from '../src/finance/iban-store';
import { uploadBankStatement } from '../src/services/bank-service';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { getExpenseClaim } from '../src/services/expense-service';
import {
  buildJournalRows,
  exportJournalCsv,
  JOURNAL_COLUMNS,
} from '../src/services/journal-export';
import {
  cancelPayout,
  createPayout,
  downloadPayout,
  getPayout,
  listPayouts,
  markPayoutProcessed,
  previewPayout,
  submitPayout,
} from '../src/services/payout-service';
import { assertValidPain001, hasXmllint } from './helpers/pain001';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const YEAR = new Date().getUTCFullYear();
const DAY = 86_400_000;
const ACCOUNT_IBAN = 'NL91ABNA0417164300';
const today = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const isoToday = () => new Date().toISOString().slice(0, 10);

let refCounter = 0;
/** Fixture with placeholders filled and a unique servicer-reference prefix (keys are dedupe-relevant). */
const fixture = (name: string, vars: Record<string, string>) => {
  let xml = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
    .split('REF-')
    .join(`PO${Date.now()}-${++refCounter}-REF-`);
  for (const [key, value] of Object.entries({ DATE: isoToday(), ACCOUNT_IBAN, ...vars })) {
    xml = xml.split(`{{${key}}}`).join(value);
  }
  return Buffer.from(xml);
};
const euros = (cents: number) => (cents / 100).toFixed(2);
const asMember = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('expense-claim payouts (pain.001), bank matching and journal', () => {
  let t: TestTenant;
  let other: TestTenant;
  let food: string;
  let travel: string;
  let sequence = 0;
  const stamp = Date.now();

  /** An APPROVED claim written straight to the database (independent of expense-service). */
  const makeClaim = async (
    tenant: TestTenant,
    lineCents: number[],
    over: { status?: 'APPROVED' | 'SUBMITTED'; iban?: string; categoryId?: string } = {},
  ) => {
    const memberId = await tenant.createMember(`claimant-${stamp}-${++sequence}@payout.test`);
    const iban = over.iban ?? 'NL02ABNA0123456789';
    const n = sequence;
    const db = systemClient();
    const receipts: Array<{ id: string }> = [];
    for (let i = 0; i < lineCents.length; i += 1) {
      receipts.push(
        await db.fileObject.create({
          data: {
            tenantId: tenant.tenant.id,
            purpose: 'RECEIPT',
            storageKey: `${tenant.tenant.id}/receipts/${stamp}-${n}-${i}.pdf`,
            filename: `bon-${i}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: 1234,
            uploadedById: memberId,
          },
          select: { id: true },
        }),
      );
    }
    const encrypted = encryptIban(iban);
    return db.expenseClaim.create({
      data: {
        tenantId: tenant.tenant.id,
        number: `D${YEAR}-${String(n).padStart(4, '0')}`,
        year: YEAR,
        sequence: n,
        memberId,
        status: over.status ?? 'APPROVED',
        description: `Kamp boodschappen ${n}`,
        totalCents: lineCents.reduce((a, b) => a + b, 0),
        currency: 'EUR',
        payoutIbanEncrypted: encrypted.encrypted,
        payoutIbanHash: hashIban(iban),
        payoutAccountHolder: `Lid ${n} & Zoë`,
        submittedAt: new Date(Date.now() - DAY),
        ...(over.status === 'SUBMITTED'
          ? {}
          : { decidedAt: new Date(), decidedById: tenant.boardMemberId }),
        lines: {
          create: lineCents.map((amountCents, i) => ({
            position: i,
            spentOn: today(),
            description: `Bon ${i + 1}`,
            categoryId: over.categoryId ?? (i % 2 === 0 ? food : travel),
            amountCents,
            receiptFileId: receipts[i]!.id,
          })),
        },
      },
      select: { id: true, number: true, memberId: true, totalCents: true },
    });
  };
  const claimOf = (id: string) =>
    forTenant(t.tenant.id).expenseClaim.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('payout');
    other = await createTestTenant('payout-other');
    await updateBillingSettings(t.boardCtx, {
      creditorName: 'Studentenvereniging Één & Co',
      creditorIban: ACCOUNT_IBAN,
      creditorBic: 'ABNANL2A',
    } as never);
    const db = systemClient();
    food = (
      await db.expenseCategory.create({
        data: { tenantId: t.tenant.id, name: 'Boodschappen', ledgerCode: '4100' },
      })
    ).id;
    travel = (
      await db.expenseCategory.create({ data: { tenantId: t.tenant.id, name: 'Reiskosten' } })
    ).id;
    await db.expenseCategory.create({ data: { tenantId: other.tenant.id, name: 'Overig' } });
  });
  afterAll(async () => {
    await t?.cleanup();
    await other?.cleanup();
  });

  describe('preview and creation guards', () => {
    it('refuses without the association account in the billing settings, pointing there', async () => {
      const otherCategory = (
        await systemClient().expenseCategory.findFirstOrThrow({
          where: { tenantId: other.tenant.id },
        })
      ).id;
      await makeClaim(other, [1_000], { categoryId: otherCategory });
      const preview = await previewPayout(other.boardCtx, { executionDate: today() });
      expect(preview.blockers).toContain('debtor_not_configured');
      expect(preview.debtor).toBeNull();
      expect(preview.itemCount).toBe(1);
      await expect(createPayout(other.boardCtx, { executionDate: today() })).rejects.toMatchObject({
        code: 'payout.debtor_not_configured',
        message: expect.stringMatching(/billing settings/),
      });
    });

    it('lets a treasurer (payments:manage, no settings:manage) fill in the association account', async () => {
      const treasurer = asMember(other.boardCtx, [
        PERMISSIONS.PAYMENTS_READ,
        PERMISSIONS.PAYMENTS_MANAGE,
        PERMISSIONS.EXPENSES_MANAGE,
      ]);
      const member = asMember(other.boardCtx, [PERMISSIONS.EXPENSES_SUBMIT]);
      await expect(
        updateBillingSettings(member, { creditorName: 'Nope' } as never),
      ).rejects.toMatchObject({ code: 'missing_permission' });
      const view = await updateBillingSettings(treasurer, {
        creditorName: 'Vereniging Treasurer Test',
        creditorIban: 'NL91ABNA0417164300',
      } as never);
      expect(view.creditorName).toBe('Vereniging Treasurer Test');
      expect((await previewPayout(treasurer, { executionDate: today() })).blockers).not.toContain(
        'debtor_not_configured',
      );
      // Back to unconfigured, as later tests in this file expect for `other`.
      await systemClient().billingSettings.update({
        where: { tenantId: other.tenant.id },
        data: { creditorName: null, creditorIbanEncrypted: null },
      });
    });

    it('previews approved claims, skips the rest, and refuses a date in the past', async () => {
      const approved = await makeClaim(t, [1_500]);
      const waiting = await makeClaim(t, [700], { status: 'SUBMITTED' });
      const preview = await previewPayout(t.boardCtx, {
        executionDate: new Date(Date.now() - 3 * DAY),
        claimIds: [approved.id, waiting.id],
      });
      expect(preview.items.map((i) => i.claimNumber)).toEqual([approved.number]);
      expect(preview.items[0]).toMatchObject({
        amountCents: 1_500,
        ibanMasked: expect.stringMatching(/^NL02 .* 89$/),
      });
      expect(preview.skipped).toEqual([
        expect.objectContaining({ claimId: waiting.id, reason: 'not_approved' }),
      ]);
      expect(preview.blockers).toEqual(['execution_date_in_past']);
      expect(preview.debtor).toMatchObject({
        name: 'Studentenvereniging Één & Co',
        bic: 'ABNANL2A',
      });
      await expect(
        createPayout(t.boardCtx, {
          executionDate: new Date(Date.now() - 3 * DAY),
          claimIds: [approved.id],
        }),
      ).rejects.toMatchObject({ code: 'validation_failed' });
      await expect(
        createPayout(t.boardCtx, { executionDate: today(), claimIds: [waiting.id] }),
      ).rejects.toMatchObject({
        code: 'payout.nothing_to_pay',
      });
    });

    it('needs expenses:manage for everything', async () => {
      const reader = asMember(t.boardCtx, [
        PERMISSIONS.PAYMENTS_MANAGE,
        PERMISSIONS.EXPENSES_SUBMIT,
      ]);
      await expect(previewPayout(reader, { executionDate: today() })).rejects.toThrow(/permission/);
      await expect(createPayout(reader, { executionDate: today() })).rejects.toThrow(/permission/);
      await expect(listPayouts(reader, { limit: 10 })).rejects.toThrow(/permission/);
    });
  });

  describe('batch lifecycle', () => {
    let batchId: string;
    let claims: Array<{ id: string; number: string; memberId: string; totalCents: number }>;

    it('creates a batch: claims PAYING, snapshotted creditor accounts, unique ids', async () => {
      claims = [
        await makeClaim(t, [2_500, 1_250]),
        await makeClaim(t, [4_000], { iban: 'nl39 rabo 0300 0652 64' }),
      ];
      const batch = await createPayout(t.boardCtx, {
        executionDate: new Date(Date.now() + 2 * DAY),
        claimIds: claims.map((c) => c.id),
      });
      batchId = batch.id;
      expect(batch).toMatchObject({
        status: 'CREATED',
        itemCount: 2,
        totalCents: 7_750,
        pendingCount: 2,
        messageId: expect.stringMatching(new RegExp(`^PAY-${YEAR}-\\d{4}$`)),
      });
      expect(batch.paymentInfoId).toBe(`${batch.messageId}-TRF`);
      const byClaim = new Map(batch.items.map((i) => [i.claimId, i]));
      expect(byClaim.get(claims[0]!.id)).toMatchObject({
        endToEndId: `${claims[0]!.number}-1`,
        remittance: `Declaratie ${claims[0]!.number}`,
        amountCents: 3_750,
        status: 'PENDING',
      });
      for (const claim of claims) expect((await claimOf(claim.id)).status).toBe('PAYING');
      // A claim in a batch cannot be put in a second one.
      await expect(
        createPayout(t.boardCtx, { executionDate: today(), claimIds: [claims[0]!.id] }),
      ).rejects.toMatchObject({
        code: 'payout.nothing_to_pay',
      });
      const audit = await forTenant(t.tenant.id).auditLog.findFirst({
        where: { action: 'payout.created', entityId: batchId },
      });
      expect(audit).toBeTruthy();
    });

    it('downloads a pain.001 that validates, and re-downloads byte-identical after the settings change', async () => {
      const first = await downloadPayout(t.boardCtx, batchId);
      expect(first.filename).toMatch(/^PAY-\d{4}-\d{4}\.xml$/);
      if (hasXmllint) assertValidPain001(first.xml);
      expect(first.xml).toContain(`<IBAN>${ACCOUNT_IBAN}</IBAN>`);
      expect(first.xml).toContain('<IBAN>NL39RABO0300065264</IBAN>');
      expect(first.xml).toContain(`<Ustrd>Declaratie ${claims[0]!.number}</Ustrd>`);
      expect(first.xml).toContain('<Nm>Studentenvereniging Een + Co</Nm>');
      await updateBillingSettings(t.boardCtx, {
        creditorIban: 'NL20INGB0001234567',
        creditorName: 'Andere naam',
      } as never);
      const second = await downloadPayout(t.boardCtx, batchId);
      expect(second.xml).toBe(first.xml);
      await updateBillingSettings(t.boardCtx, {
        creditorIban: ACCOUNT_IBAN,
        creditorName: 'Studentenvereniging Één & Co',
      } as never);
      expect(
        await forTenant(t.tenant.id).auditLog.count({
          where: { action: 'payout.downloaded', entityId: batchId },
        }),
      ).toBe(2);
    });

    it('submits once, then marks processed: items and claims PAID via BATCH', async () => {
      await expect(markPayoutProcessed(t.boardCtx, batchId)).rejects.toMatchObject({
        code: 'payout.not_processable',
      });
      expect((await submitPayout(t.boardCtx, batchId)).status).toBe('SUBMITTED');
      await expect(submitPayout(t.boardCtx, batchId)).rejects.toMatchObject({
        code: 'payout.not_submittable',
      });
      const done = await markPayoutProcessed(t.boardCtx, batchId);
      expect(done).toMatchObject({ status: 'PROCESSED', paidCount: 2, pendingCount: 0 });
      expect(done.processedAt).toBeTruthy();
      for (const claim of claims) {
        expect(await claimOf(claim.id)).toMatchObject({
          status: 'PAID',
          paidVia: 'BATCH',
          paidAt: expect.any(Date),
        });
      }
      // The claimants are told (the mail is queued in the same transaction).
      const mails = await forTenant(t.tenant.id).emailMessage.count({
        where: { template: 'expense.paid', memberId: { in: claims.map((c) => c.memberId) } },
      });
      expect(mails).toBe(2);
      await expect(cancelPayout(t.boardCtx, batchId)).rejects.toMatchObject({
        code: 'payout.not_cancellable',
      });
      const list = await listPayouts(t.boardCtx, { limit: 10, status: 'PROCESSED' });
      expect(list.items.map((b) => b.id)).toContain(batchId);
    });

    it('cancels a batch: claims back to APPROVED, items closed, a new batch uses fresh end-to-end ids', async () => {
      const claim = await makeClaim(t, [999]);
      const batch = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [claim.id],
      });
      await submitPayout(t.boardCtx, batch.id);
      await cancelPayout(t.boardCtx, batch.id);
      const after = await getPayout(t.boardCtx, batch.id);
      expect(after).toMatchObject({ status: 'CANCELLED', cancelledAt: expect.any(Date) });
      expect(after.items[0]).toMatchObject({ status: 'RETURNED', returnReason: 'batch_cancelled' });
      expect((await claimOf(claim.id)).status).toBe('APPROVED');
      await expect(downloadPayout(t.boardCtx, batch.id)).rejects.toMatchObject({
        code: 'payout.cancelled',
      });
      await expect(cancelPayout(t.boardCtx, batch.id)).rejects.toMatchObject({
        code: 'payout.not_cancellable',
      });
      const again = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [claim.id],
      });
      expect(again.items[0]!.endToEndId).toBe(`${claim.number}-2`);
      expect(again.messageId).not.toBe(batch.messageId);
      // The detail points at the latest batch; the history keeps the cancelled one.
      const paying = await getExpenseClaim(t.boardCtx, claim.id);
      expect(paying.payout).toMatchObject({
        batchId: again.id,
        status: 'CREATED',
        itemStatus: 'PENDING',
      });
      expect(paying.history.map((h) => [h.event, h.batchId])).toEqual([
        ['payout_started', batch.id],
        ['payout_cancelled', batch.id],
        ['payout_started', again.id],
      ]);
      await cancelPayout(t.boardCtx, again.id);
    });

    it('is invisible to another association', async () => {
      await expect(getPayout(other.boardCtx, batchId)).rejects.toMatchObject({ code: 'not_found' });
      await expect(downloadPayout(other.boardCtx, batchId)).rejects.toMatchObject({
        code: 'not_found',
      });
      await expect(cancelPayout(other.boardCtx, batchId)).rejects.toMatchObject({
        code: 'not_found',
      });
      expect((await listPayouts(other.boardCtx, { limit: 50 })).items).toEqual([]);
      const preview = await previewPayout(other.boardCtx, {
        executionDate: today(),
        claimIds: claims.map((c) => c.id),
      });
      expect(preview.items).toEqual([]);
      expect(preview.skipped).toEqual([]);
    });
  });

  describe('bank statement matching', () => {
    const lineFor = (endToEndId: string) =>
      forTenant(t.tenant.id).bankLine.findFirstOrThrow({
        where: { endToEndId },
        orderBy: { createdAt: 'desc' },
      });

    it('matches outgoing transfers by end-to-end id (amount must match) and settles the batch when all are paid', async () => {
      const a = await makeClaim(t, [2_500]);
      const b = await makeClaim(t, [4_000]);
      const batch = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [a.id, b.id],
      });
      await submitPayout(t.boardCtx, batch.id);
      const e2e = (claimId: string) => batch.items.find((i) => i.claimId === claimId)!.endToEndId;

      const first = await uploadBankStatement(t.boardCtx, {
        filename: 'payouts.xml',
        body: fixture('camt053-payout-debits.xml', {
          E2E_1: e2e(a.id),
          AMOUNT_1: euros(2_500),
          E2E_2: e2e(b.id),
          AMOUNT_2: euros(3_900),
        }),
      });
      expect(first).toMatchObject({ lines: 3, matched: 1, ignored: 2, unmatched: 0 });
      expect(await lineFor(e2e(a.id))).toMatchObject({
        status: 'MATCHED',
        matchMethod: 'END_TO_END',
        note: `Declaratie ${a.number}`,
      });
      expect(await lineFor(e2e(b.id))).toMatchObject({
        status: 'IGNORED',
        note: 'outgoing',
        matchMethod: null,
      });
      expect(await claimOf(a.id)).toMatchObject({
        status: 'PAID',
        paidVia: 'BATCH',
        paidAt: today(),
      });
      expect((await claimOf(b.id)).status).toBe('PAYING');
      expect((await getPayout(t.boardCtx, batch.id)).status).toBe('SUBMITTED');

      const second = await uploadBankStatement(t.boardCtx, {
        filename: 'payouts-2.xml',
        body: fixture('camt053-payout-debits.xml', {
          E2E_1: e2e(b.id),
          AMOUNT_1: euros(4_000),
          E2E_2: 'SOMETHING-ELSE',
          AMOUNT_2: '1.00',
        }),
      });
      expect(second).toMatchObject({ matched: 1, ignored: 2 });
      expect((await claimOf(b.id)).status).toBe('PAID');
      const settled = await getPayout(t.boardCtx, batch.id);
      expect(settled).toMatchObject({
        status: 'PROCESSED',
        paidCount: 2,
        processedAt: expect.any(Date),
      });
      expect(
        await forTenant(t.tenant.id).auditLog.count({ where: { action: 'payout.item_paid' } }),
      ).toBeGreaterThanOrEqual(2);
    });

    it('matches a batch booking by PmtInfId or MsgId when the amount is the batch total', async () => {
      for (const tag of ['PmtInfId', 'MsgId'] as const) {
        const a = await makeClaim(t, [1_111]);
        const b = await makeClaim(t, [2_222, 333]);
        const batch = await createPayout(t.boardCtx, {
          executionDate: today(),
          claimIds: [a.id, b.id],
        });
        // Not marked as sent: the bank booking proves it was.
        const ref = tag === 'PmtInfId' ? batch.paymentInfoId : batch.messageId;

        const wrong = await uploadBankStatement(t.boardCtx, {
          filename: 'batch-wrong.xml',
          body: fixture('camt053-payout-batch.xml', {
            BATCH_TAG: tag,
            BATCH_REF: ref,
            AMOUNT: euros(batch.totalCents - 1),
            COUNT: '2',
          }),
        });
        expect(wrong).toMatchObject({ matched: 0, ignored: 1 });

        const right = await uploadBankStatement(t.boardCtx, {
          filename: 'batch.xml',
          body: fixture('camt053-payout-batch.xml', {
            BATCH_TAG: tag,
            BATCH_REF: ref,
            AMOUNT: euros(batch.totalCents),
            COUNT: '2',
          }),
        });
        expect(right).toMatchObject({ matched: 1, ignored: 0 });
        const line = await forTenant(t.tenant.id).bankLine.findFirstOrThrow({
          where: { batchRef: ref, status: 'MATCHED' },
        });
        expect(line).toMatchObject({ matchMethod: 'BATCH', note: `${batch.messageId}: 2 payouts` });
        const after = await getPayout(t.boardCtx, batch.id);
        expect(after).toMatchObject({
          status: 'PROCESSED',
          paidCount: 2,
          submittedAt: expect.any(Date),
        });
        for (const claim of [a, b]) expect((await claimOf(claim.id)).status).toBe('PAID');
      }
    });

    it('a returned transfer reopens the claim for payment', async () => {
      const claim = await makeClaim(t, [5_000]);
      const batch = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [claim.id],
      });
      await submitPayout(t.boardCtx, batch.id);
      await markPayoutProcessed(t.boardCtx, batch.id);
      expect((await claimOf(claim.id)).status).toBe('PAID');
      const paid = await getExpenseClaim(t.boardCtx, claim.id);
      expect(paid.payout).toMatchObject({
        batchId: batch.id,
        messageId: batch.messageId,
        status: 'PROCESSED',
        itemStatus: 'PAID',
        returnReason: null,
      });
      expect(paid.history.slice(-2)).toMatchObject([
        { event: 'payout_started', batchId: batch.id, messageId: batch.messageId },
        { event: 'paid', paidVia: 'BATCH', batchId: batch.id },
      ]);
      const e2e = batch.items[0]!.endToEndId;

      const result = await uploadBankStatement(t.boardCtx, {
        filename: 'return.xml',
        body: fixture('camt053-payout-return.xml', { E2E: e2e, AMOUNT: euros(5_000) }),
      });
      expect(result).toMatchObject({ returns: 1, matched: 1 });
      expect(await lineFor(e2e)).toMatchObject({
        status: 'MATCHED',
        matchMethod: 'RETURN',
        isReturn: true,
        direction: 'CREDIT',
      });
      expect(await claimOf(claim.id)).toMatchObject({
        status: 'APPROVED',
        paidAt: null,
        paidVia: null,
      });
      const item = (await getPayout(t.boardCtx, batch.id)).items[0]!;
      expect(item).toMatchObject({ status: 'RETURNED', returnReason: 'AC04' });
      expect(
        await forTenant(t.tenant.id).auditLog.findFirst({
          where: { action: 'payout.item_returned', entityId: item.id },
        }),
      ).toBeTruthy();

      const reopened = await getExpenseClaim(t.boardCtx, claim.id);
      expect(reopened.payout).toMatchObject({
        batchId: batch.id,
        itemStatus: 'RETURNED',
        returnReason: 'AC04',
      });
      expect(reopened.history.at(-1)).toMatchObject({
        event: 'payout_returned',
        reason: 'AC04',
        batchId: batch.id,
      });

      // The journal keeps the payout and books the return as its own row.
      const journal = (
        await buildJournalRows(t.boardCtx, {
          from: new Date(Date.now() - DAY),
          to: new Date(Date.now() + DAY),
        })
      ).filter((r) => r.reference === claim.number);
      expect(journal.filter((r) => r.type === 'EXPENSE_PAYOUT')).toEqual([
        expect.objectContaining({ cents: -5_000, method: 'BATCH' }),
      ]);
      expect(journal.filter((r) => r.type === 'EXPENSE_PAYOUT_RETURNED')).toEqual([
        expect.objectContaining({ cents: 5_000, description: `${claim.number} AC04` }),
      ]);

      // Paid again in a new batch, with a new end-to-end id.
      const retry = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [claim.id],
      });
      expect(retry.items[0]!.endToEndId).toBe(`${claim.number}-2`);
      await cancelPayout(t.boardCtx, retry.id);
    });
  });

  describe('journal export', () => {
    it('books claim lines on approval (with category and ledger code) and payouts on the paid date', async () => {
      const claim = await makeClaim(t, [1_800, 650]);
      const batch = await createPayout(t.boardCtx, {
        executionDate: today(),
        claimIds: [claim.id],
      });
      await submitPayout(t.boardCtx, batch.id);
      await markPayoutProcessed(t.boardCtx, batch.id);
      const unapproved = await makeClaim(t, [123], { status: 'SUBMITTED' });

      const range = { from: new Date(Date.now() - DAY), to: new Date(Date.now() + DAY) };
      const rows = await buildJournalRows(t.boardCtx, range);
      const expense = rows.filter((r) => r.type === 'EXPENSE' && r.reference === claim.number);
      expect(expense).toEqual([
        expect.objectContaining({
          cents: -1_800,
          description: `${claim.number} Bon 1`,
          category: 'Boodschappen',
          ledgerCode: '4100',
          invoiceNumber: '',
        }),
        expect.objectContaining({
          cents: -650,
          description: `${claim.number} Bon 2`,
          category: 'Reiskosten',
          ledgerCode: '',
        }),
      ]);
      expect(
        rows.filter((r) => r.type === 'EXPENSE_PAYOUT' && r.reference === claim.number),
      ).toEqual([expect.objectContaining({ cents: -2_450, method: 'BATCH', status: 'PAID' })]);
      expect(rows.some((r) => r.reference === unapproved.number)).toBe(false);

      const csv = await exportJournalCsv(t.boardCtx, range);
      const lines = csv.body.replace(/^\uFEFF/, '').split('\r\n');
      expect(JOURNAL_COLUMNS.slice(-2)).toEqual(['category', 'ledger_code']);
      expect(lines[0]).toBe(
        'date;type;reference;invoice_number;member;description;amount;currency;method;status;category;ledger_code',
      );
      const row = lines.find((l) => l.includes(`${claim.number} Bon 1`))!.split(';');
      expect(row.slice(1, 3)).toEqual(['EXPENSE', claim.number]);
      expect(row[6]).toBe('-18,00');
      expect(row.slice(-2)).toEqual(['Boodschappen', '4100']);
      const invoiceLike = lines.find((l) => l.includes(';EXPENSE_PAYOUT;'))!.split(';');
      expect(invoiceLike).toHaveLength(12);
      expect(invoiceLike.slice(-2)).toEqual(['', '']);
    });
  });
});
