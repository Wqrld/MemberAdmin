import {
  EXPENSE_CLAIM_TRANSITIONS,
  PERMISSIONS,
  expenseClaimActionAllowed,
  isValidIban,
  maskIban,
  normalizeIban,
  type ApproveExpenseClaimInput,
  type CreateExpenseCategoryInput,
  type CreateExpenseClaimInput,
  type ExpenseCategoryListQuery,
  type ExpenseCategoryView,
  type ExpenseClaimAction,
  type ExpenseClaimDetail,
  type ExpenseClaimHistoryEntry,
  type ExpenseClaimHistoryEvent,
  type ExpenseClaimPayoutRef,
  type ExpenseClaimLineInput,
  type ExpenseClaimListQuery,
  type ExpenseClaimReasonInput,
  type ExpenseClaimStatus,
  type ExpenseClaimSummary,
  type MarkExpenseClaimPaidInput,
  type OwnExpenseClaimListQuery,
  type Page,
  type UpdateExpenseCategoryInput,
  type UpdateExpenseClaimInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, assertSelfOrPermission, can, canAny, isSelf } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { actorId, type ServiceContext } from '../context';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ErrorDetail,
} from '../errors';
import { decryptIban, encryptIban } from '../finance/iban-store';
import { ports } from '../ports';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { nextCounter } from './invoice-service';
import { queueEmail } from './mailer';
import { ibanColumns } from './member-service';

/**
 * Expense claims (declaraties), docs/expense-claims.md.
 *
 * A member submits a claim with one or more receipt-backed lines; an expense
 * manager approves, rejects or sends it back. Approved claims are paid either
 * by hand (`markExpenseClaimPaid`) or in a payout batch (payout-service), which
 * moves them through PAYING. Status changes go through `EXPENSE_CLAIM_TRANSITIONS`
 * and are guarded in the UPDATE itself, so two racing decisions cannot both win.
 */

// --- Shapes -----------------------------------------------------------------------

const personSelect = {
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

const summarySelect = {
  id: true,
  number: true,
  memberId: true,
  status: true,
  description: true,
  committeeId: true,
  activityId: true,
  totalCents: true,
  currency: true,
  payoutIbanEncrypted: true,
  payoutAccountHolder: true,
  submittedAt: true,
  decidedAt: true,
  decidedById: true,
  decisionReason: true,
  paidAt: true,
  paidVia: true,
  createdAt: true,
  updatedAt: true,
  member: { select: personSelect },
  committee: { select: { name: true } },
  activity: { select: { title: true } },
  _count: { select: { lines: true } },
} satisfies Prisma.ExpenseClaimSelect;

const detailSelect = {
  ...summarySelect,
  lines: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      position: true,
      spentOn: true,
      description: true,
      categoryId: true,
      amountCents: true,
      category: { select: { name: true, ledgerCode: true } },
      receipt: {
        select: { id: true, filename: true, contentType: true, sizeBytes: true, storageKey: true },
      },
    },
  },
} satisfies Prisma.ExpenseClaimSelect;

type SummaryRow = Prisma.ExpenseClaimGetPayload<{ select: typeof summarySelect }>;
type DetailRow = Prisma.ExpenseClaimGetPayload<{ select: typeof detailSelect }>;

const day = (d: Date): string => d.toISOString().slice(0, 10);

function toSummary(row: SummaryRow): ExpenseClaimSummary {
  return {
    id: row.id,
    number: row.number,
    memberId: row.memberId,
    memberName: displayName(row.member),
    status: row.status as ExpenseClaimStatus,
    description: row.description,
    committeeId: row.committeeId,
    committeeName: row.committee?.name ?? null,
    activityId: row.activityId,
    activityTitle: row.activity?.title ?? null,
    totalCents: row.totalCents,
    currency: row.currency,
    lineCount: row._count.lines,
    payoutIbanMasked: maskIban(decryptIban(row.payoutIbanEncrypted)),
    payoutAccountHolder: row.payoutAccountHolder,
    submittedAt: row.submittedAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    paidAt: row.paidAt?.toISOString() ?? null,
    paidVia: row.paidVia,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const historyActions: Record<string, ExpenseClaimHistoryEvent> = {
  'expense_claim.submitted': 'submitted',
  'expense_claim.updated': 'updated',
  'expense_claim.returned': 'returned',
  'expense_claim.resubmitted': 'resubmitted',
  'expense_claim.approved': 'approved',
  'expense_claim.rejected': 'rejected',
  'expense_claim.withdrawn': 'withdrawn',
  'expense_claim.payout_started': 'payout_started',
  'expense_claim.paid': 'paid',
  'expense_claim.payout_returned': 'payout_returned',
  'expense_claim.payout_cancelled': 'payout_cancelled',
};

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/**
 * The claim's history, oldest first, from the audit trail (every status change
 * writes one entry on the claim). A member reading their own claim sees no
 * names for what others did: member-facing copy speaks of "the treasurer".
 */
async function loadHistory(
  uow: UnitOfWork,
  ctx: ServiceContext,
  claim: { id: string; memberId: string },
): Promise<ExpenseClaimHistoryEntry[]> {
  const rows = await uow.tx.auditLog.findMany({
    where: {
      entityType: 'ExpenseClaim',
      entityId: claim.id,
      action: { in: Object.keys(historyActions) },
    },
    select: {
      id: true,
      action: true,
      actorType: true,
      actorId: true,
      actorLabel: true,
      after: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const showNames = can(ctx.actor, PERMISSIONS.EXPENSES_MANAGE);
  return rows.map((row) => {
    const after = (row.after ?? {}) as Record<string, unknown>;
    const actor =
      row.actorType === 'MEMBER' && row.actorId === claim.memberId
        ? 'claimant'
        : row.actorType === 'SYSTEM'
          ? 'system'
          : 'manager';
    const via = after.via === 'BATCH' || after.via === 'MANUAL' ? after.via : null;
    return {
      id: row.id,
      event: historyActions[row.action]!,
      at: row.createdAt.toISOString(),
      actor,
      actorName: actor === 'claimant' || showNames ? row.actorLabel : null,
      reason: text(after.reason),
      paidVia: via,
      paidOn: text(after.paidOn),
      batchId: text(after.batchId),
      messageId: text(after.messageId),
    };
  });
}

async function loadPayoutRef(
  uow: UnitOfWork,
  claimId: string,
): Promise<ExpenseClaimPayoutRef | null> {
  const item = await uow.tx.payoutItem.findFirst({
    where: { claimId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      status: true,
      returnReason: true,
      createdAt: true,
      batch: {
        select: { id: true, messageId: true, status: true, requestedExecutionDate: true },
      },
    },
  });
  if (!item) return null;
  return {
    batchId: item.batch.id,
    messageId: item.batch.messageId,
    status: item.batch.status,
    itemStatus: item.status,
    returnReason: item.returnReason,
    addedAt: item.createdAt.toISOString(),
    requestedExecutionDate: day(item.batch.requestedExecutionDate),
  };
}

async function toDetail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  row: DetailRow,
): Promise<ExpenseClaimDetail> {
  const storage = ports.storage();
  // The decider is usually a member; API keys and platform admins have no name here.
  const decider = row.decidedById
    ? await uow.tx.member.findFirst({ where: { id: row.decidedById }, select: personSelect })
    : null;
  return {
    ...toSummary(row),
    // Only the claimant and expense managers can open a claim; both may see the account.
    payoutIban: decryptIban(row.payoutIbanEncrypted),
    decidedById: row.decidedById,
    decidedByName: decider ? displayName(decider) : null,
    lines: await Promise.all(
      row.lines.map(async (line) => ({
        id: line.id,
        position: line.position,
        spentOn: day(line.spentOn),
        description: line.description,
        categoryId: line.categoryId,
        categoryName: line.category.name,
        ledgerCode: line.category.ledgerCode,
        amountCents: line.amountCents,
        receipt: {
          id: line.receipt.id,
          filename: line.receipt.filename,
          contentType: line.receipt.contentType,
          sizeBytes: line.receipt.sizeBytes,
          url: await storage.signedUrl(line.receipt.storageKey, 3600),
        },
      })),
    ),
    payout: await loadPayoutRef(uow, row.id),
    history: await loadHistory(uow, ctx, row),
  };
}

async function loadDetail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  id: string,
): Promise<ExpenseClaimDetail> {
  return toDetail(
    uow,
    ctx,
    await uow.tx.expenseClaim.findUniqueOrThrow({ where: { id }, select: detailSelect }),
  );
}

// --- Helpers ----------------------------------------------------------------------

export const formatExpenseClaimNumber = (year: number, sequence: number): string =>
  `D${year}-${String(sequence).padStart(4, '0')}`;

/** Today in the association's time zone, as a UTC-midnight date (how `@db.Date` columns read back). */
function tenantToday(ctx: ServiceContext): Date {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: ctx.tenant.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return new Date(`${text}T00:00:00.000Z`);
}

const toUtcDay = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const formatMoney = (cents: number, currency: string, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);

const formatDate = (date: Date, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);

function assertTransition(status: string, action: ExpenseClaimAction): void {
  if (!expenseClaimActionAllowed(status as ExpenseClaimStatus, action)) {
    throw new ConflictError(
      'expense.invalid_status',
      `This claim is ${status.toLowerCase()}; that is not possible now`,
    );
  }
}

/**
 * Applies a status action as a guarded UPDATE: it only matches while the claim
 * is still in one of the action's source states (and, optionally, unchanged
 * since `updatedAt`), so a concurrent decision or edit loses cleanly with 409.
 */
async function applyTransition(
  uow: UnitOfWork,
  id: string,
  action: ExpenseClaimAction,
  data: Prisma.ExpenseClaimUncheckedUpdateManyInput,
  expectUpdatedAt?: Date,
): Promise<void> {
  const { from, to } = EXPENSE_CLAIM_TRANSITIONS[action];
  const result = await uow.tx.expenseClaim.updateMany({
    where: {
      id,
      status: { in: [...from] },
      ...(expectUpdatedAt ? { updatedAt: expectUpdatedAt } : {}),
    },
    data: { ...data, ...(to ? { status: to } : {}) },
  });
  if (result.count !== 1) {
    throw new ConflictError('expense.changed', 'This claim was changed in the meantime; reload it');
  }
}

async function loadClaim(uow: UnitOfWork, id: string) {
  const claim = await uow.tx.expenseClaim.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      memberId: true,
      status: true,
      description: true,
      committeeId: true,
      activityId: true,
      totalCents: true,
      payoutIbanEncrypted: true,
      payoutAccountHolder: true,
      updatedAt: true,
      lines: { select: { receiptFileId: true } },
    },
  });
  if (!claim) throw new NotFoundError('Expense claim');
  return claim;
}

function assertOwner(ctx: ServiceContext, memberId: string): void {
  if (!isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError(
      'Only the member who submitted a claim can do this',
      'expense.not_owner',
    );
  }
}

/** The four-eyes rule: nobody decides on their own claim, whatever their role. */
function assertNotClaimant(ctx: ServiceContext, memberId: string): void {
  if (isSelf(ctx.actor, memberId)) {
    throw new ForbiddenError('You cannot decide on your own expense claim', 'expense.own_claim');
  }
}

async function loadClaimant(uow: UnitOfWork, memberId: string) {
  const member = await uow.tx.member.findFirst({
    where: { id: memberId, deletedAt: null },
    select: {
      ...personSelect,
      id: true,
      email: true,
      ibanEncrypted: true,
      ibanHash: true,
      accountHolder: true,
    },
  });
  if (!member) throw new NotFoundError('Member');
  return member;
}
type Claimant = Awaited<ReturnType<typeof loadClaimant>>;

/**
 * Checks each line: purchase date not in the future, an active category, and a
 * receipt that is a live RECEIPT file of this association uploaded by the
 * claimant or by an expense manager (and not on someone else's claim).
 * Receipts already on the claim being edited stay acceptable.
 */
async function validateLines(
  uow: UnitOfWork,
  ctx: ServiceContext,
  claimantId: string,
  lines: ExpenseClaimLineInput[],
  claimId: string | null,
  keptReceiptIds: Set<string>,
): Promise<void> {
  const details: ErrorDetail[] = [];
  const today = tenantToday(ctx);

  const categoryIds = [...new Set(lines.map((l) => l.categoryId))];
  const categories = await uow.tx.expenseCategory.findMany({
    where: { id: { in: categoryIds }, archivedAt: null },
    select: { id: true },
  });
  const activeCategories = new Set(categories.map((c) => c.id));

  const receiptIds = [...new Set(lines.map((l) => l.receiptFileId))];
  const files = await uow.tx.fileObject.findMany({
    where: { id: { in: receiptIds }, deletedAt: null, purpose: 'RECEIPT' },
    select: {
      id: true,
      uploadedById: true,
      expenseReceipts: { select: { claim: { select: { id: true, memberId: true } } } },
    },
  });
  const byId = new Map(files.map((f) => [f.id, f]));

  // Uploaded by someone else: acceptable only from a current expense manager.
  const otherUploaders = [
    ...new Set(
      files
        .filter((f) => f.uploadedById && f.uploadedById !== claimantId && !keptReceiptIds.has(f.id))
        .map((f) => f.uploadedById!),
    ),
  ];
  const managerUploaders = new Set(
    otherUploaders.length === 0
      ? []
      : (
          await uow.tx.memberRole.findMany({
            where: {
              memberId: { in: otherUploaders },
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
              role: { permissions: { has: PERMISSIONS.EXPENSES_MANAGE } },
            },
            select: { memberId: true },
          })
        ).map((r) => r.memberId),
  );

  lines.forEach((line, i) => {
    if (toUtcDay(line.spentOn) > today) {
      details.push({
        path: `lines.${i}.spentOn`,
        message: 'The purchase date cannot be in the future',
      });
    }
    if (!activeCategories.has(line.categoryId)) {
      details.push({ path: `lines.${i}.categoryId`, message: 'Unknown or archived category' });
    }
    const file = byId.get(line.receiptFileId);
    const ok =
      !!file &&
      (keptReceiptIds.has(file.id) ||
        file.uploadedById === claimantId ||
        (!!file.uploadedById &&
          managerUploaders.has(file.uploadedById) &&
          file.expenseReceipts.every(
            (r) => r.claim.memberId === claimantId || r.claim.id === claimId,
          )));
    if (!ok) {
      details.push({ path: `lines.${i}.receiptFileId`, message: 'Upload the receipt first' });
    }
  });
  if (details.length > 0) throw new ValidationError('Some lines are not valid', details);
}

/** Committee: one the claimant currently belongs to, unless a manager is acting. Activity: any. */
async function validateLinks(
  uow: UnitOfWork,
  ctx: ServiceContext,
  claimantId: string,
  input: { committeeId?: string | null | undefined; activityId?: string | null | undefined },
): Promise<void> {
  if (input.committeeId) {
    const committee = await uow.tx.committee.findUnique({
      where: { id: input.committeeId },
      select: { id: true },
    });
    if (!committee) {
      throw new ValidationError('Unknown committee', [
        { path: 'committeeId', message: 'Unknown committee' },
      ]);
    }
    if (!can(ctx.actor, PERMISSIONS.EXPENSES_MANAGE)) {
      const now = new Date();
      const membership = await uow.tx.committeeMembership.findFirst({
        where: {
          committeeId: input.committeeId,
          memberId: claimantId,
          startedAt: { lte: now },
          OR: [{ endedAt: null }, { endedAt: { gt: now } }],
        },
        select: { id: true },
      });
      if (!membership) {
        throw new ValidationError('You are not a member of this committee', [
          { path: 'committeeId', message: 'Choose a committee you belong to' },
        ]);
      }
    }
  }
  if (input.activityId) {
    const activity = await uow.tx.activity.findUnique({
      where: { id: input.activityId },
      select: { id: true },
    });
    if (!activity) {
      throw new ValidationError('Unknown activity', [
        { path: 'activityId', message: 'Unknown activity' },
      ]);
    }
  }
}

/** Optionally copies the payout account onto the member's profile, audited like a profile edit. */
async function saveIbanToProfile(
  uow: UnitOfWork,
  ctx: ServiceContext,
  member: Claimant,
  iban: string,
  accountHolder: string,
): Promise<void> {
  const ibanChanged = encryptIban(iban).hash !== member.ibanHash;
  const holderChanged = accountHolder !== member.accountHolder;
  if (!ibanChanged && !holderChanged) return;
  await uow.tx.member.update({
    where: { id: member.id },
    data: { ...(ibanChanged ? ibanColumns(iban) : {}), accountHolder },
  });
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  if (ibanChanged) {
    before.iban = '[redacted]';
    after.iban = '[changed]';
  }
  if (holderChanged) {
    before.accountHolder = member.accountHolder;
    after.accountHolder = accountHolder;
  }
  uow.publish({
    type: 'member.updated',
    payload: { memberId: member.id, fields: Object.keys(after) },
  });
  await recordAudit(uow, ctx, {
    action: 'member.updated',
    entityType: 'Member',
    entityId: member.id,
    before,
    after,
  });
}

/** The route schema already normalises; services can also be reached from jobs and tests. */
function payoutIban(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const iban = normalizeIban(value);
  if (!isValidIban(iban)) {
    throw new ValidationError('Not a valid IBAN', [{ path: 'iban', message: 'Not a valid IBAN' }]);
  }
  return iban;
}

const sumLines = (lines: ExpenseClaimLineInput[]): number =>
  lines.reduce((sum, line) => sum + line.amountCents, 0);

async function writeLines(
  uow: UnitOfWork,
  claimId: string,
  lines: ExpenseClaimLineInput[],
): Promise<void> {
  await uow.tx.expenseClaimLine.createMany({
    data: lines.map((line, index) => ({
      tenantId: uow.tenantId,
      claimId,
      position: index + 1,
      spentOn: toUtcDay(line.spentOn),
      description: line.description,
      categoryId: line.categoryId,
      amountCents: line.amountCents,
      receiptFileId: line.receiptFileId,
    })),
  });
}

// --- Notifications -------------------------------------------------------------------

type ClaimMail = 'expense.approved' | 'expense.rejected' | 'expense.returned' | 'expense.paid';

async function queueClaimEmail(
  uow: UnitOfWork,
  ctx: ServiceContext,
  claimId: string,
  template: ClaimMail,
): Promise<void> {
  const claim = await uow.tx.expenseClaim.findUniqueOrThrow({
    where: { id: claimId },
    select: {
      id: true,
      number: true,
      description: true,
      totalCents: true,
      currency: true,
      decisionReason: true,
      paidAt: true,
      payoutIbanEncrypted: true,
      memberId: true,
      member: { select: { email: true, firstName: true, preferredName: true } },
    },
  });
  const locale = ctx.tenant.locale;
  await queueEmail(uow, ctx, {
    template,
    toEmail: claim.member.email,
    memberId: claim.memberId,
    vars: {
      firstName: claim.member.preferredName?.trim() || claim.member.firstName,
      number: claim.number,
      description: claim.description,
      amount: formatMoney(claim.totalCents, claim.currency, locale),
      reason: claim.decisionReason ?? '',
      paidDate: claim.paidAt ? formatDate(claim.paidAt, locale) : '',
      iban: maskIban(decryptIban(claim.payoutIbanEncrypted)),
      url: tenantUrl(loadEnv(), ctx.tenant, `/expenses/${claim.id}`),
      locale,
    },
  });
}

/**
 * Queues the "your claim was paid" mail to the claimant, in the caller's
 * transaction (it is only sent if that commits). For the payout flow: call it
 * after moving a claim to PAID, with `paidAt` already set on the claim.
 */
export async function notifyExpenseClaimPaid(
  uow: UnitOfWork,
  ctx: ServiceContext,
  claimId: string,
): Promise<void> {
  await queueClaimEmail(uow, ctx, claimId, 'expense.paid');
}

// --- Member side -----------------------------------------------------------------

export async function createExpenseClaim(
  ctx: ServiceContext,
  memberId: string,
  input: CreateExpenseClaimInput,
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_SUBMIT);
  assertOwner(ctx, memberId);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await loadClaimant(uow, memberId);
    await validateLines(uow, ctx, memberId, input.lines, null, new Set());
    await validateLinks(uow, ctx, memberId, input);

    const profileIban = member.ibanEncrypted ? decryptIban(member.ibanEncrypted) : null;
    const iban = payoutIban(input.iban) ?? profileIban;
    if (!iban) {
      throw new ValidationError('Enter the account the claim should be paid to', [
        { path: 'iban', message: 'Required: there is no IBAN on your profile' },
      ]);
    }
    const accountHolder = input.accountHolder ?? member.accountHolder ?? displayName(member);
    if (input.saveIbanToProfile && (input.iban || input.accountHolder)) {
      await saveIbanToProfile(uow, ctx, member, iban, accountHolder);
    }

    const now = new Date();
    const year = now.getUTCFullYear();
    const sequence = await nextCounter(uow, `expense:${year}`);
    const number = formatExpenseClaimNumber(year, sequence);
    const { encrypted, hash } = encryptIban(iban);
    const totalCents = sumLines(input.lines);

    const claim = await uow.tx.expenseClaim.create({
      data: {
        tenantId: ctx.tenant.id,
        number,
        year,
        sequence,
        memberId,
        status: 'SUBMITTED',
        description: input.description,
        committeeId: input.committeeId ?? null,
        activityId: input.activityId ?? null,
        totalCents,
        currency: ctx.tenant.currency,
        payoutIbanEncrypted: encrypted,
        payoutIbanHash: hash,
        payoutAccountHolder: accountHolder,
        submittedAt: now,
      },
      select: { id: true },
    });
    await writeLines(uow, claim.id, input.lines);

    await recordAudit(uow, ctx, {
      action: 'expense_claim.submitted',
      entityType: 'ExpenseClaim',
      entityId: claim.id,
      after: {
        number,
        memberId,
        totalCents,
        lineCount: input.lines.length,
        committeeId: input.committeeId ?? null,
        activityId: input.activityId ?? null,
      },
    });
    return loadDetail(uow, ctx, claim.id);
  });
}

/** Member edit while the claim waits (SUBMITTED) or was sent back (RETURNED). */
export async function updateExpenseClaim(
  ctx: ServiceContext,
  id: string,
  input: UpdateExpenseClaimInput,
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_SUBMIT);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertOwner(ctx, claim.memberId);
    assertTransition(claim.status, 'update');
    const member = await loadClaimant(uow, claim.memberId);

    if (input.lines) {
      const kept = new Set(claim.lines.map((l) => l.receiptFileId));
      await validateLines(uow, ctx, claim.memberId, input.lines, claim.id, kept);
    }
    // Only re-check links that change: a member who has since left a committee keeps the old link.
    await validateLinks(uow, ctx, claim.memberId, {
      committeeId: input.committeeId !== claim.committeeId ? input.committeeId : undefined,
      activityId: input.activityId !== claim.activityId ? input.activityId : undefined,
    });

    const data: Prisma.ExpenseClaimUncheckedUpdateManyInput = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const change = (key: string, prev: unknown, next: unknown) => {
      if (next === undefined || next === prev) return;
      before[key] = prev;
      after[key] = next;
    };

    if (input.description !== undefined) data.description = input.description;
    change('description', claim.description, input.description);
    if (input.committeeId !== undefined) data.committeeId = input.committeeId;
    change('committeeId', claim.committeeId, input.committeeId);
    if (input.activityId !== undefined) data.activityId = input.activityId;
    change('activityId', claim.activityId, input.activityId);
    if (input.lines) {
      data.totalCents = sumLines(input.lines);
      change('totalCents', claim.totalCents, data.totalCents);
      before.lineCount = claim.lines.length;
      after.lineCount = input.lines.length;
    }

    if (input.iban !== undefined || input.accountHolder !== undefined) {
      const iban = payoutIban(input.iban) ?? decryptIban(claim.payoutIbanEncrypted);
      const accountHolder = input.accountHolder ?? claim.payoutAccountHolder;
      const { encrypted, hash } = encryptIban(iban);
      data.payoutIbanEncrypted = encrypted;
      data.payoutIbanHash = hash;
      data.payoutAccountHolder = accountHolder;
      if (input.iban !== undefined) {
        before.payoutIban = '[redacted]';
        after.payoutIban = '[changed]';
      }
      change('payoutAccountHolder', claim.payoutAccountHolder, input.accountHolder);
      if (input.saveIbanToProfile) await saveIbanToProfile(uow, ctx, member, iban, accountHolder);
    }

    await applyTransition(uow, id, 'update', data);
    if (input.lines) {
      await uow.tx.expenseClaimLine.deleteMany({ where: { claimId: id } });
      await writeLines(uow, id, input.lines);
    }
    if (Object.keys(after).length > 0) {
      await recordAudit(uow, ctx, {
        action: 'expense_claim.updated',
        entityType: 'ExpenseClaim',
        entityId: id,
        before,
        after,
      });
    }
    return loadDetail(uow, ctx, id);
  });
}

export async function withdrawExpenseClaim(
  ctx: ServiceContext,
  id: string,
): Promise<ExpenseClaimDetail> {
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertOwner(ctx, claim.memberId);
    assertTransition(claim.status, 'withdraw');
    await applyTransition(uow, id, 'withdraw', {});
    await recordAudit(uow, ctx, {
      action: 'expense_claim.withdrawn',
      entityType: 'ExpenseClaim',
      entityId: id,
      before: { status: claim.status },
      after: { number: claim.number },
    });
    return loadDetail(uow, ctx, id);
  });
}

/** RETURNED -> SUBMITTED, after the member fixed what was asked. The number stays. */
export async function resubmitExpenseClaim(
  ctx: ServiceContext,
  id: string,
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_SUBMIT);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertOwner(ctx, claim.memberId);
    assertTransition(claim.status, 'resubmit');
    await applyTransition(uow, id, 'resubmit', {
      submittedAt: new Date(),
      decidedAt: null,
      decidedById: null,
      decisionReason: null,
    });
    await recordAudit(uow, ctx, {
      action: 'expense_claim.resubmitted',
      entityType: 'ExpenseClaim',
      entityId: id,
      after: { number: claim.number },
    });
    return loadDetail(uow, ctx, id);
  });
}

export async function listOwnExpenseClaims(
  ctx: ServiceContext,
  memberId: string,
  query: OwnExpenseClaimListQuery,
): Promise<Page<ExpenseClaimSummary>> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.EXPENSES_MANAGE);
  return pageOfClaims(ctx, { memberId, ...(query.status ? { status: query.status } : {}) }, query);
}

/** One claim, for its member or an expense manager. */
export async function getExpenseClaim(
  ctx: ServiceContext,
  id: string,
): Promise<ExpenseClaimDetail> {
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.expenseClaim.findUnique({ where: { id }, select: detailSelect });
    if (!row) throw new NotFoundError('Expense claim');
    assertSelfOrPermission(ctx, row.memberId, PERMISSIONS.EXPENSES_MANAGE);
    return toDetail(uow, ctx, row);
  });
}

// --- Manager side ----------------------------------------------------------------------

async function pageOfClaims(
  ctx: ServiceContext,
  where: Prisma.ExpenseClaimWhereInput,
  query: { limit: number; cursor?: string | undefined },
): Promise<Page<ExpenseClaimSummary>> {
  const items = await forTenant(ctx.tenant.id).expenseClaim.findMany({
    where,
    select: summarySelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page.map(toSummary), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function listExpenseClaims(
  ctx: ServiceContext,
  query: ExpenseClaimListQuery,
): Promise<Page<ExpenseClaimSummary>> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const submittedAt: Prisma.DateTimeFilter = {};
  if (query.from) submittedAt.gte = toUtcDay(query.from);
  if (query.to) submittedAt.lt = new Date(toUtcDay(query.to).getTime() + 86_400_000);
  return pageOfClaims(
    ctx,
    {
      ...(query.status ? { status: query.status } : {}),
      ...(query.memberId ? { memberId: query.memberId } : {}),
      ...(query.committeeId ? { committeeId: query.committeeId } : {}),
      ...(query.categoryId ? { lines: { some: { categoryId: query.categoryId } } } : {}),
      ...(query.from || query.to ? { submittedAt } : {}),
    },
    query,
  );
}

export async function approveExpenseClaim(
  ctx: ServiceContext,
  id: string,
  input: ApproveExpenseClaimInput = {},
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertNotClaimant(ctx, claim.memberId);
    assertTransition(claim.status, 'approve');
    // From here the lines, total and payout account are frozen: edits need SUBMITTED/RETURNED.
    await applyTransition(
      uow,
      id,
      'approve',
      { decidedAt: new Date(), decidedById: actorId(ctx.actor), decisionReason: null },
      input.updatedAt,
    );
    await recordAudit(uow, ctx, {
      action: 'expense_claim.approved',
      entityType: 'ExpenseClaim',
      entityId: id,
      after: { number: claim.number, memberId: claim.memberId, totalCents: claim.totalCents },
    });
    await queueClaimEmail(uow, ctx, id, 'expense.approved');
    return loadDetail(uow, ctx, id);
  });
}

async function decideWithReason(
  ctx: ServiceContext,
  id: string,
  action: 'reject' | 'return',
  input: ExpenseClaimReasonInput,
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertNotClaimant(ctx, claim.memberId);
    assertTransition(claim.status, action);
    await applyTransition(uow, id, action, {
      decidedAt: new Date(),
      decidedById: actorId(ctx.actor),
      decisionReason: input.reason,
    });
    await recordAudit(uow, ctx, {
      action: action === 'reject' ? 'expense_claim.rejected' : 'expense_claim.returned',
      entityType: 'ExpenseClaim',
      entityId: id,
      after: { number: claim.number, memberId: claim.memberId, reason: input.reason },
    });
    await queueClaimEmail(
      uow,
      ctx,
      id,
      action === 'reject' ? 'expense.rejected' : 'expense.returned',
    );
    return loadDetail(uow, ctx, id);
  });
}

/** Final refusal; the member is told why. */
export function rejectExpenseClaim(
  ctx: ServiceContext,
  id: string,
  input: ExpenseClaimReasonInput,
): Promise<ExpenseClaimDetail> {
  return decideWithReason(ctx, id, 'reject', input);
}

/** Sends the claim back to the member to fix and resubmit. */
export function returnExpenseClaim(
  ctx: ServiceContext,
  id: string,
  input: ExpenseClaimReasonInput,
): Promise<ExpenseClaimDetail> {
  return decideWithReason(ctx, id, 'return', input);
}

/** Manual payout: the treasurer paid from the bank app. APPROVED -> PAID. */
export async function markExpenseClaimPaid(
  ctx: ServiceContext,
  id: string,
  input: MarkExpenseClaimPaidInput,
): Promise<ExpenseClaimDetail> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  const paidOn = toUtcDay(input.paidOn);
  if (paidOn > tenantToday(ctx)) {
    throw new ValidationError('The payment date cannot be in the future', [
      { path: 'paidOn', message: 'Choose today or an earlier date' },
    ]);
  }
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const claim = await loadClaim(uow, id);
    assertTransition(claim.status, 'markPaid');
    await applyTransition(uow, id, 'markPaid', { paidAt: paidOn, paidVia: 'MANUAL' });
    await recordAudit(uow, ctx, {
      action: 'expense_claim.paid',
      entityType: 'ExpenseClaim',
      entityId: id,
      after: {
        number: claim.number,
        paidOn: day(paidOn),
        via: 'MANUAL',
        totalCents: claim.totalCents,
      },
    });
    await notifyExpenseClaimPaid(uow, ctx, id);
    return loadDetail(uow, ctx, id);
  });
}

// --- Categories -----------------------------------------------------------------------

const DEFAULT_CATEGORIES: Record<'nl' | 'en', string[]> = {
  nl: ['Boodschappen', 'Materiaal', 'Reiskosten', 'Overig'],
  en: ['Groceries', 'Materials', 'Travel', 'Other'],
};

const categorySelect = {
  id: true,
  name: true,
  ledgerCode: true,
  position: true,
  archivedAt: true,
} satisfies Prisma.ExpenseCategorySelect;

function toCategoryView(
  row: Prisma.ExpenseCategoryGetPayload<{ select: typeof categorySelect }>,
): ExpenseCategoryView {
  return {
    id: row.id,
    name: row.name,
    ledgerCode: row.ledgerCode,
    position: row.position,
    archived: row.archivedAt !== null,
  };
}

/** First use: an association without any category gets a few defaults. */
async function ensureDefaultCategories(uow: UnitOfWork, ctx: ServiceContext): Promise<void> {
  await uow.tx
    .$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'expense-categories:' + ctx.tenant.id}))`;
  if ((await uow.tx.expenseCategory.count()) > 0) return;
  const names = DEFAULT_CATEGORIES[ctx.tenant.locale.toLowerCase().startsWith('en') ? 'en' : 'nl'];
  await uow.tx.expenseCategory.createMany({
    data: names.map((name, i) => ({ tenantId: ctx.tenant.id, name, position: i })),
  });
  await recordAudit(uow, ctx, {
    action: 'expense_category.defaults_created',
    entityType: 'ExpenseCategory',
    after: { names },
  });
}

export async function listExpenseCategories(
  ctx: ServiceContext,
  query: Partial<ExpenseCategoryListQuery> = {},
): Promise<ExpenseCategoryView[]> {
  if (!canAny(ctx.actor, [PERMISSIONS.EXPENSES_SUBMIT, PERMISSIONS.EXPENSES_MANAGE])) {
    throw new ForbiddenError(
      `Missing permission: ${PERMISSIONS.EXPENSES_SUBMIT}`,
      'missing_permission',
    );
  }
  const includeArchived = !!query.includeArchived && can(ctx.actor, PERMISSIONS.EXPENSES_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    if ((await uow.tx.expenseCategory.count()) === 0) await ensureDefaultCategories(uow, ctx);
    const rows = await uow.tx.expenseCategory.findMany({
      where: includeArchived ? {} : { archivedAt: null },
      select: categorySelect,
      orderBy: [{ position: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toCategoryView);
  });
}

async function assertUniqueCategoryName(
  uow: UnitOfWork,
  name: string,
  exceptId?: string,
): Promise<void> {
  const clash = await uow.tx.expenseCategory.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      archivedAt: null,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (clash)
    throw new ConflictError(
      'expense_category.duplicate',
      'A category with this name already exists',
    );
}

export async function createExpenseCategory(
  ctx: ServiceContext,
  input: CreateExpenseCategoryInput,
): Promise<ExpenseCategoryView> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    await ensureDefaultCategories(uow, ctx);
    await assertUniqueCategoryName(uow, input.name);
    const last = await uow.tx.expenseCategory.aggregate({ _max: { position: true } });
    const row = await uow.tx.expenseCategory.create({
      data: {
        tenantId: ctx.tenant.id,
        name: input.name,
        ledgerCode: input.ledgerCode ?? null,
        position: input.position ?? (last._max.position ?? -1) + 1,
      },
      select: categorySelect,
    });
    await recordAudit(uow, ctx, {
      action: 'expense_category.created',
      entityType: 'ExpenseCategory',
      entityId: row.id,
      after: { name: row.name, ledgerCode: row.ledgerCode, position: row.position },
    });
    return toCategoryView(row);
  });
}

/** Rename, re-code, re-order, archive (`archived: true`) or restore a category. */
export async function updateExpenseCategory(
  ctx: ServiceContext,
  id: string,
  input: UpdateExpenseCategoryInput,
): Promise<ExpenseCategoryView> {
  assertPermission(ctx, PERMISSIONS.EXPENSES_MANAGE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const current = await uow.tx.expenseCategory.findUnique({
      where: { id },
      select: categorySelect,
    });
    if (!current) throw new NotFoundError('Expense category');
    const willBeActive =
      input.archived === undefined ? current.archivedAt === null : !input.archived;
    if (willBeActive && (input.name !== undefined || current.archivedAt !== null)) {
      await assertUniqueCategoryName(uow, input.name ?? current.name, id);
    }

    const data: Prisma.ExpenseCategoryUpdateInput = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const set = <K extends 'name' | 'ledgerCode' | 'position'>(
      key: K,
      next: (typeof current)[K] | undefined,
    ) => {
      if (next === undefined || next === current[key]) return;
      (data as Record<string, unknown>)[key] = next;
      before[key] = current[key];
      after[key] = next;
    };
    set('name', input.name);
    set('ledgerCode', input.ledgerCode);
    set('position', input.position);
    if (input.archived !== undefined && input.archived !== (current.archivedAt !== null)) {
      data.archivedAt = input.archived ? new Date() : null;
      before.archived = !input.archived;
      after.archived = input.archived;
    }
    if (Object.keys(after).length === 0) return toCategoryView(current);

    const row = await uow.tx.expenseCategory.update({
      where: { id },
      data,
      select: categorySelect,
    });
    await recordAudit(uow, ctx, {
      action:
        after.archived === true
          ? 'expense_category.archived'
          : after.archived === false
            ? 'expense_category.restored'
            : 'expense_category.updated',
      entityType: 'ExpenseCategory',
      entityId: id,
      before,
      after,
    });
    return toCategoryView(row);
  });
}

// --- Attention ------------------------------------------------------------------------

/** Claims waiting for a manager's decision. */
export function countPendingExpenseClaims(tenantId: string): Promise<number> {
  return forTenant(tenantId).expenseClaim.count({ where: { status: 'SUBMITTED' } });
}
