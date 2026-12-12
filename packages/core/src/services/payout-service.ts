import {
  PERMISSIONS,
  isValidIban,
  maskIban,
  normalizeIban,
  type CreatePayoutInput,
  type Page,
  type PayoutBatchDetail,
  type PayoutBatchView,
  type PayoutBlocker,
  type PayoutCandidate,
  type PayoutListQuery,
  type PayoutPreview,
  type PayoutSkip,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  withTenantTransaction,
  type TransactionClient,
  type UnitOfWork,
} from '@memberadmin/database';
import { assertPermission } from '../authz';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { decryptIban } from '../finance/iban-store';
import { buildPain001, payoutPmtInfId } from '../finance/pain001';
import { sepaId } from '../finance/sepa-text';
import { localDate } from '../finance/tab-schedule';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { loadBillingSettings, type LoadedBillingSettings } from './billing-settings-service';
import { notifyExpenseClaimPaid } from './expense-service';
import { nextCounter } from './invoice-service';

/**
 * Expense-claim payouts (docs/expense-claims.md): a pain.001 credit-transfer batch pays a set of
 * APPROVED claims. Modelled on `collection-service.ts`:
 *
 *   CREATED ──submit──▶ SUBMITTED ──processed / CAMT──▶ PROCESSED
 *      └──────cancel──────┴──▶ CANCELLED (claims back to APPROVED)
 *
 * Creating a batch moves its claims to PAYING; a paid item moves its claim to PAID (via BATCH);
 * a returned transfer moves the claim back to APPROVED so it can be paid again.
 */

const utcDate = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const memberRefSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

/** What the batch pays from: snapshotted on the batch so re-downloads are byte-identical. */
interface DebtorSnapshot {
  name: string;
  iban: string;
  bic: string | null;
}

const debtorOf = (settings: LoadedBillingSettings): DebtorSnapshot | null =>
  settings.creditorName && settings.creditorIban
    ? { name: settings.creditorName, iban: settings.creditorIban, bic: settings.creditorBic }
    : null;

const remittanceFor = (claimNumber: string) => `Declaratie ${claimNumber}`;

interface Candidate extends PayoutCandidate {
  payoutIbanEncrypted: Uint8Array;
}

async function selectCandidates(
  tenantId: string,
  input: Pick<CreatePayoutInput, 'claimIds'>,
  tx?: TransactionClient,
): Promise<{ candidates: Candidate[]; skipped: PayoutSkip[] }> {
  // Inside a transaction use its connection (see loadBillingSettings).
  const db = (tx ?? forTenant(tenantId)) as TransactionClient;
  const claims = await db.expenseClaim.findMany({
    where: input.claimIds ? { id: { in: input.claimIds } } : { status: 'APPROVED' },
    select: {
      id: true,
      number: true,
      memberId: true,
      status: true,
      description: true,
      totalCents: true,
      currency: true,
      payoutIbanEncrypted: true,
      payoutAccountHolder: true,
      member: { select: memberRefSelect },
    },
    orderBy: [{ year: 'asc' }, { sequence: 'asc' }],
  });

  const candidates: Candidate[] = [];
  const skipped: PayoutSkip[] = [];
  for (const claim of claims) {
    const base = {
      claimId: claim.id,
      claimNumber: claim.number,
      memberId: claim.memberId,
      displayName: displayName(claim.member),
    };
    if (claim.status !== 'APPROVED') {
      skipped.push({ ...base, reason: 'not_approved' });
      continue;
    }
    if (claim.currency !== 'EUR') {
      skipped.push({ ...base, reason: 'currency_not_supported' });
      continue;
    }
    const iban = normalizeIban(decryptIban(claim.payoutIbanEncrypted));
    if (!isValidIban(iban)) {
      skipped.push({ ...base, reason: 'invalid_iban' });
      continue;
    }
    candidates.push({
      ...base,
      description: claim.description,
      accountHolder: claim.payoutAccountHolder,
      ibanMasked: maskIban(iban),
      amountCents: claim.totalCents,
      payoutIbanEncrypted: claim.payoutIbanEncrypted,
    });
  }
  return { candidates, skipped };
}

/** Today in the association's own calendar, as a UTC midnight (how `@db.Date` columns read back). */
function todayFor(ctx: ServiceContext): Date {
  const d = localDate(new Date(), ctx.tenant.timezone);
  return new Date(Date.UTC(d.year, d.month - 1, d.day));
}

function assertExecutionDate(ctx: ServiceContext, date: Date): void {
  if (utcDate(date) < todayFor(ctx)) {
    throw new ValidationError('The execution date is in the past', [
      { path: 'executionDate', message: 'payout.execution_date_in_past' },
    ]);
  }
}

function assertDebtor(settings: LoadedBillingSettings): DebtorSnapshot {
  const debtor = debtorOf(settings);
  if (!debtor) {
    throw new ConflictError(
      'payout.debtor_not_configured',
      "Set the association's account name and IBAN in the billing settings (Settings > Billing) first",
    );
  }
  return debtor;
}

export async function previewPayout(
  ctx: ServiceContext,
  input: CreatePayoutInput,
): Promise<PayoutPreview> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const settings = await loadBillingSettings(ctx.tenant.id);
  const { candidates, skipped } = await selectCandidates(ctx.tenant.id, input);
  const debtor = debtorOf(settings);

  const blockers: PayoutBlocker[] = [];
  if (!debtor) blockers.push('debtor_not_configured');
  if (utcDate(input.executionDate) < todayFor(ctx)) blockers.push('execution_date_in_past');
  if (candidates.length === 0) blockers.push('nothing_to_pay');

  return {
    executionDate: utcDate(input.executionDate).toISOString().slice(0, 10),
    currency: 'EUR',
    itemCount: candidates.length,
    totalCents: candidates.reduce((sum, c) => sum + c.amountCents, 0),
    debtor: debtor
      ? { name: debtor.name, ibanMasked: maskIban(debtor.iban), bic: debtor.bic }
      : null,
    items: candidates.map(({ payoutIbanEncrypted: _iban, ...rest }) => rest),
    skipped,
    blockers,
  };
}

export async function createPayout(
  ctx: ServiceContext,
  input: CreatePayoutInput,
): Promise<PayoutBatchDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const debtor = assertDebtor(await loadBillingSettings(ctx.tenant.id));
  assertExecutionDate(ctx, input.executionDate);

  const batchId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Serialise batch creation per association so two treasurers cannot pick the same claims.
    await uow.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'payout:' + ctx.tenant.id}))`;
    const { candidates } = await selectCandidates(ctx.tenant.id, input, uow.tx);
    if (candidates.length === 0) {
      throw new ConflictError('payout.nothing_to_pay', 'No approved claims can be paid out');
    }
    const year = new Date().getUTCFullYear();
    const n = await nextCounter(uow, `payout:${year}`);
    const messageId = sepaId(`PAY-${year}-${String(n).padStart(4, '0')}`);
    const totalCents = candidates.reduce((sum, c) => sum + c.amountCents, 0);

    // A claim paid again after a returned transfer gets a fresh end-to-end id: D2026-0012-2.
    const attempts = await uow.tx.payoutItem.groupBy({
      by: ['claimId'],
      where: { claimId: { in: candidates.map((c) => c.claimId) } },
      _count: { _all: true },
    });
    const attemptsByClaim = new Map(attempts.map((row) => [row.claimId, row._count._all]));

    const batch = await uow.tx.payoutBatch.create({
      data: {
        tenantId: ctx.tenant.id,
        messageId,
        requestedExecutionDate: utcDate(input.executionDate),
        itemCount: candidates.length,
        totalCents,
        currency: 'EUR',
        debtor: { ...debtor },
        createdById: actorId(ctx.actor),
        items: {
          create: candidates.map((c) => ({
            claimId: c.claimId,
            amountCents: c.amountCents,
            endToEndId: sepaId(`${c.claimNumber}-${(attemptsByClaim.get(c.claimId) ?? 0) + 1}`),
            creditorName: c.accountHolder.slice(0, 200),
            creditorIbanEncrypted: Buffer.from(c.payoutIbanEncrypted),
            remittance: remittanceFor(c.claimNumber).slice(0, 140),
          })),
        },
      },
      select: { id: true },
    });
    const moved = await uow.tx.expenseClaim.updateMany({
      where: { id: { in: candidates.map((c) => c.claimId) }, status: 'APPROVED' },
      data: { status: 'PAYING' },
    });
    if (moved.count !== candidates.length) {
      throw new ConflictError(
        'payout.claims_changed',
        'Some claims changed while the batch was being created; try again',
      );
    }
    for (const c of candidates) {
      await recordAudit(uow, ctx, {
        action: 'expense_claim.payout_started',
        entityType: 'ExpenseClaim',
        entityId: c.claimId,
        after: { number: c.claimNumber, batchId: batch.id, messageId },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'payout.created',
      entityType: 'PayoutBatch',
      entityId: batch.id,
      after: {
        messageId,
        itemCount: candidates.length,
        totalCents,
        claims: candidates.map((c) => c.claimNumber),
      },
    });
    return batch.id;
  });
  return getPayout(ctx, batchId);
}

// --- Reading ---------------------------------------------------------------------------------

type BatchRow = Prisma.PayoutBatchGetPayload<{ include: { items: { select: { status: true } } } }>;

function toBatchView(row: BatchRow): PayoutBatchView {
  return {
    id: row.id,
    messageId: row.messageId,
    paymentInfoId: payoutPmtInfId(row.messageId),
    status: row.status,
    requestedExecutionDate: row.requestedExecutionDate,
    itemCount: row.itemCount,
    totalCents: row.totalCents,
    currency: row.currency,
    pendingCount: row.items.filter((i) => i.status === 'PENDING').length,
    paidCount: row.items.filter((i) => i.status === 'PAID').length,
    returnedCount: row.items.filter((i) => i.status === 'RETURNED').length,
    submittedAt: row.submittedAt,
    processedAt: row.processedAt,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
  };
}

export async function listPayouts(
  ctx: ServiceContext,
  query: PayoutListQuery,
): Promise<Page<PayoutBatchView>> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const rows = await forTenant(ctx.tenant.id).payoutBatch.findMany({
    where: query.status ? { status: query.status } : {},
    include: { items: { select: { status: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: page.map(toBatchView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function getPayout(ctx: ServiceContext, id: string): Promise<PayoutBatchDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const row = await forTenant(ctx.tenant.id).payoutBatch.findFirst({
    where: { id },
    include: {
      items: {
        orderBy: { endToEndId: 'asc' },
        include: { claim: { select: { number: true, member: { select: memberRefSelect } } } },
      },
    },
  });
  if (!row) throw new NotFoundError('Payout batch');
  return {
    ...toBatchView(row),
    items: row.items.map((item) => ({
      id: item.id,
      claimId: item.claimId,
      claimNumber: item.claim.number,
      member: { id: item.claim.member.id, displayName: displayName(item.claim.member) },
      creditorName: item.creditorName,
      creditorIbanMasked: maskIban(decryptIban(item.creditorIbanEncrypted)),
      amountCents: item.amountCents,
      endToEndId: item.endToEndId,
      remittance: item.remittance,
      status: item.status,
      returnReason: item.returnReason,
    })),
  };
}

/**
 * Deterministic: the items and the snapshotted debtor fully determine the file, so a re-download
 * is byte-identical (items keep their place in the file whatever happened to them since).
 */
export async function renderPayoutXml(
  tenantId: string,
  batchId: string,
): Promise<{ filename: string; xml: string }> {
  const batch = await forTenant(tenantId).payoutBatch.findFirst({
    where: { id: batchId },
    include: { items: { orderBy: { endToEndId: 'asc' } } },
  });
  if (!batch) throw new NotFoundError('Payout batch');
  if (batch.status === 'CANCELLED') {
    throw new ConflictError(
      'payout.cancelled',
      'This batch was cancelled; it can no longer be downloaded',
    );
  }
  const debtor = batch.debtor as unknown as DebtorSnapshot;
  return {
    filename: `${batch.messageId}.xml`,
    xml: buildPain001({
      messageId: batch.messageId,
      createdAt: batch.createdAt,
      requestedExecutionDate: batch.requestedExecutionDate,
      currency: batch.currency,
      debtor: { name: debtor.name, iban: debtor.iban, bic: debtor.bic ?? null },
      items: batch.items.map((item) => ({
        endToEndId: item.endToEndId,
        amountCents: item.amountCents,
        creditorName: item.creditorName,
        creditorIban: decryptIban(item.creditorIbanEncrypted),
        remittance: item.remittance,
      })),
    }),
  };
}

export async function downloadPayout(ctx: ServiceContext, id: string) {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const file = await renderPayoutXml(ctx.tenant.id, id);
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    recordAudit(uow, ctx, { action: 'payout.downloaded', entityType: 'PayoutBatch', entityId: id }),
  );
  return file;
}

// --- Lifecycle ----------------------------------------------------------------------------------

/** The treasurer uploaded the file to the bank. */
export async function submitPayout(ctx: ServiceContext, id: string): Promise<PayoutBatchDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.payoutBatch.findUnique({
      where: { id },
      select: { status: true, messageId: true },
    });
    if (!batch) throw new NotFoundError('Payout batch');
    if (batch.status !== 'CREATED') {
      throw new ConflictError('payout.not_submittable', `Batch is ${batch.status}`);
    }
    await uow.tx.payoutBatch.update({
      where: { id },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'payout.submitted',
      entityType: 'PayoutBatch',
      entityId: id,
      after: { messageId: batch.messageId },
    });
  });
  return getPayout(ctx, id);
}

/** The bank executed the file: every transfer not yet settled counts as paid today. */
export async function markPayoutProcessed(
  ctx: ServiceContext,
  id: string,
): Promise<PayoutBatchDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.payoutBatch.findUnique({
      where: { id },
      select: { status: true, items: { where: { status: 'PENDING' }, select: { id: true } } },
    });
    if (!batch) throw new NotFoundError('Payout batch');
    if (batch.status !== 'SUBMITTED') {
      throw new ConflictError(
        'payout.not_processable',
        `Batch is ${batch.status}; mark it as sent first`,
      );
    }
    const paid = await markPayoutItemsPaidInTx(
      uow,
      ctx,
      batch.items.map((item) => item.id),
      new Date(),
    );
    await uow.tx.payoutBatch.update({
      where: { id },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'payout.processed',
      entityType: 'PayoutBatch',
      entityId: id,
      after: { paidCount: paid.length, via: 'manual' },
    });
  });
  return getPayout(ctx, id);
}

/** Only before anything was paid: the claims go back to APPROVED, the items are closed. */
export async function cancelPayout(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const batch = await uow.tx.payoutBatch.findUnique({
      where: { id },
      select: {
        status: true,
        messageId: true,
        items: { select: { id: true, claimId: true, status: true } },
      },
    });
    if (!batch) throw new NotFoundError('Payout batch');
    if (batch.status !== 'CREATED' && batch.status !== 'SUBMITTED') {
      throw new ConflictError('payout.not_cancellable', `Batch is ${batch.status}`);
    }
    if (batch.items.some((item) => item.status === 'PAID')) {
      throw new ConflictError(
        'payout.partially_paid',
        'The bank already paid some transfers of this batch; it can no longer be cancelled',
      );
    }
    const pending = batch.items.filter((item) => item.status === 'PENDING');
    await uow.tx.payoutItem.updateMany({
      where: { batchId: id, status: 'PENDING' },
      data: { status: 'RETURNED', returnReason: 'batch_cancelled', returnedAt: new Date() },
    });
    const released = await uow.tx.expenseClaim.findMany({
      where: { id: { in: pending.map((item) => item.claimId) }, status: 'PAYING' },
      select: { id: true, number: true },
    });
    await uow.tx.expenseClaim.updateMany({
      where: { id: { in: released.map((claim) => claim.id) } },
      data: { status: 'APPROVED' },
    });
    for (const claim of released) {
      await recordAudit(uow, ctx, {
        action: 'expense_claim.payout_cancelled',
        entityType: 'ExpenseClaim',
        entityId: claim.id,
        after: { number: claim.number, batchId: id, messageId: batch.messageId },
      });
    }
    await uow.tx.payoutBatch.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'payout.cancelled',
      entityType: 'PayoutBatch',
      entityId: id,
      after: { claimsReleased: pending.length },
    });
  });
}

// --- Item outcomes (shared with bank reconciliation) -------------------------------------------------

/**
 * PENDING items become PAID and their claims PAID (via BATCH) on `paidAt`. Returns the ids of
 * the items that changed; already settled ones are skipped, so this is idempotent.
 */
export async function markPayoutItemsPaidInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  itemIds: string[],
  paidAt: Date,
): Promise<string[]> {
  if (itemIds.length === 0) return [];
  const items = await uow.tx.payoutItem.findMany({
    where: { id: { in: itemIds }, status: 'PENDING' },
    select: { id: true, claimId: true, batchId: true, batch: { select: { messageId: true } } },
  });
  if (items.length === 0) return [];
  await uow.tx.payoutItem.updateMany({
    where: { id: { in: items.map((item) => item.id) } },
    data: { status: 'PAID', paidAt },
  });
  const paying = await uow.tx.expenseClaim.findMany({
    where: { id: { in: items.map((item) => item.claimId) }, status: 'PAYING' },
    select: { id: true, number: true, totalCents: true },
  });
  await uow.tx.expenseClaim.updateMany({
    where: { id: { in: paying.map((claim) => claim.id) } },
    data: { status: 'PAID', paidAt, paidVia: 'BATCH' },
  });
  const itemByClaim = new Map(items.map((item) => [item.claimId, item]));
  for (const claim of paying) {
    const item = itemByClaim.get(claim.id)!;
    await recordAudit(uow, ctx, {
      action: 'expense_claim.paid',
      entityType: 'ExpenseClaim',
      entityId: claim.id,
      after: {
        number: claim.number,
        paidOn: paidAt.toISOString().slice(0, 10),
        via: 'BATCH',
        totalCents: claim.totalCents,
        batchId: item.batchId,
        messageId: item.batch.messageId,
      },
    });
  }
  // The claimant hears about it only if this transaction commits.
  for (const claim of paying) await notifyExpenseClaimPaid(uow, ctx, claim.id);
  return items.map((item) => item.id);
}

/**
 * A transfer came back (wrong IBAN, closed account): the item is RETURNED and the claim goes back
 * to APPROVED so it can be paid again. Idempotent per item.
 */
export async function returnPayoutItemInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  itemId: string,
  reason: string | null,
): Promise<{ claimId: string; claimNumber: string; outcome: 'returned' | 'unchanged' }> {
  const item = await uow.tx.payoutItem.findUnique({
    where: { id: itemId },
    select: {
      id: true,
      status: true,
      batchId: true,
      claimId: true,
      claim: { select: { number: true } },
      batch: { select: { messageId: true } },
    },
  });
  if (!item) throw new NotFoundError('Payout item');
  if (item.status === 'RETURNED')
    return { claimId: item.claimId, claimNumber: item.claim.number, outcome: 'unchanged' };
  await uow.tx.payoutItem.update({
    where: { id: item.id },
    // `paidAt` stays: the journal keeps the payout and books the return on `returnedAt`.
    data: {
      status: 'RETURNED',
      returnReason: reason?.slice(0, 300) ?? null,
      returnedAt: new Date(),
    },
  });
  const reopened = await uow.tx.expenseClaim.updateMany({
    where: { id: item.claimId, status: { in: ['PAYING', 'PAID'] } },
    data: { status: 'APPROVED', paidAt: null, paidVia: null },
  });
  if (reopened.count > 0) {
    await recordAudit(uow, ctx, {
      action: 'expense_claim.payout_returned',
      entityType: 'ExpenseClaim',
      entityId: item.claimId,
      after: {
        number: item.claim.number,
        batchId: item.batchId,
        messageId: item.batch.messageId,
        reason,
      },
    });
  }
  await recordAudit(uow, ctx, {
    action: 'payout.item_returned',
    entityType: 'PayoutItem',
    entityId: item.id,
    after: { claimNumber: item.claim.number, reason },
  });
  await settlePayoutBatches(uow, ctx, [item.batchId]);
  return { claimId: item.claimId, claimNumber: item.claim.number, outcome: 'returned' };
}

/** A batch the bank has fully settled (nothing PENDING) is PROCESSED. */
export async function settlePayoutBatches(
  uow: UnitOfWork,
  ctx: ServiceContext,
  batchIds: string[],
): Promise<void> {
  for (const batchId of new Set(batchIds)) {
    const batch = await uow.tx.payoutBatch.findUnique({
      where: { id: batchId },
      select: {
        status: true,
        submittedAt: true,
        _count: { select: { items: { where: { status: 'PENDING' } } } },
      },
    });
    if (
      !batch ||
      (batch.status !== 'CREATED' && batch.status !== 'SUBMITTED') ||
      batch._count.items > 0
    )
      continue;
    const now = new Date();
    await uow.tx.payoutBatch.update({
      where: { id: batchId },
      data: { status: 'PROCESSED', processedAt: now, submittedAt: batch.submittedAt ?? now },
    });
    await recordAudit(uow, ctx, {
      action: 'payout.processed',
      entityType: 'PayoutBatch',
      entityId: batchId,
      after: { via: 'bank' },
    });
  }
}
