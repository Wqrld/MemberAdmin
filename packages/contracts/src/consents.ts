import { z } from 'zod';

/** Purposes the product itself understands; custom keys (UPPER_SNAKE) are allowed too. */
export const KNOWN_CONSENT_PURPOSES = [
  'NEWSLETTER',
  'PHOTO',
  'PARTNER_MAILINGS',
  'DATA_SHARING',
] as const;

export const consentPurposeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,59}$/, 'Use UPPER_SNAKE_CASE, e.g. NEWSLETTER');

export const consentSourceSchema = z.enum([
  'SIGNUP_FORM',
  'PROFILE',
  'IMPORT',
  'ADMIN',
  'API',
  'EMAIL_LINK',
]);
export type ConsentSource = z.infer<typeof consentSourceSchema>;

export const giveConsentSchema = z.object({
  purpose: consentPurposeSchema,
  /** Version label of the text the member agreed to. */
  textVersion: z.string().trim().max(40).optional(),
});
export type GiveConsentInput = z.infer<typeof giveConsentSchema>;

export interface ConsentView {
  id: string;
  purpose: string;
  givenAt: string;
  withdrawnAt: string | null;
  source: ConsentSource;
  /** E.g. the sign-up form id. */
  sourceRef: string | null;
  textVersion: string | null;
  /** The label the member saw when agreeing. */
  textSnapshot: string | null;
}

export interface ConsentOverview {
  /** One entry per purpose with consent in force right now. */
  current: ConsentView[];
  /** Every consent record, newest first (given and withdrawn). */
  history: ConsentView[];
}
