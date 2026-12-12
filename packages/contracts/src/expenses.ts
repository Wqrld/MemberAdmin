import { z } from 'zod';
import { ibanSchema } from './iban';
import { paginationSchema, queryBooleanSchema, uuidSchema } from './common';
import type { PayoutBatchStatusValue, PayoutItemStatusValue } from './payouts';

/**
 * Expense claims (declaraties): a member asks to be reimbursed for money spent
 * on behalf of the association. See docs/expense-claims.md for the flows.
 */

export const expenseClaimStatusSchema = z.enum([
  'SUBMITTED',
  /** Sent back by a manager; the member may edit and resubmit. */
  'RETURNED',
  'APPROVED',
  'REJECTED',
  'WITHDRAWN',
  /** In a payout batch that has not been confirmed yet. */
  'PAYING',
  'PAID',
]);
export type ExpenseClaimStatus = z.infer<typeof expenseClaimStatusSchema>;

export const expensePayoutMethodSchema = z.enum(['BATCH', 'MANUAL']);
export type ExpensePayoutMethod = z.infer<typeof expensePayoutMethodSchema>;

/**
 * Which statuses each claim action starts from, and where it leads. The service
 * enforces this; the SPA uses it to decide which buttons to show. Moves into
 * and out of PAYING belong to payout batches and are not listed here.
 */
export const EXPENSE_CLAIM_TRANSITIONS = {
  /** Member edits the claim; the status stays as it is. */
  update: { from: ['SUBMITTED', 'RETURNED'], to: null },
  withdraw: { from: ['SUBMITTED', 'RETURNED'], to: 'WITHDRAWN' },
  resubmit: { from: ['RETURNED'], to: 'SUBMITTED' },
  approve: { from: ['SUBMITTED'], to: 'APPROVED' },
  reject: { from: ['SUBMITTED'], to: 'REJECTED' },
  return: { from: ['SUBMITTED'], to: 'RETURNED' },
  markPaid: { from: ['APPROVED'], to: 'PAID' },
} as const satisfies Record<
  string,
  { from: readonly ExpenseClaimStatus[]; to: ExpenseClaimStatus | null }
>;
export type ExpenseClaimAction = keyof typeof EXPENSE_CLAIM_TRANSITIONS;

export function expenseClaimActionAllowed(
  status: ExpenseClaimStatus,
  action: ExpenseClaimAction,
): boolean {
  return (EXPENSE_CLAIM_TRANSITIONS[action].from as readonly ExpenseClaimStatus[]).includes(status);
}

// --- Claims: input -----------------------------------------------------------------

export const expenseClaimLineInputSchema = z.object({
  /** Purchase date; not in the future. */
  spentOn: z.coerce.date(),
  description: z.string().trim().min(1).max(300),
  categoryId: uuidSchema,
  amountCents: z.number().int().min(1).max(100_000_00),
  /** A file uploaded via `/files` with purpose RECEIPT. */
  receiptFileId: uuidSchema,
});
export type ExpenseClaimLineInput = z.infer<typeof expenseClaimLineInputSchema>;

const claimFields = {
  description: z.string().trim().min(1).max(300),
  /** A committee the member belongs to (managers may pick any). */
  committeeId: uuidSchema.nullish(),
  activityId: uuidSchema.nullish(),
  lines: z.array(expenseClaimLineInputSchema).min(1).max(50),
  /** Payout account. Defaults to the IBAN on the member's profile. */
  iban: ibanSchema.optional(),
  /** Defaults to the profile's account holder, then the member's name. */
  accountHolder: z.string().trim().min(1).max(200).optional(),
  /** Also store `iban` / `accountHolder` on the member's profile. */
  saveIbanToProfile: z.boolean().default(false),
};

export const createExpenseClaimSchema = z.object(claimFields);
export type CreateExpenseClaimInput = z.infer<typeof createExpenseClaimSchema>;

/** Every field optional; `lines`, when given, replaces all lines. */
export const updateExpenseClaimSchema = z.object({
  description: claimFields.description.optional(),
  committeeId: claimFields.committeeId,
  activityId: claimFields.activityId,
  lines: claimFields.lines.optional(),
  iban: claimFields.iban,
  accountHolder: claimFields.accountHolder,
  saveIbanToProfile: claimFields.saveIbanToProfile,
});
export type UpdateExpenseClaimInput = z.infer<typeof updateExpenseClaimSchema>;

// --- Claims: queries and decisions ------------------------------------------------

export const ownExpenseClaimListQuerySchema = paginationSchema.extend({
  status: expenseClaimStatusSchema.optional(),
});
export type OwnExpenseClaimListQuery = z.infer<typeof ownExpenseClaimListQuerySchema>;

export const expenseClaimListQuerySchema = paginationSchema.extend({
  status: expenseClaimStatusSchema.optional(),
  memberId: uuidSchema.optional(),
  committeeId: uuidSchema.optional(),
  /** Claims with at least one line in this category. */
  categoryId: uuidSchema.optional(),
  /** Submission date range, whole days, both ends inclusive. */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type ExpenseClaimListQuery = z.infer<typeof expenseClaimListQuerySchema>;

export const approveExpenseClaimSchema = z.object({
  /**
   * Optional optimistic check: the `updatedAt` the manager reviewed. When the
   * member changed the claim since, approval is refused with a 409.
   */
  updatedAt: z.coerce.date().optional(),
});
export type ApproveExpenseClaimInput = z.infer<typeof approveExpenseClaimSchema>;

/** Rejecting (final) and sending back both need a reason the member gets to see. */
export const expenseClaimReasonSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
export type ExpenseClaimReasonInput = z.infer<typeof expenseClaimReasonSchema>;

export const markExpenseClaimPaidSchema = z.object({
  /** The day the money was transferred; not in the future. */
  paidOn: z.coerce.date(),
});
export type MarkExpenseClaimPaidInput = z.infer<typeof markExpenseClaimPaidSchema>;

// --- Categories -------------------------------------------------------------------------

export const expenseCategoryListQuerySchema = z.object({
  /** Managers only; ignored for members. */
  includeArchived: queryBooleanSchema.default(false),
});
export type ExpenseCategoryListQuery = z.infer<typeof expenseCategoryListQuerySchema>;

export const createExpenseCategorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  ledgerCode: z.preprocess(
    (value) => (value === '' ? null : value),
    z.string().trim().max(20).nullish(),
  ),
  position: z.number().int().min(0).max(10_000).optional(),
});
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;

export const updateExpenseCategorySchema = createExpenseCategorySchema.partial().extend({
  /** true archives (hidden from members, kept on old claims); false restores. */
  archived: z.boolean().optional(),
});
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;

// --- Views ---------------------------------------------------------------------------

export interface ExpenseCategoryView {
  id: string;
  name: string;
  ledgerCode: string | null;
  position: number;
  archived: boolean;
}

export interface ExpenseReceiptView {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  /** Short-lived signed download link. */
  url: string;
}

export interface ExpenseClaimLineView {
  id: string;
  position: number;
  /** YYYY-MM-DD */
  spentOn: string;
  description: string;
  categoryId: string;
  categoryName: string;
  ledgerCode: string | null;
  amountCents: number;
  receipt: ExpenseReceiptView;
}

/** List row. Never carries a full IBAN. */
export interface ExpenseClaimSummary {
  id: string;
  number: string;
  memberId: string;
  memberName: string;
  status: ExpenseClaimStatus;
  description: string;
  committeeId: string | null;
  committeeName: string | null;
  activityId: string | null;
  activityTitle: string | null;
  totalCents: number;
  currency: string;
  lineCount: number;
  payoutIbanMasked: string;
  payoutAccountHolder: string;
  submittedAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  /** ISO timestamp; a manual payment is recorded at midnight UTC of the day given. */
  paidAt: string | null;
  paidVia: ExpensePayoutMethod | null;
  createdAt: string;
  updatedAt: string;
}

/** The payout batch transfer that (last) carried this claim. */
export interface ExpenseClaimPayoutRef {
  batchId: string;
  /** The batch's SEPA message id, e.g. PAY-2026-0003. */
  messageId: string;
  status: PayoutBatchStatusValue;
  itemStatus: PayoutItemStatusValue;
  /** Why the transfer came back (`batch_cancelled` when the batch was cancelled). */
  returnReason: string | null;
  /** When the claim was put in the batch (ISO). */
  addedAt: string;
  /** YYYY-MM-DD */
  requestedExecutionDate: string;
}

/** What happened to a claim, built from the audit trail. */
export type ExpenseClaimHistoryEvent =
  | 'submitted'
  | 'updated'
  | 'returned'
  | 'resubmitted'
  | 'approved'
  | 'rejected'
  | 'withdrawn'
  /** Put in a payout batch (status PAYING). */
  | 'payout_started'
  | 'paid'
  /** The bank sent the transfer back; the claim is APPROVED again. */
  | 'payout_returned'
  /** The batch was cancelled before payment; the claim is APPROVED again. */
  | 'payout_cancelled';

export interface ExpenseClaimHistoryEntry {
  id: string;
  event: ExpenseClaimHistoryEvent;
  /** ISO timestamp of the event. */
  at: string;
  /** Who acted, relative to the claim: the claimant themself, someone else, or the system. */
  actor: 'claimant' | 'manager' | 'system';
  /**
   * Name of whoever acted. Members viewing their own claim get null for anyone
   * but themselves; member-facing copy speaks of "the treasurer" instead.
   */
  actorName: string | null;
  /** Return or rejection reason, or why the bank returned a transfer. */
  reason: string | null;
  /** For `paid`. */
  paidVia: ExpensePayoutMethod | null;
  /** For `paid`: the day the money left (YYYY-MM-DD). */
  paidOn: string | null;
  /** For payout events. */
  batchId: string | null;
  messageId: string | null;
}

/** One claim for its member or an expense manager (the only people who can open it). */
export interface ExpenseClaimDetail extends ExpenseClaimSummary {
  payoutIban: string;
  decidedById: string | null;
  decidedByName: string | null;
  lines: ExpenseClaimLineView[];
  /** Latest payout batch transfer for this claim, if it was ever in one. */
  payout: ExpenseClaimPayoutRef | null;
  /** Oldest first. */
  history: ExpenseClaimHistoryEntry[];
}
