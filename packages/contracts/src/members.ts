import { z } from 'zod';
import {
  emailSchema,
  paginationSchema,
  queryBooleanSchema,
  slugSchema,
  uuidSchema,
} from './common';
import { refundStatusSchema } from './billing';
import { consentPurposeSchema } from './consents';
import { bicSchema, ibanSchema, optionalIbanSchema } from './iban';
import { asOfQuerySchema, filterQueryParamSchema } from './member-filter';
import { memberStatusSchema } from './member-status';

export { memberStatusSchema, type MemberStatusValue } from './member-status';

/**
 * Fields a member may change about themselves. The board-only fields
 * (status, internalNotes, roles) are deliberately absent — this schema is the
 * authorization boundary for self-service edits, not just a validator.
 */
export const memberSelfEditableSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  namePrefix: z.string().trim().max(40).nullish(),
  lastName: z.string().trim().min(1).max(100),
  preferredName: z.string().trim().max(100).nullish(),
  pronouns: z.string().trim().max(40).nullish(),
  phone: z.string().trim().max(32).nullish(),
  dateOfBirth: z.coerce.date().nullish(),
  addressLine1: z.string().trim().max(200).nullish(),
  addressLine2: z.string().trim().max(200).nullish(),
  postalCode: z.string().trim().max(16).nullish(),
  city: z.string().trim().max(120).nullish(),
  country: z.string().trim().length(2).toUpperCase().nullish(),
  studentNumber: z.string().trim().max(64).nullish(),
  institution: z.string().trim().max(200).nullish(),
  emergencyContactName: z.string().trim().max(200).nullish(),
  emergencyContactPhone: z.string().trim().max(32).nullish(),
  /** Validated (mod-97) and normalised; empty string or null clears it. */
  iban: optionalIbanSchema,
  bic: bicSchema,
  accountHolder: z.string().trim().max(200).nullish(),
  photoConsent: z.boolean().optional(),
  /** UI and email language, e.g. `nl` or `en-GB`; null follows the association. */
  locale: z
    .string()
    .regex(/^[a-z]{2}(?:-[A-Z]{2})?$/, 'Use a locale like nl or en-GB')
    .nullish(),
  customFields: z.record(z.unknown()).optional(),
});
export type MemberSelfEditInput = z.infer<typeof memberSelfEditableSchema>;

/** Everything above, plus the fields only the board may touch. */
export const memberAdminEditableSchema = memberSelfEditableSchema.partial().extend({
  email: emailSchema.optional(),
  status: memberStatusSchema.optional(),
  /** Recorded in the status history when `status` changes. */
  statusReason: z.string().trim().max(500).nullish(),
  /** When the status change took effect; defaults to now. */
  statusEffectiveAt: z.coerce.date().optional(),
  internalNotes: z.string().max(5000).nullish(),
  joinedAt: z.coerce.date().nullish(),
  leftAt: z.coerce.date().nullish(),
  groupIds: z.array(uuidSchema).optional(),
  roleIds: z.array(uuidSchema).optional(),
  /** Exempt this member from automatic deactivation for unpaid dues. */
  expiryExempt: z.boolean().optional(),
});
export type MemberAdminEditInput = z.infer<typeof memberAdminEditableSchema>;

/** Public signup form. */
export const memberSignupSchema = memberSelfEditableSchema
  .pick({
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
    emergencyContactName: true,
    emergencyContactPhone: true,
    customFields: true,
  })
  // Which of the optional details above are accepted is the association's field policy
  // (`field-policy.ts`), enforced by the service; the schema only checks their shape.
  .extend({
    email: emailSchema,
    tierId: uuidSchema.optional(),
    motivation: z.string().max(2000).optional(),
    /** Sign-up form (`/join/<slug>`) this application came through; sets the tier and consents. */
    formSlug: slugSchema.optional(),
    /** Answers to the form's consent checkboxes. */
    consents: z
      .array(z.object({ purpose: consentPurposeSchema, given: z.boolean() }))
      .max(10)
      .optional(),
    /**
     * SEPA direct-debit authorisation, required when the form asks for one (and the
     * association has a creditor ID). `accepted` must be an explicit tick.
     */
    mandate: z
      .object({
        iban: ibanSchema,
        accountHolder: z.string().trim().min(1).max(200),
        accepted: z.literal(true, {
          errorMap: () => ({ message: 'You must accept the direct debit authorisation' }),
        }),
      })
      .optional(),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: 'You must accept the terms to join' }),
    }),
  });
export type MemberSignupInput = z.infer<typeof memberSignupSchema>;

export const memberListQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(120).optional(),
  status: z.union([memberStatusSchema, z.array(memberStatusSchema)]).optional(),
  groupId: uuidSchema.optional(),
  committeeId: uuidSchema.optional(),
  /** Members with at least one OPEN charge past its due date. */
  overdue: queryBooleanSchema.optional(),
  /** Trash view: soft-deleted (not anonymised) members. Needs `members:delete`. */
  trashed: queryBooleanSchema.optional(),
  /** Url-encoded JSON filter (see `docs/filter-language.md`); AND-ed with the params above. */
  filter: filterQueryParamSchema.optional(),
  /** A saved filter to apply; AND-ed with everything else. */
  savedFilterId: uuidSchema.optional(),
  /** Evaluate status and group membership as they were on this date (status history). */
  as_of: asOfQuerySchema.optional(),
  sort: z.enum(['lastName', 'createdAt', 'status']).default('lastName'),
  direction: z.enum(['asc', 'desc']).default('asc'),
});
export type MemberListQuery = z.infer<typeof memberListQuerySchema>;

export const approveMemberSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().max(500).optional(),
  tierId: uuidSchema.optional(),
});

export const memberSummarySchema = z.object({
  id: uuidSchema,
  email: z.string(),
  firstName: z.string(),
  namePrefix: z.string().nullable(),
  lastName: z.string(),
  displayName: z.string(),
  status: memberStatusSchema,
  photoUrl: z.string().nullable(),
  joinedAt: z.date().nullable(),
});
export type MemberSummary = z.infer<typeof memberSummarySchema>;

/** Board creates a member by hand, skipping the public application flow. */
export const memberAdminCreateSchema = memberSelfEditableSchema
  .partial()
  .required({ firstName: true, lastName: true })
  .extend({
    email: emailSchema,
    /** Defaults to ACTIVE: the board adding someone is the approval. */
    status: memberStatusSchema.default('ACTIVE'),
    statusReason: z.string().trim().max(500).nullish(),
    internalNotes: z.string().max(5000).nullish(),
    joinedAt: z.coerce.date().nullish(),
    groupIds: z.array(uuidSchema).optional(),
    /** Needs `roles:manage`; otherwise the default role is assigned. */
    roleIds: z.array(uuidSchema).optional(),
    /** Starts a membership (and its first charge); needs `memberships:manage`. */
    tierId: uuidSchema.optional(),
    /** Send the member a sign-in link by email. */
    sendInvite: z.boolean().default(false),
  });
export type MemberAdminCreateInput = z.infer<typeof memberAdminCreateSchema>;

/** Start or renew a tier for a member. Renewal creates a new row; history stays. */
export const startMembershipSchema = z.object({
  tierId: uuidSchema,
  startsAt: z.coerce.date().optional(),
  /** Raise the charge for the first period. */
  openCharge: z.boolean().default(true),
});
export type StartMembershipInput = z.infer<typeof startMembershipSchema>;

export const memberStatusChangeSchema = z.object({
  id: uuidSchema,
  fromStatus: memberStatusSchema.nullable(),
  toStatus: memberStatusSchema,
  effectiveAt: z.date(),
  changedBy: uuidSchema.nullable(),
  changedByLabel: z.string().nullable(),
  reason: z.string().nullable(),
});
export type MemberStatusChangeView = z.infer<typeof memberStatusChangeSchema>;

export const memberNoteSchema = z.object({
  id: uuidSchema,
  authorId: uuidSchema.nullable(),
  authorLabel: z.string(),
  body: z.string(),
  createdAt: z.date(),
});
export type MemberNoteView = z.infer<typeof memberNoteSchema>;

export const createMemberNoteSchema = z.object({ body: z.string().trim().min(1).max(5000) });
export type CreateMemberNoteInput = z.infer<typeof createMemberNoteSchema>;

export const memberTrashSchema = z.object({ reason: z.string().trim().max(500).optional() });

const memberDetailGroupSchema = z.object({
  groupId: uuidSchema,
  name: z.string(),
  kind: z.enum(['GROUP', 'TAG']),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
});

const memberDetailCommitteeSchema = z.object({
  committeeId: uuidSchema,
  name: z.string(),
  role: z.string(),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
});

const memberDetailMembershipSchema = z.object({
  id: uuidSchema,
  tierId: uuidSchema,
  tierName: z.string(),
  status: z.string(),
  startsAt: z.date(),
  endsAt: z.date().nullable(),
  currentPeriodStart: z.date().nullable(),
  currentPeriodEnd: z.date().nullable(),
});

/**
 * Everything the member page needs to prefill `memberAdminEditableSchema`.
 * `GET /members` list items are the base columns only; `GET /members/:id` and
 * `/members/me` return this.
 *
 * Visibility: `internalNotes` only with `members:write`; `iban` (full) only for
 * the member themselves or `members:write` / `payments:manage`, everyone else
 * gets `ibanMasked`.
 */
export const memberDetailSchema = z.object({
  id: uuidSchema,
  email: z.string(),
  status: memberStatusSchema,
  displayName: z.string(),
  firstName: z.string(),
  namePrefix: z.string().nullable(),
  lastName: z.string(),
  preferredName: z.string().nullable(),
  pronouns: z.string().nullable(),
  phone: z.string().nullable(),
  dateOfBirth: z.date().nullable(),
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  postalCode: z.string().nullable(),
  city: z.string().nullable(),
  country: z.string().nullable(),
  studentNumber: z.string().nullable(),
  institution: z.string().nullable(),
  emergencyContactName: z.string().nullable(),
  emergencyContactPhone: z.string().nullable(),
  photoConsent: z.boolean(),
  locale: z.string().nullable(),
  joinedAt: z.date().nullable(),
  leftAt: z.date().nullable(),
  createdAt: z.date(),
  /** Set while the member is INACTIVE because the job found their dues unpaid. */
  unpaidExpiredAt: z.date().nullable(),
  /** Exempt from automatic deactivation for unpaid dues. */
  expiryExempt: z.boolean(),
  /** Set while the member is in the trash. */
  deletedAt: z.date().nullable(),
  photoUrl: z.string().nullable(),
  iban: z.string().nullable(),
  ibanMasked: z.string().nullable(),
  bic: z.string().nullable(),
  accountHolder: z.string().nullable(),
  /** Legacy single-field notes; prefer the notes log. */
  internalNotes: z.string().nullable(),
  /** Role ids; empty unless the viewer is the member or holds `members:write`. */
  roleIds: z.array(uuidSchema),
  /** Groups the member currently belongs to (started and not ended). */
  groupIds: z.array(uuidSchema),
  /** All group memberships including ended ones. */
  groups: z.array(memberDetailGroupSchema),
  committees: z.array(memberDetailCommitteeSchema),
  memberships: z.array(memberDetailMembershipSchema),
  customFields: z.record(z.unknown()),
  /**
   * The membership application (motivation, requested tier, decision); null when
   * the member never applied. Only for the member themself and `members:write` /
   * `members:approve`.
   */
  application: z
    .object({
      id: uuidSchema,
      motivation: z.string().nullable(),
      requestedTierId: uuidSchema.nullable(),
      decision: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']),
      decisionReason: z.string().nullable(),
      submittedAt: z.date(),
      reviewedAt: z.date().nullable(),
      /** SEPA mandate signed on the sign-up form; present while the IBAN is still held (pending). */
      mandate: z
        .object({
          signedAt: z.date(),
          ibanMasked: z.string().nullable(),
          accountHolder: z.string().nullable(),
          creditorId: z.string().nullable(),
        })
        .nullable(),
      paymentRequested: z.boolean(),
      /** Payment made on the sign-up form (iDEAL), if any; board only. */
      payment: z
        .object({
          status: z.enum(['PENDING', 'PAID', 'FAILED', 'REFUNDED']),
          amountCents: z.number().int(),
          currency: z.string(),
          paidAt: z.date().nullable(),
          refundNeeded: z.boolean(),
          /** Status of the newest refund at the provider, if one was requested. */
          refundStatus: refundStatusSchema.nullable(),
        })
        .nullable(),
    })
    .nullable(),
});
export type MemberDetail = z.infer<typeof memberDetailSchema>;
