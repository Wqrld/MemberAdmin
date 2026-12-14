import { z } from 'zod';
import { emailSchema, paginationSchema } from './common';

/**
 * Email: merge variables, editable system templates, suppression list and the
 * provider webhook. Placeholder syntax: `{{first_name}}`,
 * `{{#if open_amount}}...{{else}}...{{/if}}` (see docs/email.md).
 */

export interface MergeVariable {
  name: string;
  description: string;
  example: string;
}

/** Variables available in campaign subject and body. */
export const CAMPAIGN_VARIABLES: MergeVariable[] = [
  { name: 'first_name', description: 'First name (or preferred name)', example: 'Anna' },
  { name: 'last_name', description: 'Last name including prefix', example: 'de Vries' },
  { name: 'full_name', description: 'Full display name', example: 'Anna de Vries' },
  { name: 'email', description: 'Email address of the recipient', example: 'anna@example.org' },
  { name: 'association_name', description: 'Name of the association', example: 'U.S.V. Demo' },
  {
    name: 'open_amount',
    description: "Total of the recipient's open invoices, formatted (empty when nothing is open)",
    example: '€ 45,00',
  },
  { name: 'open_invoice_count', description: 'Number of open invoices', example: '2' },
  {
    name: 'portal_url',
    description: 'Address of the member portal',
    example: 'https://demo.example.org',
  },
  {
    name: 'unsubscribe_url',
    description: 'Personal unsubscribe link (added to the footer automatically)',
    example: 'https://demo.example.org/api/email/unsubscribe/...',
  },
];

export const templateLocaleSchema = z.enum(['en', 'nl']);
export type TemplateLocaleValue = z.infer<typeof templateLocaleSchema>;

export const emailTemplateKeyParamSchema = z.object({ key: z.string().min(1).max(80) });

export const putEmailTemplateSchema = z.object({
  locale: templateLocaleSchema,
  subject: z.string().trim().min(1).max(300),
  heading: z.string().trim().max(300).nullish(),
  bodyHtml: z.string().trim().min(1).max(200_000),
});
export type PutEmailTemplateInput = z.infer<typeof putEmailTemplateSchema>;

export const deleteEmailTemplateQuerySchema = z.object({ locale: templateLocaleSchema.optional() });

export const previewEmailTemplateSchema = z.object({
  locale: templateLocaleSchema,
  /** Unsaved draft; omitted fields fall back to what is currently in force. */
  subject: z.string().max(300).optional(),
  heading: z.string().max(300).nullish(),
  bodyHtml: z.string().max(200_000).optional(),
});

export interface EmailTemplateText {
  subject: string;
  heading: string;
  bodyHtml: string;
}

export interface EmailTemplateLocaleView {
  default: EmailTemplateText;
  override: (EmailTemplateText & { updatedAt: string }) | null;
}

export interface EmailTemplateView {
  key: string;
  name: string;
  description: string;
  /** Variables specific to this template, plus the global ones. */
  variables: Array<{ name: string; description: string }>;
  locales: Record<'en' | 'nl', EmailTemplateLocaleView>;
}

export interface EmailTemplatePreview {
  subject: string;
  html: string;
}

// --- suppression list --------------------------------------------------------

export const suppressionReasonSchema = z.enum(['UNSUBSCRIBED', 'BOUNCED', 'COMPLAINED', 'MANUAL']);

export const suppressionListQuerySchema = paginationSchema.extend({
  reason: suppressionReasonSchema.optional(),
  q: z.string().trim().max(100).optional(),
});
export type SuppressionListQuery = z.infer<typeof suppressionListQuerySchema>;

export const addSuppressionSchema = z.object({
  email: emailSchema,
  detail: z.string().trim().max(500).optional(),
});

export interface SuppressionView {
  id: string;
  email: string;
  reason: z.infer<typeof suppressionReasonSchema>;
  source: string | null;
  detail: string | null;
  createdAt: string;
}

// --- provider webhook --------------------------------------------------------

/**
 * Provider-agnostic delivery event. A thin adapter in front of the real
 * provider (SES, Postmark, Mailgun, ...) maps its payload to this shape.
 * Identify the mail by `providerMessageId` (the id our send returned), or by
 * `tenantSlug` + `email` when the provider cannot echo it.
 */
export const emailEventSchema = z
  .object({
    type: z.enum(['delivered', 'bounce', 'complaint']),
    providerMessageId: z.string().max(200).optional(),
    tenantSlug: z.string().max(63).optional(),
    email: emailSchema.optional(),
    /** Bounces: hard (permanent, default) suppress the address, soft ones are only recorded. */
    permanent: z.boolean().default(true),
    reason: z.string().max(500).optional(),
    occurredAt: z.coerce.date().optional(),
  })
  .refine((e) => e.providerMessageId || (e.tenantSlug && e.email), {
    message: 'Provide providerMessageId, or tenantSlug and email',
  });

export const emailEventsSchema = z.object({ events: z.array(emailEventSchema).min(1).max(500) });
export type EmailEventsInput = z.infer<typeof emailEventsSchema>;
