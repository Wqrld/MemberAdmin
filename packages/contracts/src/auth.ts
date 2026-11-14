import { z } from 'zod';
import { emailSchema, uuidSchema } from './common';
import type { Permission } from './permissions';

/** Step 1 of the passwordless flow: ask for a magic link. */
export const requestLoginLinkSchema = z.object({
  email: emailSchema,
  /** Path inside the SPA to return to after redeeming the token. */
  redirectTo: z.string().max(2048).optional(),
});
export type RequestLoginLinkInput = z.infer<typeof requestLoginLinkSchema>;

/** Step 2: redeem the token from the emailed URL. */
export const redeemLoginTokenSchema = z.object({
  token: z.string().min(20).max(200),
});

/** Optional password flow, for members and boards who prefer one. */
export const passwordLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export const setPasswordSchema = z.object({
  /** Present when changing an existing password while signed in. */
  currentPassword: z.string().max(200).optional(),
  newPassword: z.string().min(12, 'Use at least 12 characters').max(200),
});

export const verifyTotpSchema = z.object({
  code: z.string().regex(/^\d{6}$/),
});

export const sessionSchema = z.object({
  id: uuidSchema,
  memberId: uuidSchema,
  createdAt: z.date(),
  lastActiveAt: z.date(),
  expiresAt: z.date(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});

/** What `GET /api/me` returns: identity plus everything the SPA gates on. */
export interface CurrentUser {
  memberId: string;
  tenantId: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  status: string;
  roles: string[];
  permissions: Permission[];
  mfaEnabled: boolean;
  mfaSatisfied: boolean;
  /** UI/email language: the member's own preference, else the association's locale. */
  locale: string;
}
