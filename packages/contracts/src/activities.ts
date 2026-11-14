import { z } from 'zod';
import { moneyCentsSchema, paginationSchema, queryBooleanSchema, uuidSchema } from './common';

export const activityVisibilitySchema = z.enum(['PUBLIC', 'MEMBERS', 'RESTRICTED']);
export const activityStatusSchema = z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED', 'COMPLETED']);
export const signupStatusSchema = z.enum([
  'REGISTERED',
  'WAITLISTED',
  'CANCELLED',
  'ATTENDED',
  'NO_SHOW',
]);
export const availabilityResponseSchema = z.enum(['YES', 'NO', 'MAYBE']);

const audienceSchema = z.object({
  kind: z.enum(['GROUP', 'COMMITTEE', 'ROLE']),
  id: uuidSchema,
});

const activityBaseSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).nullish(),
  category: z.string().trim().max(60).nullish(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  timezone: z.string().min(1).max(64).default('Europe/Amsterdam'),
  allDay: z.boolean().default(false),
  locationName: z.string().trim().max(200).nullish(),
  locationAddress: z.string().trim().max(300).nullish(),
  capacity: z.number().int().min(1).max(100_000).nullish(),
  waitlistEnabled: z.boolean().default(true),
  signupOpensAt: z.coerce.date().nullish(),
  signupClosesAt: z.coerce.date().nullish(),
  cancellationDeadline: z.coerce.date().nullish(),
  priceCents: moneyCentsSchema.nullish(),
  requiresPayment: z.boolean().default(false),
  visibility: activityVisibilitySchema.default('MEMBERS'),
  collectAvailability: z.boolean().default(false),
  committeeId: uuidSchema.nullish(),
  /** Makes this a team training or match; see `teams.ts`. */
  teamId: uuidSchema.nullish(),
  audiences: z.array(audienceSchema).max(50).optional(),
});

/**
 * Cross-field rules that a plain field-by-field schema would miss. Keeping them
 * in the contract means the SPA and the API reject the same inputs.
 */
const withActivityInvariants = <T extends z.ZodTypeAny>(schema: T) =>
  schema.superRefine((value: z.infer<typeof activityBaseSchema>, ctx) => {
    if (value.endsAt <= value.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'End time must be after the start time',
      });
    }
    if (value.signupClosesAt && value.signupOpensAt && value.signupClosesAt < value.signupOpensAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['signupClosesAt'],
        message: 'Signup cannot close before it opens',
      });
    }
    if (value.requiresPayment && !value.priceCents) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['priceCents'],
        message: 'A paid activity needs a price',
      });
    }
    if (value.visibility === 'RESTRICTED' && (value.audiences ?? []).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['audiences'],
        message: 'Restricted activities need at least one audience',
      });
    }
  });

export const createActivitySchema = withActivityInvariants(activityBaseSchema);
export type CreateActivityInput = z.infer<typeof createActivitySchema>;

export const updateActivitySchema = withActivityInvariants(
  activityBaseSchema.partial().required({
    startsAt: true,
    endsAt: true,
  }),
);
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;

/** RFC 5545 recurrence, kept as a string so we never invent our own dialect. */
export const createActivitySeriesSchema = activityBaseSchema.omit({ endsAt: true }).extend({
  rrule: z
    .string()
    .max(500)
    .regex(/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/, 'Must be an RRULE starting with FREQ='),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(60 * 24 * 14),
  until: z.coerce.date().nullish(),
  /**
   * Status of the generated occurrences. DRAFT lets the board review a whole
   * season before publishing each (or all) occurrences. Signup window and
   * cancellation deadline are applied to every occurrence at the same offset
   * from its start as given for the first one.
   */
  status: z.enum(['DRAFT', 'PUBLISHED']).default('PUBLISHED'),
});
export type CreateActivitySeriesInput = z.infer<typeof createActivitySeriesSchema>;

/** Bulk scheduling: several concrete occurrences in one call. */
export const bulkCreateActivitiesSchema = z.object({
  template: activityBaseSchema.omit({ startsAt: true, endsAt: true }),
  occurrences: z
    .array(z.object({ startsAt: z.coerce.date(), endsAt: z.coerce.date() }))
    .min(1)
    .max(200),
});

export const activityListQuerySchema = paginationSchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: activityStatusSchema.optional(),
  committeeId: uuidSchema.optional(),
  category: z.string().max(60).optional(),
  /** Only activities the caller is signed up for. */
  mine: queryBooleanSchema.optional(),
});
export type ActivityListQuery = z.infer<typeof activityListQuerySchema>;

export const createSignupSchema = z.object({
  /** Boards and trainers may sign someone else up; members may not. */
  memberId: uuidSchema.optional(),
  guestCount: z.number().int().min(0).max(10).default(0),
  comment: z.string().max(500).optional(),
});
export type CreateSignupInput = z.infer<typeof createSignupSchema>;

export const cancelSignupSchema = z.object({
  reason: z.string().max(500).optional(),
});

export const setAvailabilitySchema = z.object({
  response: availabilityResponseSchema,
  comment: z.string().max(300).optional(),
});

export const cancelActivitySchema = z.object({
  reason: z.string().max(500).optional(),
  notifyParticipants: z.boolean().default(true),
});
