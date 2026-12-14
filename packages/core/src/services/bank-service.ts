import { createHash } from 'node:crypto';
import {
  PERMISSIONS,
  type BankLineView,
  type BankUploadResult,
  type Page,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { CamtParseError, parseCamt053, type ParsedBankLine } from '../finance/camt053';
import { encryptIban, hashIban } from '../finance/iban-store';
import { payoutPmtInfId } from '../finance/pain001';
import { pmtInfId } from '../finance/pain008';
import { recordAudit } from './audit-service';
import { markItemCollected, reverseCollectionItemInTx } from './collection-service';
import {
  markPayoutItemsPaidInTx,
  returnPayoutItemInTx,
  settlePayoutBatches,
} from './payout-service';
import { applyPaymentToInvoice, reversePaymentInTx } from './payment-ledger';
import { openCents as invoiceOpenCents } from '../finance/invoice-amounts';

type MatchMethod = 'END_TO_END' | 'INVOICE_NUMBER' | 'IBAN_AMOUNT' | 'BATCH' | 'MANUAL' | 'RETURN';

interface LineRef {
  id: string;
  direction: 'CREDIT' | 'DEBIT';
  amountCents: number;
  bookingDate: Date | null;
  endToEndId: string | null;
  batchRef: string | null;
  remittance: string | null;
  counterpartyIbanHash: string | null;
  isReturn: boolean;
  returnReason: string | null;
}

interface MatchOutcome {
  status: 'MATCHED' | 'UNMATCHED' | 'IGNORED';
  method?: MatchMethod;
  invoiceId?: string;
  paymentId?: string;
  note?: string;
}

const INVOICE_NUMBER = /\b(\d{4}-\d{4,})\b/g;

/** Invoice numbers mentioned in free text, without duplicates. */
export function extractInvoiceNumbers(...texts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(INVOICE_NUMBER)) found.add(match[1]!);
  }
  return [...found];
}

async function payInvoice(
  uow: UnitOfWork,
  ctx: ServiceContext,
  invoiceId: string,
  line: LineRef,
  provider: 'SEPA_DIRECT_DEBIT' | 'BANK_TRANSFER',
  amountCents = line.amountCents,
) {
  return applyPaymentToInvoice(uow, ctx, invoiceId, {
    amountCents,
    provider,
    paidAt: line.bookingDate ?? new Date(),
    description: `Bank: ${line.remittance ?? line.endToEndId ?? 'payment'}`,
    bankLineId: line.id,
  });
}

const remainingOf = (invoice: { totalCents: number; creditedCents: number; paidCents: number }) =>
  invoiceOpenCents(invoice);

/** The matching ladder: end-to-end id, invoice number, IBAN + amount. */
async function matchCredit(
  uow: UnitOfWork,
  ctx: ServiceContext,
  line: LineRef,
): Promise<MatchOutcome> {
  const openInvoice = {
    status: { in: ['OPEN', 'PARTIALLY_PAID'] as Array<'OPEN' | 'PARTIALLY_PAID'> },
  };

  // Tier 1: end-to-end id. Ours for direct debits; the payer may also have quoted an invoice number.
  if (line.endToEndId) {
    const item = await uow.tx.collectionItem.findFirst({
      where: {
        endToEndId: line.endToEndId,
        status: 'PENDING',
        batch: { status: { in: ['SUBMITTED', 'PROCESSED', 'CREATED'] } },
      },
      orderBy: { createdAt: 'desc' },
      include: { invoice: { select: { id: true, status: true } } },
    });
    if (item && (item.invoice.status === 'OPEN' || item.invoice.status === 'PARTIALLY_PAID')) {
      const result = await payInvoice(uow, ctx, item.invoiceId, line, 'SEPA_DIRECT_DEBIT');
      await markItemCollected(uow, item.id, result.paymentId);
      return {
        status: 'MATCHED',
        method: 'END_TO_END',
        invoiceId: item.invoiceId,
        paymentId: result.paymentId,
      };
    }
    const byNumber = await uow.tx.invoice.findFirst({
      where: { number: line.endToEndId, ...openInvoice },
      select: { id: true },
    });
    if (byNumber) {
      const result = await payInvoice(uow, ctx, byNumber.id, line, 'BANK_TRANSFER');
      return {
        status: 'MATCHED',
        method: 'END_TO_END',
        invoiceId: byNumber.id,
        paymentId: result.paymentId,
      };
    }
  }

  // Batch credit: the bank booked a whole PmtInf as one line.
  if (line.batchRef) {
    const batches = await uow.tx.collectionBatch.findMany({
      where: { status: { in: ['SUBMITTED', 'PROCESSED'] } },
      include: {
        items: {
          where: { status: 'PENDING' },
          include: { invoice: { select: { id: true, status: true } } },
        },
      },
    });
    for (const batch of batches) {
      for (const sequence of ['FRST', 'RCUR'] as const) {
        if (
          pmtInfId(batch.messageId, sequence) !== line.batchRef &&
          batch.messageId !== line.batchRef
        )
          continue;
        const items = batch.items.filter(
          (item) =>
            (batch.messageId === line.batchRef || item.sequence === sequence) &&
            (item.invoice.status === 'OPEN' || item.invoice.status === 'PARTIALLY_PAID'),
        );
        if (
          items.length === 0 ||
          items.reduce((sum, item) => sum + item.amountCents, 0) !== line.amountCents
        )
          continue;
        let first: string | undefined;
        for (const item of items) {
          const result = await payInvoice(
            uow,
            ctx,
            item.invoiceId,
            line,
            'SEPA_DIRECT_DEBIT',
            item.amountCents,
          );
          await markItemCollected(uow, item.id, result.paymentId);
          first ??= item.invoiceId;
        }
        return {
          status: 'MATCHED',
          method: 'BATCH',
          invoiceId: first!,
          note: `${items.length} collections`,
        };
      }
    }
  }

  // Tier 2: invoice numbers in remittance info.
  const numbers = extractInvoiceNumbers(line.remittance, line.endToEndId);
  if (numbers.length > 0) {
    const invoices = await uow.tx.invoice.findMany({
      where: { number: { in: numbers }, ...openInvoice },
      select: { id: true, totalCents: true, creditedCents: true, paidCents: true },
    });
    if (invoices.length === 1) {
      const result = await payInvoice(uow, ctx, invoices[0]!.id, line, 'BANK_TRANSFER');
      return {
        status: 'MATCHED',
        method: 'INVOICE_NUMBER',
        invoiceId: invoices[0]!.id,
        paymentId: result.paymentId,
      };
    }
    if (
      invoices.length > 1 &&
      invoices.reduce((sum, i) => sum + remainingOf(i), 0) === line.amountCents
    ) {
      let paymentId: string | undefined;
      for (const invoice of invoices) {
        const result = await payInvoice(
          uow,
          ctx,
          invoice.id,
          line,
          'BANK_TRANSFER',
          remainingOf(invoice),
        );
        paymentId ??= result.paymentId;
      }
      return {
        status: 'MATCHED',
        method: 'INVOICE_NUMBER',
        invoiceId: invoices[0]!.id,
        paymentId: paymentId!,
        note: `${invoices.length} invoices`,
      };
    }
  }

  // Tier 3: payer's IBAN and an exactly matching amount.
  if (line.counterpartyIbanHash) {
    const members = await uow.tx.member.findMany({
      where: {
        deletedAt: null,
        OR: [
          { ibanHash: line.counterpartyIbanHash },
          { sepaMandates: { some: { ibanHash: line.counterpartyIbanHash } } },
        ],
      },
      select: { id: true },
    });
    if (members.length > 0) {
      const invoices = await uow.tx.invoice.findMany({
        where: { memberId: { in: members.map((m) => m.id) }, ...openInvoice },
        select: { id: true, totalCents: true, creditedCents: true, paidCents: true },
      });
      const exact = invoices.filter((invoice) => remainingOf(invoice) === line.amountCents);
      if (exact.length === 1) {
        const result = await payInvoice(uow, ctx, exact[0]!.id, line, 'BANK_TRANSFER');
        return {
          status: 'MATCHED',
          method: 'IBAN_AMOUNT',
          invoiceId: exact[0]!.id,
          paymentId: result.paymentId,
        };
      }
    }
  }
  return { status: 'UNMATCHED' };
}

/** R-transactions: find the collection item by end-to-end id and reverse it. */
async function matchReturn(
  uow: UnitOfWork,
  ctx: ServiceContext,
  line: LineRef,
): Promise<MatchOutcome> {
  const candidates = [line.endToEndId, ...extractInvoiceNumbers(line.remittance)].filter(
    (value): value is string => !!value,
  );
  if (candidates.length === 0) return { status: 'UNMATCHED' };
  const item = await uow.tx.collectionItem.findFirst({
    where: { endToEndId: { in: candidates }, status: { in: ['COLLECTED', 'PENDING'] } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, invoiceId: true, paymentId: true },
  });
  if (!item) return { status: 'UNMATCHED' };
  const reason = line.returnReason ?? 'returned by bank';
  await reverseCollectionItemInTx(uow, ctx, item.id, reason);
  return {
    status: 'MATCHED',
    method: 'RETURN',
    invoiceId: item.invoiceId,
    ...(item.paymentId ? { paymentId: item.paymentId } : {}),
    note: reason,
  };
}

// --- Outgoing: expense-claim payouts (pain.001) -------------------------------------------------

/** Batches whose transfers may still be confirmed by the bank (a forgotten "mark as sent" is fine). */
const OPEN_PAYOUT_BATCH = ['CREATED', 'SUBMITTED'] as Array<'CREATED' | 'SUBMITTED'>;

/**
 * A debit we initiated: one transfer by end-to-end id (amount must match), or a batch booking of a
 * whole payout batch by PmtInfId/MsgId (amount = everything still pending). Anything else is not
 * ours to reconcile and stays IGNORED as "outgoing".
 */
async function matchDebit(
  uow: UnitOfWork,
  ctx: ServiceContext,
  line: LineRef,
): Promise<MatchOutcome> {
  const paidAt = line.bookingDate ?? new Date();
  if (line.endToEndId) {
    const item = await uow.tx.payoutItem.findFirst({
      where: {
        endToEndId: line.endToEndId,
        status: 'PENDING',
        batch: { status: { in: OPEN_PAYOUT_BATCH } },
      },
      select: { id: true, batchId: true, amountCents: true, claim: { select: { number: true } } },
    });
    if (item && item.amountCents === line.amountCents) {
      await markPayoutItemsPaidInTx(uow, ctx, [item.id], paidAt);
      await recordAudit(uow, ctx, {
        action: 'payout.item_paid',
        entityType: 'PayoutItem',
        entityId: item.id,
        after: { claimNumber: item.claim.number, lineId: line.id },
      });
      await settlePayoutBatches(uow, ctx, [item.batchId]);
      return { status: 'MATCHED', method: 'END_TO_END', note: `Declaratie ${item.claim.number}` };
    }
  }

  // Batch booking: the bank's batch reference, or (without one) our MsgId/PmtInfId in the text.
  if (line.batchRef || line.remittance) {
    const batches = await uow.tx.payoutBatch.findMany({
      where: { status: { in: OPEN_PAYOUT_BATCH } },
      select: {
        id: true,
        messageId: true,
        items: { where: { status: 'PENDING' }, select: { id: true, amountCents: true } },
      },
    });
    for (const batch of batches) {
      const ids = [payoutPmtInfId(batch.messageId), batch.messageId];
      const referenced = line.batchRef
        ? ids.includes(line.batchRef)
        : ids.some((id) => line.remittance!.split(/\s+/).includes(id));
      if (!referenced || batch.items.length === 0) continue;
      if (batch.items.reduce((sum, item) => sum + item.amountCents, 0) !== line.amountCents)
        continue;
      const paid = await markPayoutItemsPaidInTx(
        uow,
        ctx,
        batch.items.map((item) => item.id),
        paidAt,
      );
      await recordAudit(uow, ctx, {
        action: 'payout.batch_paid',
        entityType: 'PayoutBatch',
        entityId: batch.id,
        after: { messageId: batch.messageId, paidCount: paid.length, lineId: line.id },
      });
      await settlePayoutBatches(uow, ctx, [batch.id]);
      return {
        status: 'MATCHED',
        method: 'BATCH',
        note: `${batch.messageId}: ${paid.length} payouts`,
      };
    }
  }
  return { status: 'IGNORED', note: 'outgoing' };
}

/** A credit transfer of ours came back: by end-to-end id, whatever the bank deducted. */
async function matchPayoutReturn(
  uow: UnitOfWork,
  ctx: ServiceContext,
  line: LineRef,
): Promise<MatchOutcome | null> {
  if (!line.endToEndId) return null;
  const item = await uow.tx.payoutItem.findFirst({
    where: { endToEndId: line.endToEndId, status: { in: ['PENDING', 'PAID'] } },
    select: { id: true },
  });
  if (!item) return null;
  const reason = line.returnReason ?? 'returned by bank';
  const result = await returnPayoutItemInTx(uow, ctx, item.id, reason);
  return {
    status: 'MATCHED',
    method: 'RETURN',
    note: `Declaratie ${result.claimNumber} returned: ${reason}`,
  };
}

async function matchLine(
  uow: UnitOfWork,
  ctx: ServiceContext,
  line: LineRef,
): Promise<MatchOutcome> {
  if (line.isReturn) {
    // Money coming back with return information: a credit transfer of ours bounced.
    if (line.direction === 'CREDIT') {
      const payout = await matchPayoutReturn(uow, ctx, line);
      if (payout) return payout;
    }
    return matchReturn(uow, ctx, line);
  }
  if (line.direction === 'DEBIT') return matchDebit(uow, ctx, line);
  if (line.amountCents <= 0) return { status: 'IGNORED', note: 'zero amount' };
  return matchCredit(uow, ctx, line);
}

// --- Upload ----------------------------------------------------------------------------------

export async function uploadBankStatement(
  ctx: ServiceContext,
  input: { filename: string; body: Buffer },
): Promise<BankUploadResult> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  if (input.body.length === 0) throw new ValidationError('The file is empty');

  let parsed;
  try {
    parsed = parseCamt053(input.body.toString('utf8'));
  } catch (error) {
    if (error instanceof CamtParseError) {
      throw new ValidationError(error.message, [{ path: 'file', message: 'bank.invalid_camt' }]);
    }
    throw error;
  }

  const fileHash = createHash('sha256').update(input.body).digest('hex');
  const db = forTenant(ctx.tenant.id);
  const sameFile = await db.bankStatement.findFirst({ where: { fileHash } });
  if (sameFile) {
    return {
      statementId: sameFile.id,
      duplicateFile: true,
      lines: parsed.lines.length,
      newLines: 0,
      duplicateLines: parsed.lines.length,
      matched: 0,
      unmatched: 0,
      ignored: 0,
      returns: 0,
    };
  }

  return withTenantTransaction(
    ctx.tenant.id,
    async (uow) => {
      // One upload at a time per association: matching must not race itself.
      await uow.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'bank:' + ctx.tenant.id}))`;

      const existing = await uow.tx.bankLine.findMany({
        where: { uniqueKey: { in: parsed.lines.map((l) => l.uniqueKey) } },
        select: { uniqueKey: true },
      });
      const known = new Set(existing.map((row) => row.uniqueKey));
      const fresh = parsed.lines.filter((line) => !known.has(line.uniqueKey));

      const statement = await uow.tx.bankStatement.create({
        data: {
          tenantId: ctx.tenant.id,
          filename: input.filename.slice(0, 255),
          fileHash,
          accountIban: parsed.accountIban,
          statementRef: parsed.statementRef?.slice(0, 100) ?? null,
          fromDate: parsed.fromDate,
          toDate: parsed.toDate,
          lineCount: parsed.lines.length,
          newCount: fresh.length,
          duplicateCount: parsed.lines.length - fresh.length,
          uploadedById: actorId(ctx.actor),
        },
        select: { id: true },
      });

      const result: BankUploadResult = {
        statementId: statement.id,
        duplicateFile: false,
        lines: parsed.lines.length,
        newLines: fresh.length,
        duplicateLines: parsed.lines.length - fresh.length,
        matched: 0,
        unmatched: 0,
        ignored: 0,
        returns: 0,
      };

      for (const line of fresh) {
        const ref = await storeLine(uow, ctx, statement.id, line);
        const outcome = await matchLine(uow, ctx, ref);
        await uow.tx.bankLine.update({
          where: { id: ref.id },
          data: lineUpdate(outcome),
        });
        if (outcome.status === 'MATCHED') {
          result.matched += 1;
          // Payout matches have no invoice; the public event is about invoices only.
          if (outcome.invoiceId) {
            uow.publish({
              type: 'bank_line.matched',
              payload: { lineId: ref.id, invoiceId: outcome.invoiceId, method: outcome.method },
            });
          }
        } else if (outcome.status === 'IGNORED') result.ignored += 1;
        else result.unmatched += 1;
        if (line.isReturn) result.returns += 1;
      }

      await uow.tx.bankStatement.update({
        where: { id: statement.id },
        data: { matchedCount: result.matched, unmatchedCount: result.unmatched },
      });
      await recordAudit(uow, ctx, {
        action: 'bank.statement_uploaded',
        entityType: 'BankStatement',
        entityId: statement.id,
        after: { filename: input.filename, ...result },
      });
      return result;
    },
    { timeoutMs: 120_000 },
  );
}

function lineUpdate(outcome: MatchOutcome): Prisma.BankLineUncheckedUpdateInput {
  return {
    status: outcome.status,
    matchMethod: outcome.method ?? null,
    ...(outcome.invoiceId ? { matchedInvoiceId: outcome.invoiceId } : {}),
    ...(outcome.paymentId ? { paymentId: outcome.paymentId } : {}),
    ...(outcome.note ? { note: outcome.note.slice(0, 300) } : {}),
    resolvedAt: outcome.status === 'UNMATCHED' ? null : new Date(),
  };
}

async function storeLine(
  uow: UnitOfWork,
  ctx: ServiceContext,
  statementId: string,
  line: ParsedBankLine,
): Promise<LineRef> {
  const iban = line.counterpartyIban
    ? encryptIban(line.counterpartyIban.replace(/\s+/g, '').toUpperCase())
    : null;
  const ibanHash = line.counterpartyIban
    ? hashIban(line.counterpartyIban.replace(/\s+/g, '').toUpperCase())
    : null;
  const row = await uow.tx.bankLine.create({
    data: {
      tenantId: ctx.tenant.id,
      statementId,
      uniqueKey: line.uniqueKey,
      direction: line.direction,
      amountCents: line.amountCents,
      currency: line.currency,
      bookingDate: line.bookingDate,
      valueDate: line.valueDate,
      counterpartyName: line.counterpartyName?.slice(0, 200) ?? null,
      counterpartyIbanEncrypted: iban?.encrypted ?? null,
      counterpartyIbanHash: ibanHash,
      endToEndId: line.endToEndId?.slice(0, 100) ?? null,
      batchRef: line.batchRef?.slice(0, 100) ?? null,
      remittance: line.remittance?.slice(0, 500) ?? null,
      isReturn: line.isReturn,
      returnReason: line.returnReason?.slice(0, 300) ?? null,
    },
    select: { id: true },
  });
  return {
    id: row.id,
    direction: line.direction,
    amountCents: line.amountCents,
    bookingDate: line.bookingDate,
    endToEndId: line.endToEndId,
    batchRef: line.batchRef,
    remittance: line.remittance,
    counterpartyIbanHash: ibanHash,
    isReturn: line.isReturn,
    returnReason: line.returnReason,
  };
}

// --- Queue & manual resolution --------------------------------------------------------------------

type LineRow = Prisma.BankLineGetPayload<{
  include: { invoice: { select: { id: true; number: true } } };
}>;

const toLineView = (row: LineRow): BankLineView => ({
  id: row.id,
  statementId: row.statementId,
  direction: row.direction,
  amountCents: row.amountCents,
  currency: row.currency,
  bookingDate: row.bookingDate,
  counterpartyName: row.counterpartyName,
  endToEndId: row.endToEndId,
  remittance: row.remittance,
  isReturn: row.isReturn,
  returnReason: row.returnReason,
  status: row.status,
  matchMethod: row.matchMethod,
  matchedInvoice: row.invoice ? { id: row.invoice.id, number: row.invoice.number } : null,
  note: row.note,
});

export async function listBankLines(
  ctx: ServiceContext,
  query: {
    limit: number;
    cursor?: string | undefined;
    status?: BankLineView['status'] | undefined;
    statementId?: string | undefined;
  },
): Promise<Page<BankLineView>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const rows = await forTenant(ctx.tenant.id).bankLine.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.statementId ? { statementId: query.statementId } : {}),
    },
    include: { invoice: { select: { id: true, number: true } } },
    orderBy: [{ bookingDate: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: page.map(toLineView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export const listUnmatchedLines = (
  ctx: ServiceContext,
  query: { limit: number; cursor?: string | undefined },
) => listBankLines(ctx, { ...query, status: 'UNMATCHED' });

export async function listBankStatements(
  ctx: ServiceContext,
  query: { limit: number; cursor?: string | undefined },
) {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const rows = await forTenant(ctx.tenant.id).bankStatement.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: page, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

/** Treasurer picks the invoice an unmatched line belongs to. */
export async function matchBankLineManually(
  ctx: ServiceContext,
  lineId: string,
  invoiceId: string,
): Promise<BankLineView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const line = await uow.tx.bankLine.findUnique({ where: { id: lineId } });
    if (!line) throw new NotFoundError('Bank line');
    if (line.status !== 'UNMATCHED') {
      throw new ConflictError(
        'bank.line_resolved',
        `This line is already ${line.status.toLowerCase()}`,
      );
    }
    let paymentId: string | undefined;
    if (line.isReturn) {
      // Manual storno: reverse the invoice's latest collected payment.
      const item = await uow.tx.collectionItem.findFirst({
        where: { invoiceId, status: 'COLLECTED' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, paymentId: true },
      });
      if (item?.paymentId) {
        await reverseCollectionItemInTx(uow, ctx, item.id, line.returnReason ?? 'returned by bank');
        paymentId = item.paymentId;
      } else {
        const payment = await uow.tx.payment.findFirst({
          where: { status: 'PAID', allocations: { some: { charge: { invoiceId } } } },
          orderBy: { paidAt: 'desc' },
          select: { id: true },
        });
        if (!payment)
          throw new ConflictError(
            'bank.nothing_to_reverse',
            'That invoice has no payment to reverse',
          );
        await reversePaymentInTx(uow, ctx, payment.id, line.returnReason ?? 'returned by bank');
        paymentId = payment.id;
      }
    } else {
      if (line.direction !== 'CREDIT')
        throw new ConflictError('bank.not_a_credit', 'Only incoming payments can be matched');
      const result = await applyPaymentToInvoice(uow, ctx, invoiceId, {
        amountCents: line.amountCents,
        provider: 'BANK_TRANSFER',
        paidAt: line.bookingDate ?? new Date(),
        description: `Bank: ${line.remittance ?? 'manual match'}`,
        bankLineId: lineId,
      });
      paymentId = result.paymentId;
    }
    await uow.tx.bankLine.update({
      where: { id: lineId },
      data: {
        status: 'MATCHED',
        matchMethod: 'MANUAL',
        matchedInvoiceId: invoiceId,
        paymentId,
        resolvedAt: new Date(),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'bank.line_matched',
      entityType: 'BankLine',
      entityId: lineId,
      after: { invoiceId, method: 'MANUAL' },
    });
  });
  const row = await forTenant(ctx.tenant.id).bankLine.findFirstOrThrow({
    where: { id: lineId },
    include: { invoice: { select: { id: true, number: true } } },
  });
  return toLineView(row);
}

export async function ignoreBankLine(
  ctx: ServiceContext,
  lineId: string,
  note?: string | undefined,
  /** Other income or cost: list it in the journal (see `BankLine.inJournal`). */
  inJournal = false,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const line = await uow.tx.bankLine.findUnique({
      where: { id: lineId },
      select: { status: true },
    });
    if (!line) throw new NotFoundError('Bank line');
    if (line.status !== 'UNMATCHED') {
      throw new ConflictError(
        'bank.line_resolved',
        `This line is already ${line.status.toLowerCase()}`,
      );
    }
    await uow.tx.bankLine.update({
      where: { id: lineId },
      data: {
        status: 'IGNORED',
        note: note ?? 'ignored by treasurer',
        inJournal,
        resolvedAt: new Date(),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'bank.line_ignored',
      entityType: 'BankLine',
      entityId: lineId,
      after: { inJournal, note: note ?? null },
    });
  });
}
