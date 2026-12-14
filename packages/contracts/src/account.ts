import { z } from 'zod';
import { emailSchema } from './common';
import { notificationPreferencesSchema } from './settings';
import { verifyTotpSchema } from './auth';
export { verifyTotpSchema };

/**
 * Account-level flows that run against the signed-in member: two-factor
 * authentication, self-service password reset, and notification preferences.
 *
 * 2FA is opt-in per member. The session is created half-open (`mfaSatisfied =
 * false`) when a second factor is configured, and only `verifyTotp` or a
 * recovery code closes it — which is why `requireAuth` rejects with
 * `mfa_required` until then.
 */

// --- Password reset ----------------------------------------------------------

export const requestPasswordResetSchema = z.object({
  email: emailSchema,
  redirectTo: z.string().max(2048).optional(),
});
export type RequestPasswordResetInput = z.infer<typeof requestPasswordResetSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: z.string().min(12, 'Use at least 12 characters').max(200),
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

// --- Two-factor (TOTP) -------------------------------------------------------

export const enrollTotpSchema = z.object({
  label: z.string().max(100).optional(),
  /** Required when two-step verification is already active: a TOTP code or a recovery code. */
  code: z
    .string()
    .regex(/^(\d{6}|[A-Z0-9-]{8,20})$/i)
    .optional(),
});
export type EnrollTotpInput = z.infer<typeof enrollTotpSchema>;

export const confirmTotpSchema = z.object({
  /** The id of the pending MfaCredential returned by enrollTotp. */
  mfaId: z.string().uuid(),
  code: z.string().regex(/^\d{6}$/),
});
export type ConfirmTotpInput = z.infer<typeof confirmTotpSchema>;

/** Turning two-step verification off needs proof of the factor: TOTP code or recovery code. */
export const disableTotpSchema = z.object({
  code: z.string().regex(/^(\d{6}|[A-Z0-9-]{8,20})$/i),
});
export type DisableTotpInput = z.infer<typeof disableTotpSchema>;

export const useRecoveryCodeSchema = z.object({
  code: z.string().regex(/^[A-Z0-9-]{8,20}$/i),
});
export type UseRecoveryCodeInput = z.infer<typeof useRecoveryCodeSchema>;

export interface TotpEnrollment {
  mfaId: string;
  /** `otpauth://` URL for the authenticator app to import. */
  otpauthUrl: string;
  /** Secret shown once for manual entry, base32. */
  secret: string;
  recoveryCodes: string[];
}

export interface NotificationPreferencesView {
  newsletters: boolean;
  activityReminders: boolean;
  paymentReminders: boolean;
  waitlistAlerts: boolean;
}

export { notificationPreferencesSchema };
