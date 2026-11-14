import { z } from 'zod';
import { paginationSchema, uuidSchema } from './common';

export const resignationStatusSchema = z.enum([
  'PENDING',
  /** Approved with an effective date in the future; applied by a daily job. */
  'APPROVED',
  /** Status change has been applied. */
  'APPLIED',
  'REJECTED',
  'WITHDRAWN',
]);
export type ResignationStatus = z.infer<typeof resignationStatusSchema>;

export const createResignationSchema = z.object({
  desiredEndDate: z.coerce.date(),
  reason: z.string().trim().max(1000).optional(),
});
export type CreateResignationInput = z.infer<typeof createResignationSchema>;

export const resignationDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  /** Overrides the member's desired end date. */
  effectiveAt: z.coerce.date().optional(),
  note: z.string().trim().max(1000).optional(),
});
export type ResignationDecisionInput = z.infer<typeof resignationDecisionSchema>;

export const resignationListQuerySchema = paginationSchema.extend({
  status: resignationStatusSchema.optional(),
  memberId: uuidSchema.optional(),
});
export type ResignationListQuery = z.infer<typeof resignationListQuerySchema>;

export interface ResignationView {
  id: string;
  memberId: string;
  memberName: string;
  status: ResignationStatus;
  desiredEndDate: string;
  reason: string | null;
  effectiveAt: string | null;
  decidedById: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliedAt: string | null;
  createdAt: string;
}
