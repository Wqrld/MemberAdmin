import { z } from 'zod';
import { emailSchema, paginationSchema, uuidSchema } from './common';

/**
 * Board and trust: invitations, board handover, full data export, the
 * processing agreement, own sessions and calendar subscriptions, and the
 * admin "needs attention" counters.
 */

// --- invites -----------------------------------------------------------------

export const inviteStatusSchema = z.enum(['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED']);
export type InviteStatus = z.infer<typeof inviteStatusSchema>;

export const createInviteSchema = z.object({
  email: emailSchema,
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  roleIds: z.array(uuidSchema).min(1).max(10),
  /** Days the link stays valid. */
  expiresInDays: z.number().int().min(1).max(60).default(14),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const inviteListQuerySchema = paginationSchema.extend({
  status: inviteStatusSchema.optional(),
});
export type InviteListQuery = z.infer<typeof inviteListQuerySchema>;

export interface InviteView {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  roleIds: string[];
  roleNames: string[];
  status: InviteStatus;
  handoverId: string | null;
  invitedById: string | null;
  /** Display name of the inviter (null when unknown or the system). */
  invitedByName: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** Public: what the invitee sees before accepting. */
export interface InvitePreview {
  associationName: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  roleNames: string[];
  expiresAt: string;
  /** True when a member with this email already exists (the roles are linked to it). */
  existingMember: boolean;
}

export const inviteTokenParamSchema = z.object({ token: z.string().min(20).max(200) });

/**
 * Unsubscribe tokens are signed payloads (tenant id, address, message id), so they grow
 * with the address and are far longer than a random invite token.
 */
export const unsubscribeTokenParamSchema = z.object({ token: z.string().min(20).max(1000) });

export const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  /** Needed for a new member; ignored when the email already belongs to one. */
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

// --- handover ----------------------------------------------------------------

export const handoverModeSchema = z.enum(['IMMEDIATE', 'ON_ACCEPTANCE', 'AT_DATE']);

/**
 * One call to swap the board:
 * - `incoming` people are invited with their roles (existing members are
 *   invited too, the roles are linked when they accept);
 * - `outgoing.roleIds` are taken away from `outgoing.memberIds` according to
 *   `mode`: IMMEDIATE (now), ON_ACCEPTANCE (when every incoming invite has been
 *   accepted), AT_DATE (`effectiveAt`; the grants simply expire then).
 */
export const createHandoverSchema = z
  .object({
    incoming: z
      .array(
        z.object({
          email: emailSchema,
          firstName: z.string().trim().max(100).optional(),
          lastName: z.string().trim().max(100).optional(),
          roleIds: z.array(uuidSchema).min(1).max(10),
        }),
      )
      .min(1)
      .max(30),
    outgoing: z.object({
      memberIds: z.array(uuidSchema).min(1).max(50),
      roleIds: z.array(uuidSchema).min(1).max(10),
    }),
    mode: handoverModeSchema.default('ON_ACCEPTANCE'),
    effectiveAt: z.coerce.date().optional(),
    note: z.string().trim().max(500).optional(),
    expiresInDays: z.number().int().min(1).max(60).default(14),
  })
  .refine((v) => v.mode !== 'AT_DATE' || v.effectiveAt, {
    message: 'effectiveAt is required for AT_DATE',
    path: ['effectiveAt'],
  });
export type CreateHandoverInput = z.infer<typeof createHandoverSchema>;

export interface HandoverView {
  id: string;
  mode: z.infer<typeof handoverModeSchema>;
  status: 'PENDING' | 'COMPLETED' | 'CANCELLED';
  effectiveAt: string | null;
  note: string | null;
  outgoingMemberIds: string[];
  /** Same members as `outgoingMemberIds`, with names (null if the member no longer exists). */
  outgoingMembers: Array<{ id: string; displayName: string | null }>;
  outgoingRoleIds: string[];
  invites: InviteView[];
  createdAt: string;
  completedAt: string | null;
}

// --- full export -------------------------------------------------------------

export const FULL_EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export const fullExportParamsSchema = z.object({
  /** `csv`: one CSV per entity. `xlsx`: one workbook, one sheet per entity. */
  format: z.enum(FULL_EXPORT_FORMATS).default('csv'),
});

// --- processing agreement ------------------------------------------------------

export const dpaQuerySchema = z.object({ locale: z.enum(['en', 'nl']).optional() });

export interface DpaSection {
  heading: string;
  body: string;
}

export interface DpaText {
  version: string;
  locale: 'en' | 'nl';
  title: string;
  effectiveFrom: string;
  sections: DpaSection[];
}

export interface DpaSignatureView {
  id: string;
  version: string;
  signerName: string;
  signerTitle: string | null;
  signedAt: string;
  ipAddress: string | null;
  /** Authenticated download of the signed PDF. */
  pdfUrl: string;
}

export interface DpaStatus {
  currentVersion: string;
  text: DpaText;
  /** True when the current version has been signed. */
  signed: boolean;
  signature: DpaSignatureView | null;
  /** Earlier versions this association signed. */
  history: DpaSignatureView[];
}

export const signDpaSchema = z.object({
  version: z.string().min(1).max(20),
  signerName: z.string().trim().min(2).max(200),
  signerTitle: z.string().trim().max(200).optional(),
  accept: z.literal(true),
});
export type SignDpaInput = z.infer<typeof signDpaSchema>;

// --- own sessions / calendar -----------------------------------------------------

export interface SessionView {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
  mfaSatisfied: boolean;
}

export type CalendarLinkScope = 'mine' | 'all';

export interface CalendarLinkView {
  url: string;
  lastAccessedAt: string | null;
}

/** A member's two calendar links: their own signups, and every published activity. */
export interface CalendarLinksView {
  mine: CalendarLinkView;
  all: CalendarLinkView;
}

// --- needs attention ---------------------------------------------------------------

/** Keys are present only when the caller may act on that queue. */
export interface AttentionCounts {
  pendingApplications?: number;
  pendingResignations?: number;
  overdueInvoices?: number;
  unmatchedBankLines?: number;
  draftActivities?: number;
  openCollections?: number;
  /** Members the job made INACTIVE for unpaid dues and who have not paid since. */
  autoDeactivated?: number;
  /** Expense claims waiting for a decision (module `expenses`, `expenses:manage`). */
  pendingExpenseClaims?: number;
  /** Sum of the counts above. */
  total: number;
}
