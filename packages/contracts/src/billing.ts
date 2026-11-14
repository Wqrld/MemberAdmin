import { z } from 'zod';
import {
  currencySchema,
  moneyCentsSchema,
  paginationSchema,
  queryBooleanSchema,
  uuidSchema,
} from './common';

export const billingIntervalSchema = z.enum(['ONE_TIME', 'MONTHLY', 'QUARTERLY', 'YEARLY']);
export const chargeStatusSchema = z.enum([
  'OPEN',
  'PARTIALLY_PAID',
  'PAID',
  'VOID',
  'REFUNDED',
  'WRITTEN_OFF',
  /** Activity cost on the tab, not invoiced yet. */
  'ON_TAB',
  /** Rolled into a tab invoice. */
  'INVOICED',
]);
export const paymentStatusSchema = z.enum([
  'PENDING',
  'AUTHORIZED',
  'PAID',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
  'REFUNDED',
  'CHARGED_BACK',
]);

export const membershipTierSchema = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().max(2000).nullish(),
  priceCents: moneyCentsSchema,
  currency: currencySchema.default('EUR'),
  billingInterval: billingIntervalSchema.default('YEARLY'),
  selfServe: z.boolean().default(true),
  requiresApproval: z.boolean().default(true),
  requiresStudentVerification: z.boolean().default(false),
  grantsGroupId: uuidSchema.nullish(),
  position: z.number().int().min(0).max(1000).default(0),
});
export type MembershipTierInput = z.infer<typeof membershipTierSchema>;

export const createChargeSchema = z.object({
  memberId: uuidSchema,
  description: z.string().trim().min(1).max(300),
  amountCents: moneyCentsSchema.refine((v) => v > 0, 'Amount must be positive'),
  currency: currencySchema.default('EUR'),
  dueAt: z.coerce.date().nullish(),
});

/**
 * Starting a checkout. `chargeIds` may bundle several open charges into one
 * payment; the resulting allocations record how much settled what.
 */
export const startCheckoutSchema = z.object({
  chargeIds: z.array(uuidSchema).min(1).max(50),
  /** SPA path to return to after the provider redirects back. */
  returnPath: z.string().max(2048).optional(),
  /** Store a mandate for future automatic membership renewals. */
  saveMandate: z.boolean().default(false),
});
export type StartCheckoutInput = z.infer<typeof startCheckoutSchema>;

/** Board records a payment that happened outside the provider. */
export const recordManualPaymentSchema = z.object({
  memberId: uuidSchema,
  chargeIds: z.array(uuidSchema).min(1).max(50),
  amountCents: moneyCentsSchema.refine((v) => v > 0, 'Amount must be positive'),
  method: z.enum(['BANK_TRANSFER', 'CASH', 'MANUAL']).default('BANK_TRANSFER'),
  paidAt: z.coerce.date().default(() => new Date()),
  note: z.string().max(300).optional(),
});

export const refundPaymentSchema = z.object({
  amountCents: moneyCentsSchema.optional(),
  reason: z.string().max(300).optional(),
});

export const paymentListQuerySchema = paginationSchema.extend({
  memberId: uuidSchema.optional(),
  status: paymentStatusSchema.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const chargeListQuerySchema = paginationSchema.extend({
  memberId: uuidSchema.optional(),
  status: chargeStatusSchema.optional(),
  overdueOnly: queryBooleanSchema.optional(),
});

export const chargeSourceSchema = z.enum(['MEMBERSHIP', 'ACTIVITY', 'MANUAL', 'TAB']);

const memberRefSchema = z.object({ id: uuidSchema, displayName: z.string() }).nullable();

export const chargeViewSchema = z.object({
  id: uuidSchema,
  memberId: uuidSchema,
  member: memberRefSchema,
  source: chargeSourceSchema,
  status: chargeStatusSchema,
  description: z.string(),
  amountCents: z.number().int(),
  paidCents: z.number().int(),
  currency: z.string(),
  dueAt: z.date().nullable(),
  createdAt: z.date(),
});
export type ChargeView = z.infer<typeof chargeViewSchema>;

export const refundStatusSchema = z.enum([
  'QUEUED',
  'PENDING',
  'PROCESSING',
  'REFUNDED',
  'FAILED',
  'CANCELED',
]);
export type RefundStatusName = z.infer<typeof refundStatusSchema>;

export const paymentViewSchema = z.object({
  id: uuidSchema,
  memberId: uuidSchema.nullable(),
  member: memberRefSchema,
  provider: z.string(),
  providerMethod: z.string().nullable(),
  status: paymentStatusSchema,
  amountCents: z.number().int(),
  refundedCents: z.number().int(),
  currency: z.string(),
  description: z.string().nullable(),
  paidAt: z.date().nullable(),
  createdAt: z.date(),
  allocations: z.array(z.object({ chargeId: uuidSchema, amountCents: z.number().int() })),
  refunds: z.array(
    z.object({ id: uuidSchema, amountCents: z.number().int(), status: refundStatusSchema }),
  ),
});
export type PaymentView = z.infer<typeof paymentViewSchema>;

export type CreateChargeInput = z.infer<typeof createChargeSchema>;
export type ChargeListQuery = z.infer<typeof chargeListQuerySchema>;
export type PaymentListQuery = z.infer<typeof paymentListQuerySchema>;
