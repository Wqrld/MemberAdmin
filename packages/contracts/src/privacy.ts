import { z } from 'zod';

/**
 * Privacy mode (docs/privacy-mode.md): for associations where being a member
 * reveals special-category data. Stored as JSON on `tenants.privacy_mode`;
 * null means off with the standard consent wording.
 */
export interface PrivacyModeSetting {
  enabled: boolean;
  /** Strict (art. 9) consent wording on the sign-up form. Defaults to `enabled`. */
  strictConsent: boolean;
  changedAt: string | null;
  changedById: string | null;
}

export const PRIVACY_MODE_OFF: PrivacyModeSetting = {
  enabled: false,
  strictConsent: false,
  changedAt: null,
  changedById: null,
};

/** Reads the stored JSON defensively: anything unexpected is "off". */
export function resolvePrivacyMode(raw: unknown): PrivacyModeSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return PRIVACY_MODE_OFF;
  const value = raw as Record<string, unknown>;
  const enabled = value.enabled === true;
  return {
    enabled,
    strictConsent: typeof value.strictConsent === 'boolean' ? value.strictConsent : enabled,
    changedAt: typeof value.changedAt === 'string' ? value.changedAt : null,
    changedById: typeof value.changedById === 'string' ? value.changedById : null,
  };
}

export const updatePrivacyModeSchema = z.object({
  enabled: z.boolean(),
  /** Omitted: follows `enabled` when that changes, else keeps the stored value. */
  strictConsent: z.boolean().optional(),
  /** Required (`true`) whenever `enabled` changes: the UI asks the board to confirm. */
  confirm: z.boolean().optional(),
});
export type UpdatePrivacyModeInput = z.infer<typeof updatePrivacyModeSchema>;

export interface PrivacyModeView {
  enabled: boolean;
  strictConsent: boolean;
  changedAt: string | null;
  changedByName: string | null;
}

/** Error code for something privacy mode refuses to people without board permissions. */
export const PRIVACY_RESTRICTED_CODE = 'privacy_mode.restricted';
