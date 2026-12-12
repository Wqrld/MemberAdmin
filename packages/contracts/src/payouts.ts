import { z } from 'zod';
import { paginationSchema, uuidSchema } from './common';

/**
 * Expense-claim payouts: pain.001 SEPA credit-transfer batches paying approved claims
 * (docs/expense-claims.md). Money is integer cents; only EUR can be paid by SEPA.
 */

export const payoutBatchStatusSchema = z.enum(['CREATED', 'SUBMITTED', 'PROCESSED', 'CANCELLED']);
export type PayoutBatchStatusValue = z.infer<typeof payoutBatchStatusSchema>;

export const payoutItemStatusSchema = z.enum(['PENDING', 'PAID', 'RETURNED']);
export type PayoutItemStatusValue = z.infer<typeof payoutItemStatusSchema>;

/** Body of both `POST /expenses/payouts/preview` and `POST /expenses/payouts`. */
export const createPayoutSchema = z.object({
  /** Requested execution date (the day the bank pays). Today or later. */
  executionDate: z.coerce.date(),
  /** Restrict to these claims (default: every APPROVED claim). */
  claimIds: z.array(uuidSchema).min(1).max(2000).optional(),
});
export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;

export const payoutPreviewSchema = createPayoutSchema;
export type PayoutPreviewInput = CreatePayoutInput;

export const payoutListQuerySchema = paginationSchema.extend({
  status: payoutBatchStatusSchema.optional(),
});
export type PayoutListQuery = z.infer<typeof payoutListQuerySchema>;

export interface PayoutCandidate {
  claimId: string;
  claimNumber: string;
  memberId: string;
  displayName: string;
  description: string;
  accountHolder: string;
  /** `NL91 •••• •••• 00`: the account the claim is paid to. */
  ibanMasked: string;
  amountCents: number;
}

export interface PayoutSkip {
  claimId: string;
  claimNumber: string;
  memberId: string;
  displayName: string;
  reason: 'not_approved' | 'invalid_iban' | 'currency_not_supported';
}

/**
 * Why no file can be produced:
 * - `debtor_not_configured`: association name or IBAN missing in the billing settings
 * - `execution_date_in_past`
 * - `nothing_to_pay`
 */
export type PayoutBlocker = 'debtor_not_configured' | 'execution_date_in_past' | 'nothing_to_pay';

export interface PayoutPreview {
  executionDate: string;
  currency: string;
  itemCount: number;
  totalCents: number;
  /** The association account the money leaves from; null until set in the billing settings. */
  debtor: { name: string; ibanMasked: string; bic: string | null } | null;
  items: PayoutCandidate[];
  skipped: PayoutSkip[];
  blockers: PayoutBlocker[];
}

export interface PayoutBatchView {
  id: string;
  messageId: string;
  /** `PmtInfId` in the file; bank statements refer to it for a batch booking. */
  paymentInfoId: string;
  status: PayoutBatchStatusValue;
  requestedExecutionDate: Date;
  itemCount: number;
  totalCents: number;
  currency: string;
  pendingCount: number;
  paidCount: number;
  returnedCount: number;
  submittedAt: Date | null;
  processedAt: Date | null;
  cancelledAt: Date | null;
  createdAt: Date;
}

export interface PayoutItemView {
  id: string;
  claimId: string;
  claimNumber: string;
  member: { id: string; displayName: string } | null;
  creditorName: string;
  creditorIbanMasked: string;
  amountCents: number;
  endToEndId: string;
  remittance: string;
  status: PayoutItemStatusValue;
  returnReason: string | null;
}

export interface PayoutBatchDetail extends PayoutBatchView {
  items: PayoutItemView[];
}
