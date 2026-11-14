import { z } from 'zod';
import { emailSchema, paginationSchema, queryBooleanSchema, uuidSchema } from './common';
import { filterQueryParamSchema, asOfQuerySchema } from './member-filter';
import { memberStatusSchema } from './member-status';
import { memberAdminEditableSchema, memberSelfEditableSchema } from './members';

/**
 * The public API (`/api/v1`) resource shapes.
 *
 * These are deliberately separate from the internal view types: the internal
 * API changes with the SPA, these are a contract. Fields are camelCase (as the
 * rest of the platform), timestamps are ISO-8601 strings, dates are
 * `YYYY-MM-DD`, money is integer minor units. Internal columns (notes, storage
 * keys, pay tokens, provider ids, consent IPs, ...) never appear here.
 */

const ts = z.string().datetime({ offset: true });
const dateOnly = z.string().date();

// --- query helpers -----------------------------------------------------------

/** `fields=id,email` -- sparse fieldset of top-level properties; `id` is always returned. */
export const fieldsQuerySchema = z
  .string()
  .trim()
  .max(400)
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/)).max(60));

/** `expand=memberships,groups` -- inline related resources. */
export const expandQuerySchema = z
  .string()
  .trim()
  .max(200)
  .transform((value) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/)).max(10));

const sparse = {
  fields: fieldsQuerySchema.optional(),
};

// --- persons -------------------------------------------------------------------

export const PERSON_EXPANDS = [
  'memberships',
  'groups',
  'consents',
  'mandates',
  'customFields',
] as const;

export const personListQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  status: z.union([memberStatusSchema, z.array(memberStatusSchema)]).optional(),
  groupId: uuidSchema.optional(),
  tierId: uuidSchema.optional(),
  /** Url-encoded JSON in the member filter language (docs/filter-language.md). */
  filter: filterQueryParamSchema.optional(),
  /** Evaluate status, group and tier membership as they were on this date. */
  as_of: asOfQuerySchema.optional(),
  sort: z.enum(['lastName', 'createdAt', 'status']).default('lastName'),
  direction: z.enum(['asc', 'desc']).default('asc'),
  expand: expandQuerySchema.optional(),
  ...sparse,
});
export type PersonListQuery = z.infer<typeof personListQuerySchema>;

export const personGetQuerySchema = z.object({ expand: expandQuerySchema.optional(), ...sparse });
export type PersonGetQuery = z.infer<typeof personGetQuerySchema>;

export const createPersonSchema = memberSelfEditableSchema
  .omit({ iban: true, bic: true, accountHolder: true })
  .partial()
  .required({ firstName: true, lastName: true })
  .extend({
    email: emailSchema,
    /** Defaults to ACTIVE: an integration adding someone acts as the board. */
    status: memberStatusSchema.default('ACTIVE'),
    joinedAt: z.coerce.date().nullish(),
    groupIds: z.array(uuidSchema).optional(),
    /** Starts a membership (and opens its first charge); needs `memberships:manage`. Mandatory idempotency. */
    tierId: uuidSchema.optional(),
  });
export type CreatePersonInput = z.infer<typeof createPersonSchema>;

export const updatePersonSchema = memberAdminEditableSchema.pick({
  firstName: true,
  namePrefix: true,
  lastName: true,
  preferredName: true,
  pronouns: true,
  phone: true,
  dateOfBirth: true,
  addressLine1: true,
  addressLine2: true,
  postalCode: true,
  city: true,
  country: true,
  studentNumber: true,
  institution: true,
  photoConsent: true,
  locale: true,
  customFields: true,
  email: true,
  status: true,
  statusReason: true,
  groupIds: true,
});
export type UpdatePersonInput = z.infer<typeof updatePersonSchema>;

export const createPersonMembershipSchema = z.object({
  tierId: uuidSchema,
  startsAt: z.coerce.date().optional(),
  openCharge: z.boolean().default(true),
});
export type CreatePersonMembershipInput = z.infer<typeof createPersonMembershipSchema>;

export const membershipDtoSchema = z.object({
  id: uuidSchema,
  personId: uuidSchema,
  tierId: uuidSchema,
  tierName: z.string(),
  status: z.enum(['PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED']),
  startsAt: ts,
  endsAt: ts.nullable(),
  currentPeriodStart: ts.nullable(),
  currentPeriodEnd: ts.nullable(),
  cancelledAt: ts.nullable(),
});
export type MembershipDto = z.infer<typeof membershipDtoSchema>;

export const groupMembershipDtoSchema = z.object({
  personId: uuidSchema,
  groupId: uuidSchema,
  groupName: z.string(),
  groupKind: z.enum(['GROUP', 'TAG']),
  startedAt: ts,
  endedAt: ts.nullable(),
  /** Started and not ended. */
  current: z.boolean(),
});
export type GroupMembershipDto = z.infer<typeof groupMembershipDtoSchema>;

export const consentDtoSchema = z.object({
  id: uuidSchema,
  personId: uuidSchema,
  purpose: z.string(),
  /** True while not withdrawn. */
  given: z.boolean(),
  givenAt: ts,
  withdrawnAt: ts.nullable(),
  source: z.string(),
  textVersion: z.string().nullable(),
});
export type ConsentDto = z.infer<typeof consentDtoSchema>;

export const mandateDtoSchema = z.object({
  id: uuidSchema,
  personId: uuidSchema,
  reference: z.string(),
  status: z.enum(['ACTIVE', 'REVOKED']),
  sequence: z.string(),
  signedAt: dateOnly,
  signedVia: z.string(),
  revokedAt: ts.nullable(),
  accountHolder: z.string(),
  ibanMasked: z.string(),
  /** The full IBAN: only with the `payments:manage` scope, otherwise null. */
  iban: z.string().nullable(),
  bic: z.string().nullable(),
  creditorId: z.string().nullable(),
  lastCollectedAt: ts.nullable(),
});
export type MandateDto = z.infer<typeof mandateDtoSchema>;

export const personDtoSchema = z.object({
  id: uuidSchema,
  email: z.string(),
  status: memberStatusSchema,
  firstName: z.string(),
  namePrefix: z.string().nullable(),
  lastName: z.string(),
  displayName: z.string(),
  preferredName: z.string().nullable(),
  pronouns: z.string().nullable(),
  phone: z.string().nullable(),
  dateOfBirth: dateOnly.nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  studentNumber: z.string().nullable(),
  institution: z.string().nullable(),
  locale: z.string().nullable(),
  photoConsent: z.boolean(),
  joinedAt: ts.nullable(),
  leftAt: ts.nullable(),
  createdAt: ts,
  updatedAt: ts,
  // Present only when requested through `expand`.
  memberships: z.array(membershipDtoSchema).optional(),
  groups: z.array(groupMembershipDtoSchema).optional(),
  consents: z.array(consentDtoSchema).optional(),
  mandates: z.array(mandateDtoSchema).optional(),
  customFields: z.record(z.unknown()).optional(),
});
export type PersonDto = z.infer<typeof personDtoSchema>;

// --- membership types ----------------------------------------------------------------

export const tierListQuerySchema = paginationSchema.extend({
  includeArchived: queryBooleanSchema.default(false),
  ...sparse,
});
export type PublicTierListQuery = z.infer<typeof tierListQuerySchema>;

export const membershipTypeDtoSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  description: z.string().nullable(),
  priceCents: z.number().int(),
  currency: z.string(),
  billingInterval: z.string(),
  /** Offered on the public join form. */
  selfServe: z.boolean(),
  requiresApproval: z.boolean(),
  requiresStudentVerification: z.boolean(),
  grantsGroupId: uuidSchema.nullable(),
  position: z.number().int(),
  archivedAt: ts.nullable(),
});
export type MembershipTypeDto = z.infer<typeof membershipTypeDtoSchema>;

// --- groups ----------------------------------------------------------------------

export const groupListQuerySchema = paginationSchema.extend({
  kind: z.enum(['GROUP', 'TAG']).optional(),
  ...sparse,
});
export type PublicGroupListQuery = z.infer<typeof groupListQuerySchema>;

export const publicGroupMemberListQuerySchema = paginationSchema.extend({
  /** Include ended memberships. */
  includeEnded: queryBooleanSchema.default(false),
  expand: expandQuerySchema.optional(),
  ...sparse,
});
export type PublicGroupMemberListQuery = z.infer<typeof publicGroupMemberListQuerySchema>;

export const groupDtoSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  kind: z.enum(['GROUP', 'TAG']),
  color: z.string().nullable(),
  description: z.string().nullable(),
  /** Current members. */
  memberCount: z.number().int(),
  createdAt: ts,
});
export type GroupDto = z.infer<typeof groupDtoSchema>;

// --- applications -----------------------------------------------------------------

export const applicationListQuerySchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']).default('PENDING'),
  expand: expandQuerySchema.optional(),
  ...sparse,
});
export type ApplicationListQuery = z.infer<typeof applicationListQuerySchema>;

export const applicationGetQuerySchema = z.object({
  expand: expandQuerySchema.optional(),
  ...sparse,
});

export const decideApplicationSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  /** Approve only: overrides the tier that was applied for. */
  tierId: uuidSchema.optional(),
});
export type DecideApplicationInput = z.infer<typeof decideApplicationSchema>;

export const applicationDtoSchema = z.object({
  id: uuidSchema,
  personId: uuidSchema,
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']),
  requestedTierId: uuidSchema.nullable(),
  motivation: z.string().nullable(),
  answers: z.record(z.unknown()),
  decisionReason: z.string().nullable(),
  submittedAt: ts,
  reviewedAt: ts.nullable(),
  person: personDtoSchema.optional(),
});
export type ApplicationDto = z.infer<typeof applicationDtoSchema>;

// --- invoices & payments -------------------------------------------------------------

export const publicInvoiceListQuerySchema = paginationSchema.extend({
  status: z.enum(['OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID', 'CREDITED']).optional(),
  personId: uuidSchema.optional(),
  overdue: queryBooleanSchema.optional(),
  expand: expandQuerySchema.optional(),
  ...sparse,
});
export type PublicInvoiceListQuery = z.infer<typeof publicInvoiceListQuerySchema>;

export const invoiceDtoSchema = z.object({
  id: uuidSchema,
  number: z.string(),
  personId: uuidSchema,
  status: z.string(),
  issueDate: dateOnly,
  dueAt: ts,
  currency: z.string(),
  totalCents: z.number().int(),
  paidCents: z.number().int(),
  description: z.string().nullable(),
  sentAt: ts.nullable(),
  paidAt: ts.nullable(),
  voidedAt: ts.nullable(),
  createdAt: ts,
  lines: z
    .array(
      z.object({
        position: z.number().int(),
        description: z.string(),
        quantity: z.number().int(),
        unitCents: z.number().int(),
        amountCents: z.number().int(),
      }),
    )
    .optional(),
  person: personDtoSchema.optional(),
});
export type InvoiceDto = z.infer<typeof invoiceDtoSchema>;

export const publicPaymentListQuerySchema = paginationSchema.extend({
  status: z.string().optional(),
  personId: uuidSchema.optional(),
  expand: expandQuerySchema.optional(),
  ...sparse,
});
export type PublicPaymentListQuery = z.infer<typeof publicPaymentListQuerySchema>;

export const paymentDtoSchema = z.object({
  id: uuidSchema,
  personId: uuidSchema.nullable(),
  status: z.string(),
  provider: z.string(),
  method: z.string().nullable(),
  amountCents: z.number().int(),
  refundedCents: z.number().int(),
  currency: z.string(),
  description: z.string().nullable(),
  failureReason: z.string().nullable(),
  paidAt: ts.nullable(),
  createdAt: ts,
  person: personDtoSchema.optional(),
});
export type PaymentDto = z.infer<typeof paymentDtoSchema>;

// --- shared get-with-sparse query ---------------------------------------------------------

export const sparseGetQuerySchema = z.object({ ...sparse });
