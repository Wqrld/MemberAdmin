import { z } from 'zod';
import { uuidSchema } from './common';
import { exactlyOneSelector, memberSelectionShape } from './member-filter';
import { memberStatusSchema } from './member-status';

/**
 * Bulk actions over a member selection (`POST /api/members/bulk`).
 *
 * `email` (body: `bulkEmailActionSchema`) creates and sends a one-off campaign;
 * `invoice` (body: `bulkInvoiceActionSchema`) raises one invoice per member.
 */
export const bulkActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('change_status'),
    status: memberStatusSchema,
    /** When the change took effect; defaults to now. Recorded in the status history. */
    effectiveAt: z.coerce.date().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({ kind: z.literal('add_to_group'), groupId: uuidSchema }),
  z.object({ kind: z.literal('remove_from_group'), groupId: uuidSchema }),
  /** Enqueues a members export of the selection. */
  z.object({ kind: z.literal('export') }),
  z.object({ kind: z.literal('trash'), reason: z.string().trim().max(500).optional() }),
  z.object({ kind: z.literal('email') }).passthrough(),
  z.object({ kind: z.literal('invoice') }).passthrough(),
]);
export type BulkAction = z.infer<typeof bulkActionSchema>;
export type BulkActionKind = BulkAction['kind'];

export const bulkRequestSchema = z
  .object({
    ...memberSelectionShape,
    action: bulkActionSchema,
    /** Report what would happen without changing anything. */
    dryRun: z.boolean().default(false),
  })
  .refine(exactlyOneSelector, { message: 'Provide exactly one of ids, filter or savedFilterId' });
export type BulkRequest = z.infer<typeof bulkRequestSchema>;

export const BULK_MAX_MEMBERS = 2000;

export interface BulkResult {
  action: BulkActionKind;
  dryRun: boolean;
  /** Members the selection resolved to. */
  matched: number;
  /** Members the action changed (or would change on a dry run). */
  affected: number;
  skippedCount: number;
  /** First 200 skipped members with the reason (`unchanged`, `invalid_transition`, …). */
  skipped: Array<{ memberId: string; reason: string; detail?: string; displayName?: string }>;
  /** Set for the `export` action. */
  exportJobId?: string;
  /** Set for the `email` action: the one-off campaign that was created and sent. */
  campaignId?: string;
}
