import { z } from 'zod';
import {
  currencySchema,
  httpUrlSchema,
  moneyCentsSchema,
  paginationSchema,
  queryBooleanSchema,
  slugSchema,
  uuidSchema,
} from './common';
import { billingIntervalSchema } from './billing';
import { ALL_PERMISSIONS, type Permission } from './permissions';

/**
 * Schema for the structural pieces a board configures: committees, member
 * groups/tags, membership tiers, roles and custom field definitions. These are
 * all admin surfaces — every mutation requires the matching permission, which
 * the route asserts as a fast fail and the service asserts authoritatively.
 */

// --- Committees -------------------------------------------------------------

export const committeeRoleSchema = z.enum(['CHAIR', 'SECRETARY', 'TREASURER', 'MEMBER']);

export const createCommitteeSchema = z.object({
  name: z.string().trim().min(1).max(150),
  slug: slugSchema.optional(),
  description: z.string().max(2000).nullish(),
  email: z.string().trim().max(320).nullish(),
});
export type CreateCommitteeInput = z.infer<typeof createCommitteeSchema>;

export const updateCommitteeSchema = createCommitteeSchema.partial();
export type UpdateCommitteeInput = z.infer<typeof updateCommitteeSchema>;

export const committeeMembershipSchema = z.object({
  memberId: uuidSchema,
  role: committeeRoleSchema.default('MEMBER'),
  /** Seat start; defaults to now. */
  startedAt: z.coerce.date().optional(),
  /** Seat end (e.g. a fixed term); null/absent = open-ended. */
  endedAt: z.coerce.date().nullish(),
});
export type CommitteeMembershipInput = z.infer<typeof committeeMembershipSchema>;

/** Change the role and/or dates of a current seat (`PATCH /committees/:id/members/:memberId`). */
export const updateCommitteeMembershipSchema = z
  .object({
    role: committeeRoleSchema.optional(),
    startedAt: z.coerce.date().optional(),
    endedAt: z.coerce.date().nullish(),
  })
  .refine((v) => v.role !== undefined || v.startedAt !== undefined || v.endedAt !== undefined, {
    message: 'Provide role, startedAt or endedAt',
  });
export type UpdateCommitteeMembershipInput = z.infer<typeof updateCommitteeMembershipSchema>;

export const committeeListQuerySchema = paginationSchema.extend({
  includeArchived: queryBooleanSchema.default(false),
});
export type CommitteeListQuery = z.infer<typeof committeeListQuerySchema>;

// --- Member groups / tags ---------------------------------------------------

export const memberGroupKindSchema = z.enum(['GROUP', 'TAG']);

export const createMemberGroupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  slug: slugSchema.optional(),
  kind: memberGroupKindSchema.default('TAG'),
  color: z
    .string()
    .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
    .nullish(),
  description: z.string().trim().max(500).nullish(),
});
export type CreateMemberGroupInput = z.infer<typeof createMemberGroupSchema>;

export const updateMemberGroupSchema = createMemberGroupSchema.partial();
export type UpdateMemberGroupInput = z.infer<typeof updateMemberGroupSchema>;

/** Add a member to a group, optionally with a start and end date. */
export const groupMembershipSchema = z.object({
  memberId: uuidSchema,
  startedAt: z.coerce.date().optional(),
  endedAt: z.coerce.date().nullish(),
});
export type GroupMembershipInput = z.infer<typeof groupMembershipSchema>;

/** Change the dates of an existing group membership (set `endedAt` to end it). */
export const updateGroupMembershipSchema = groupMembershipSchema
  .omit({ memberId: true })
  .extend({ startedAt: z.coerce.date().optional() });
export type UpdateGroupMembershipInput = z.infer<typeof updateGroupMembershipSchema>;

export const groupMemberViewSchema = z.object({
  memberId: uuidSchema,
  displayName: z.string(),
  startedAt: z.date(),
  endedAt: z.date().nullable(),
});

export const groupMemberListQuerySchema = paginationSchema.extend({
  /** Include memberships that have ended. */
  includeEnded: queryBooleanSchema.default(false),
});
export type GroupMemberListQuery = z.infer<typeof groupMemberListQuerySchema>;

export const memberGroupListQuerySchema = paginationSchema.extend({
  kind: memberGroupKindSchema.optional(),
});
export type MemberGroupListQuery = z.infer<typeof memberGroupListQuerySchema>;

// --- Membership tiers --------------------------------------------------------

export const createMembershipTierSchema = z.object({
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
export type CreateMembershipTierInput = z.infer<typeof createMembershipTierSchema>;

export const updateMembershipTierSchema = createMembershipTierSchema.partial();
export type UpdateMembershipTierInput = z.infer<typeof updateMembershipTierSchema>;

export const membershipTierListQuerySchema = paginationSchema.extend({
  includeArchived: queryBooleanSchema.default(false),
});
export type MembershipTierListQuery = z.infer<typeof membershipTierListQuerySchema>;

// --- Roles -------------------------------------------------------------------

export const createRoleSchema = z.object({
  key: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-_]*$/, 'Lowercase letters, digits, dash or underscore'),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).nullish(),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).default([]),
  isDefault: z.boolean().default(false),
});
export type CreateRoleInput = z.infer<typeof createRoleSchema>;

export const updateRoleSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().max(500).nullish(),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).optional(),
  isDefault: z.boolean().optional(),
});
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;

export const roleListQuerySchema = paginationSchema;
export type RoleListQuery = z.infer<typeof roleListQuerySchema>;

// --- Custom field definitions ------------------------------------------------

export const customFieldTypeSchema = z.enum([
  'TEXT',
  'TEXTAREA',
  'NUMBER',
  'DATE',
  'BOOLEAN',
  'SELECT',
  'MULTI_SELECT',
]);

export const createCustomFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[a-z][a-z0-9_]*$/, 'Lowercase snake_case'),
  label: z.string().trim().min(1).max(150),
  type: customFieldTypeSchema,
  options: z.array(z.string().max(200)).max(200).default([]),
  required: z.boolean().default(false),
  onSignupForm: z.boolean().default(false),
  memberEditable: z.boolean().default(true),
  position: z.number().int().min(0).max(1000).default(0),
});
export type CreateCustomFieldInput = z.infer<typeof createCustomFieldSchema>;

export const updateCustomFieldSchema = createCustomFieldSchema.partial();
export type UpdateCustomFieldInput = z.infer<typeof updateCustomFieldSchema>;

export const customFieldListQuerySchema = paginationSchema.extend({
  includeArchived: queryBooleanSchema.default(false),
});
export type CustomFieldListQuery = z.infer<typeof customFieldListQuerySchema>;

// --- Sponsors ----------------------------------------------------------------

/**
 * Slots on the public home page; the member dashboard shows `footer` only.
 */
export const sponsorPlacementSchema = z.enum(['header', 'sidebar', 'footer']);
export type SponsorPlacement = z.infer<typeof sponsorPlacementSchema>;

const sponsorFieldsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  imageFileId: uuidSchema.nullish(),
  targetUrl: httpUrlSchema.nullish(),
  placement: sponsorPlacementSchema.default('footer'),
  /** Higher weight is shown first. */
  weight: z.number().int().min(0).max(1000).default(0),
  startsAt: z.coerce.date().nullish(),
  endsAt: z.coerce.date().nullish(),
});

const SPONSOR_WINDOW_MESSAGE = 'The end date cannot be before the start date';

function checkSponsorWindow(
  value: { startsAt?: Date | null; endsAt?: Date | null },
  ctx: z.RefinementCtx,
): void {
  if (value.startsAt && value.endsAt && value.endsAt < value.startsAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endsAt'],
      message: SPONSOR_WINDOW_MESSAGE,
    });
  }
}

export const sponsorSchema = sponsorFieldsSchema.superRefine(checkSponsorWindow);
export type CreateSponsorInput = z.infer<typeof sponsorSchema>;

export const sponsorUpdateSchema = sponsorFieldsSchema.partial().superRefine(checkSponsorWindow);
export type UpdateSponsorInput = z.infer<typeof sponsorUpdateSchema>;

export const sponsorListQuerySchema = paginationSchema.extend({
  placement: sponsorPlacementSchema.optional(),
});
export type SponsorListQuery = z.infer<typeof sponsorListQuerySchema>;

/** What the admin list shows. The image is resolved to a public URL so the table needs no second lookup. */
export interface SponsorView {
  id: string;
  name: string;
  imageFileId: string | null;
  imageUrl: string | null;
  targetUrl: string | null;
  placement: SponsorPlacement;
  weight: number;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}
