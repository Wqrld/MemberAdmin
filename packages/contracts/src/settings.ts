import { z } from 'zod';
import { emailSchema, hexColorSchema, uuidSchema } from './common';

/**
 * Per-association configuration: branding, public settings, and a member's own
 * notification preferences. The branding surface doubles as the theming
 * contract the SPA fetches on bootstrap (`getTenantBootstrap`).
 */

export const updateBrandingSchema = z.object({
  primaryColor: hexColorSchema.optional(),
  secondaryColor: hexColorSchema.optional(),
  accentColor: hexColorSchema.optional(),
  logoFileId: uuidSchema.nullish(),
  bannerFileId: uuidSchema.nullish(),
  faviconFileId: uuidSchema.nullish(),
  welcomeText: z.string().max(5000).nullish(),
});
export type UpdateBrandingInput = z.infer<typeof updateBrandingSchema>;

export const updateTenantSettingsSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  legalName: z.string().trim().max(200).nullish(),
  contactEmail: emailSchema.optional(),
  timezone: z.string().max(64).optional(),
  locale: z.string().max(10).optional(),
  requiresApproval: z.boolean().optional(),
  passwordLoginEnabled: z.boolean().optional(),
});
export type UpdateTenantSettingsInput = z.infer<typeof updateTenantSettingsSchema>;

/** Full association settings for prefilling the settings form (`settings:manage`). */
export const tenantSettingsViewSchema = z.object({
  slug: z.string(),
  name: z.string(),
  legalName: z.string().nullable(),
  contactEmail: z.string(),
  timezone: z.string(),
  locale: z.string(),
  currency: z.string(),
  requiresApproval: z.boolean(),
  passwordLoginEnabled: z.boolean(),
});
export type TenantSettingsView = z.infer<typeof tenantSettingsViewSchema>;

export const notificationPreferencesSchema = z.object({
  newsletters: z.boolean().default(true),
  activityReminders: z.boolean().default(true),
  paymentReminders: z.boolean().default(true),
  waitlistAlerts: z.boolean().default(true),
});
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;
