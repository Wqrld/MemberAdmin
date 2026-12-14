import { z } from 'zod';

export const uuidSchema = z.string().uuid();

export const emailSchema = z.string().trim().toLowerCase().email().max(320);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(63)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'Must be a lowercase DNS-safe label');

export const hexColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);

export const isoDateTimeSchema = z.coerce.date();

/** Money is always minor units. Never accept a float from the wire. */
export const moneyCentsSchema = z.number().int().min(0).max(100_000_00);

export const currencySchema = z.string().length(3).toUpperCase();

/**
 * Cursor pagination everywhere: offsets drift while a board is editing and get
 * slow on the tables that grow without bound (audit logs, email messages).
 */
export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type Pagination = z.infer<typeof paginationSchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const sortDirectionSchema = z.enum(['asc', 'desc']).default('asc');

/** Shape of every non-2xx response. */
export const apiErrorSchema = z.object({
  error: z.object({
    /** Stable machine-readable code, e.g. `activity.capacity_reached`. */
    code: z.string(),
    message: z.string(),
    /** Field-level detail for validation failures. */
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    requestId: z.string().optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const idParamSchema = z.object({ id: uuidSchema });

/**
 * Boolean query-string flag. `z.coerce.boolean()` treats the string "false" as
 * true (any non-empty string is truthy), which silently inverts filters.
 */
export const queryBooleanSchema = z.preprocess((value) => {
  if (value === 'true' || value === '1' || value === true) return true;
  if (value === 'false' || value === '0' || value === false) return false;
  return value;
}, z.boolean());

/** A link that is safe to render as an `href`: http(s) only, so `javascript:` and `data:` URLs are refused. */
export const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), {
    message: 'Use a web address starting with http:// or https://',
  });
