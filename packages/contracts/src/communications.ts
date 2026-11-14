import { z } from 'zod';
import { paginationSchema, uuidSchema } from './common';
import { memberFilterSchema } from './member-filter';
import { memberStatusSchema } from './members';

/**
 * WYSIWYG announcements / newsletters. The board composes a campaign, picks an
 * audience, and either sends it now or schedules it. Sending resolves the
 * audience to concrete `email_messages` rows inside one transaction, so a
 * campaign's recipient count is exact and a partial send cannot happen.
 */

export const campaignStatusSchema = z.enum(['DRAFT', 'SCHEDULED', 'SENDING', 'SENT', 'FAILED']);

export const campaignAudienceSchema = z
  .object({
    statuses: z.array(memberStatusSchema).optional(),
    groupIds: z.array(uuidSchema).optional(),
    committeeIds: z.array(uuidSchema).optional(),
    /** Explicit allow-list of member ids (e.g. a test send). */
    memberIds: z.array(uuidSchema).optional(),
    /**
     * Member filter (same language as the register, see docs/filter-language.md).
     * AND-ed with the status / group / committee selectors. Ignored when
     * `memberIds` is given.
     */
    filter: memberFilterSchema.optional(),
    /** A saved filter, resolved when the campaign is sent (so it stays current). */
    savedFilterId: uuidSchema.optional(),
  })
  .default({});
export type CampaignAudienceInput = z.infer<typeof campaignAudienceSchema>;

export const createCampaignSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  bodyHtml: z.string().min(1).max(500_000),
  bodyText: z.string().max(500_000).nullish(),
  audience: campaignAudienceSchema,
  attachmentFileIds: z.array(uuidSchema).max(10).default([]),
  /** Where replies go; null/omitted = the association's contact address. */
  replyTo: z.string().trim().toLowerCase().email().max(320).nullish(),
  scheduledAt: z.coerce.date().nullish(),
});
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;

export const updateCampaignSchema = z
  .object({
    subject: z.string().trim().min(1).max(300).optional(),
    bodyHtml: z.string().min(1).max(500_000).optional(),
    bodyText: z.string().max(500_000).nullish(),
    audience: campaignAudienceSchema.optional(),
    attachmentFileIds: z.array(uuidSchema).max(10).optional(),
    replyTo: z.string().trim().toLowerCase().email().max(320).nullish(),
    scheduledAt: z.coerce.date().nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

export const campaignListQuerySchema = paginationSchema.extend({
  status: campaignStatusSchema.optional(),
});
export type CampaignListQuery = z.infer<typeof campaignListQuerySchema>;

export interface CampaignView {
  id: string;
  subject: string;
  status: string;
  recipientCount: number;
  scheduledAt: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const campaignPreviewSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  bodyHtml: z.string().min(1).max(500_000),
  audience: campaignAudienceSchema,
  /** Render the preview as this member sees it (default: the first recipient). */
  memberId: uuidSchema.optional(),
});
export type CampaignPreviewInput = z.infer<typeof campaignPreviewSchema>;

/** Matched members who did not get the mail: no newsletter consent, on the suppression list, or no usable address. */
export interface CampaignExcluded {
  noNewsletterConsent: number;
  suppressed: number;
  noEmail: number;
}

export interface CampaignPreview {
  recipientCount: number;
  /** A few sample recipients, masked, for the board to sanity-check. */
  sampleRecipients: string[];
  /** Matched members who will not get this mail, and why. */
  excluded?: CampaignExcluded;
  /** Placeholders in the subject/body that are not in the variable list (they render empty). */
  unknownVariables?: string[];
  /** The mail as one recipient would receive it (see `memberId` on the request). */
  rendered?: { memberId: string; toEmail: string; subject: string; html: string };
}

export interface CampaignAttachment {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
}

/** `GET /api/campaigns/:id`: everything needed to reopen a draft in the editor. */
export interface CampaignDetail extends CampaignView {
  bodyHtml: string;
  bodyText: string | null;
  audience: CampaignAudienceInput;
  attachmentFileIds: string[];
  attachments: CampaignAttachment[];
  /** The campaign's own Reply-To; null = the association's contact address (`defaultReplyTo`). */
  replyTo: string | null;
  defaultReplyTo: string | null;
  /** When the last message reached a final state. */
  completedAt: string | null;
  /** Messages by delivery status (after sending). */
  stats: Record<string, number>;
  /** Persisted when the campaign was sent; null for campaigns that have not been sent (or were sent before this was tracked). */
  excluded: CampaignExcluded | null;
}

/** `GET /api/campaigns/variables`: merge variables plus the defaults the editor shows. */
export interface CampaignComposerInfo {
  items: Array<{ name: string; description: string; example?: string }>;
  /** The association's contact address, used as Reply-To when a campaign sets none. */
  defaultReplyTo: string | null;
  /** Combined size limit for attachments, in bytes. */
  maxAttachmentBytes: number;
}

/** `POST /api/campaigns/:id/test`: send the saved campaign to yourself or a few members. */
export const campaignTestSendSchema = z.object({
  /** Defaults to the caller's own address. Each must belong to a member of this association. */
  emails: z.array(z.string().trim().toLowerCase().email()).min(1).max(5).optional(),
});
export type CampaignTestSendInput = z.infer<typeof campaignTestSendSchema>;

export const campaignMessageStatusSchema = z.enum([
  'QUEUED',
  'SENT',
  'DELIVERED',
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
  'SKIPPED',
]);

export const campaignMessagesQuerySchema = paginationSchema.extend({
  status: campaignMessageStatusSchema.optional(),
  q: z.string().trim().max(200).optional(),
});
export type CampaignMessagesQuery = z.infer<typeof campaignMessagesQuerySchema>;

/** One recipient of a sent campaign, for the delivery log. */
export interface CampaignMessageView {
  id: string;
  memberId: string | null;
  memberName: string | null;
  toEmail: string;
  status: z.infer<typeof campaignMessageStatusSchema>;
  /** Why it failed, bounced or was skipped (provider text or a short code). */
  error: string | null;
  sentAt: string | null;
}

/** Result of sending; `CampaignView` plus how many matched members were left out. */
export interface CampaignSendResult extends CampaignView {
  excluded: CampaignExcluded;
}

/** Body of the bulk action `{ kind: "email" }`: a one-off campaign to the selection. */
export const bulkEmailActionSchema = z.object({
  subject: z.string().trim().min(1).max(300),
  bodyHtml: z.string().min(1).max(500_000),
  bodyText: z.string().max(500_000).nullish(),
});
export type BulkEmailAction = z.infer<typeof bulkEmailActionSchema>;
