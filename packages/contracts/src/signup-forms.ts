import { z } from 'zod';
import { slugSchema, uuidSchema } from './common';
import type { RefundStatusName } from './billing';
import { consentPurposeSchema } from './consents';

export const signupFormConsentSchema = z.object({
  purpose: consentPurposeSchema,
  /** The checkbox text shown to the applicant; stored with each consent given. */
  label: z.string().trim().min(1).max(500),
  required: z.boolean().default(false),
  /** Bump when the label changes materially. */
  textVersion: z.string().trim().max(40).optional(),
});
export type SignupFormConsent = z.infer<typeof signupFormConsentSchema>;

/** An origin (scheme + host[:port]) allowed to embed the form in an iframe. */
const embedOriginSchema = z
  .string()
  .trim()
  .max(200)
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.hostname === 'localhost') && u.origin === v;
    } catch {
      return false;
    }
  }, 'Must be an origin like https://www.example.nl');

export const createSignupFormSchema = z.object({
  /** URL segment: `/join/<slug>`. Unique per association. */
  slug: slugSchema,
  title: z.string().trim().min(1).max(150),
  introText: z.string().trim().max(5000).nullish(),
  /** Membership type this form signs people up for. */
  tierId: uuidSchema.nullish(),
  /** Custom fields asked on this form, in order. */
  customFieldIds: z.array(uuidSchema).max(50).default([]),
  consents: z.array(signupFormConsentSchema).max(10).default([]),
  /** null follows the tier and association setting. */
  requiresApproval: z.boolean().nullish(),
  /** Ask for payment right after signing up (pay link for the first invoice; iDEAL via Mollie). */
  paymentOnSignup: z.boolean().default(false),
  /** Ask for a SEPA mandate right after signing up (IBAN + SEPA authorisation; becomes an active mandate on approval). */
  mandateOnSignup: z.boolean().default(false),
  /** Origins that may embed the form; empty means the association's own site only. */
  embedAllowedOrigins: z.array(embedOriginSchema).max(10).default([]),
  active: z.boolean().default(true),
});
export type CreateSignupFormInput = z.infer<typeof createSignupFormSchema>;

export const updateSignupFormSchema = createSignupFormSchema.partial();
export type UpdateSignupFormInput = z.infer<typeof updateSignupFormSchema>;

export interface SignupFormView {
  id: string;
  slug: string;
  title: string;
  introText: string | null;
  tierId: string | null;
  customFieldIds: string[];
  consents: SignupFormConsent[];
  requiresApproval: boolean | null;
  paymentOnSignup: boolean;
  mandateOnSignup: boolean;
  /** Billing settings have a creditor ID, so a mandate section can be shown; false = it is hidden. */
  creditorReady: boolean;
  embedAllowedOrigins: string[];
  active: boolean;
  /** Submissions dropped by the spam protection (honeypot, token, proof-of-work, per-email limits). */
  blockedCount: number;
  lastBlockedAt: string | null;
  /** `https://<tenant>.<ROOT_DOMAIN>/join/<slug>` */
  shareUrl: string;
  /** Ready-to-paste iframe for the association's own website. */
  embedSnippet: string;
  /** Value for the `Content-Security-Policy: frame-ancestors` header on `/join/<slug>`. */
  frameAncestors: string;
  createdAt: string;
  updatedAt: string;
}

/** What the anonymous sign-up page needs; nothing internal. */
export interface PublicSignupForm {
  slug: string;
  title: string;
  introText: string | null;
  associationName: string;
  tier: {
    id: string;
    name: string;
    description: string | null;
    priceCents: number;
    currency: string;
    billingInterval: string;
  } | null;
  fields: Array<{
    id: string;
    key: string;
    label: string;
    type: string;
    options: string[];
    required: boolean;
  }>;
  consents: SignupFormConsent[];
  paymentOnSignup: boolean;
  mandateOnSignup: boolean;
  /** The mandate section to render; null when not asked for or no creditor ID is configured. */
  mandate: { creditorName: string; creditorId: string; consentText: string } | null;
  frameAncestors: string;
}

// --- Payment on sign-up (iDEAL at submit) ------------------------------------------------------------

export const signupPaymentTokenParamSchema = z.object({ token: z.string().min(16).max(64) });

export const signupPaymentStatusSchema = z.enum(['PENDING', 'PAID', 'FAILED']);
export type SignupPaymentStatus = z.infer<typeof signupPaymentStatusSchema>;

/** What the anonymous `/join/submitted` page learns with its payment token. */
export interface SignupPaymentInfo {
  association: string;
  status: SignupPaymentStatus;
  amountCents: number;
  currency: string;
  /** The application was rejected: no point in paying again. */
  closed: boolean;
}

/** Payment of an applicant, as the board sees it in the approval queue. */
export interface ApplicationPaymentView {
  memberId: string;
  paymentId: string;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  amountCents: number;
  currency: string;
  paidAt: Date | null;
  /** Applicant was rejected, the money was received and has not gone back yet. */
  refundNeeded: boolean;
  /** Newest refund's real status (Mollie), null when none was requested. */
  refundStatus: RefundStatusName | null;
  decision: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
}

export const refundApplicationPaymentSchema = z.object({
  /** The money was returned outside Mollie (bank transfer): only record it. */
  manual: z.boolean().default(false),
});

// --- Spam protection ---------------------------------------------------------------------------------

/** What the form sends with `POST /api/members/signup`. */
export const signupProofSchema = z.object({
  token: z.string().min(10).max(1000),
  number: z.number().int().min(0).max(10_000_000),
  /** Honeypot: visually hidden input, empty for humans. */
  website: z.string().max(500).optional(),
});
export type SignupProofInput = z.infer<typeof signupProofSchema>;

export const signupChallengeRequestSchema = z.object({ formSlug: slugSchema.optional() });

/** `POST /api/signup-forms/protection`. */
export interface SignupChallengeResponse {
  token: string;
  salt: string;
  challenge: string;
  maxNumber: number;
  issuedAt: number;
  minFillMs: number;
}

/** Bulk clean-up of obvious spam in the approval queue. */
export const dismissApplicationsSchema = z.object({
  ids: z.array(uuidSchema).min(1).max(200),
  /** REJECT: silent reject (no email to the applicant). DELETE: move to the trash. */
  action: z.enum(['REJECT', 'DELETE']),
});
export type DismissApplicationsInput = z.infer<typeof dismissApplicationsSchema>;
