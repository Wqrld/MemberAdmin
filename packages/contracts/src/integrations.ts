import { z } from 'zod';
import { paginationSchema, queryBooleanSchema, uuidSchema } from './common';
import { apiVersionSchema, type ApiVersion } from './api-version';
import { API_KEY_SCOPES, type Permission } from './permissions';
import { EVENT_TYPES, webhookEventTypeSchema } from './events';

/**
 * Per-association integration configuration surface: API keys for the public
 * API and webhook endpoints that receive signed domain events.
 *
 * Keys and signing secrets are returned exactly once on creation; everything
 * stored thereafter is hashed or envelope-encrypted and can never be shown
 * again.
 */

// --- API keys ----------------------------------------------------------------

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1).max(150),
  scopes: z.array(z.enum(API_KEY_SCOPES as [Permission, ...Permission[]])).default([]),
  rateLimitPerHour: z.number().int().min(1).max(100_000).default(1000),
  expiresAt: z.coerce.date().nullish(),
  /**
   * Act with this role's permissions in addition to `scopes` (config permissions
   * such as roles/settings/keys/webhooks are never inherited).
   */
  roleId: uuidSchema.nullish(),
  /** Limit the key to persons holding a membership of these types; empty = unrestricted. */
  membershipTierIds: z.array(uuidSchema).max(50).default([]),
  /** Pin the key to an API version; defaults to the latest at creation. */
  apiVersion: apiVersionSchema.optional(),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

export const apiKeyListQuerySchema = paginationSchema.extend({
  includeRevoked: queryBooleanSchema.default(false),
});
export type ApiKeyListQuery = z.infer<typeof apiKeyListQuerySchema>;

export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: Permission[];
  roleId: string | null;
  roleName: string | null;
  membershipTierIds: string[];
  apiVersion: ApiVersion | null;
  rateLimitPerHour: number;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiKey extends ApiKeyView {
  /** The raw key, shown only here, never again. */
  key: string;
}

// --- Webhook endpoints -------------------------------------------------------

export const createWebhookEndpointSchema = z.object({
  url: z.string().url().max(2048),
  description: z.string().trim().max(300).nullish(),
  eventTypes: z.array(webhookEventTypeSchema).min(1).max(EVENT_TYPES.length),
});
export type CreateWebhookEndpointInput = z.infer<typeof createWebhookEndpointSchema>;

export const updateWebhookEndpointSchema = z.object({
  url: z.string().url().max(2048).optional(),
  description: z.string().trim().max(300).nullish(),
  eventTypes: z.array(webhookEventTypeSchema).min(1).max(EVENT_TYPES.length).optional(),
  active: z.boolean().optional(),
});
export type UpdateWebhookEndpointInput = z.infer<typeof updateWebhookEndpointSchema>;

export interface WebhookEndpointView {
  id: string;
  url: string;
  description: string | null;
  eventTypes: string[];
  active: boolean;
  disabledAt: string | null;
  failureStreak: number;
  createdAt: string;
  updatedAt: string;
}

// --- Webhook delivery log ------------------------------------------------------

export const webhookDeliveryListQuerySchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'EXHAUSTED']).optional(),
  eventType: webhookEventTypeSchema.optional(),
});
export type WebhookDeliveryListQuery = z.infer<typeof webhookDeliveryListQuerySchema>;

export const webhookDeliveryParamsSchema = z.object({ id: uuidSchema, deliveryId: uuidSchema });

export interface WebhookDeliveryView {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXHAUSTED';
  attempts: number;
  responseStatus: number | null;
  /** First 300 characters of the response body. */
  responseExcerpt: string | null;
  error: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  /** First 500 characters of the JSON that was (or will be) sent. */
  payloadExcerpt: string;
}
