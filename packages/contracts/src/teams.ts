import { z } from 'zod';
import { hexColorSchema, queryBooleanSchema, uuidSchema } from './common';
import { availabilityResponseSchema } from './activities';

/**
 * Teams: a roster (a member group with dates), a season, staff, and trainings
 * that the roster is expected at. See docs/teams.md for the model.
 */

export const teamStaffRoleSchema = z.enum(['TRAINER', 'CAPTAIN']);
export type TeamStaffRole = z.infer<typeof teamStaffRoleSchema>;

/** What the caller is on a team. PLAYER means "on the roster, no staff role". */
export const teamMyRoleSchema = z.enum(['TRAINER', 'CAPTAIN', 'PLAYER']);
export type TeamMyRole = z.infer<typeof teamMyRoleSchema>;

export const teamAttendanceStatusSchema = z.enum(['PRESENT', 'ABSENT', 'EXCUSED']);
export type TeamAttendanceStatus = z.infer<typeof teamAttendanceStatusSchema>;

export const teamEventKindSchema = z.enum(['TRAINING', 'MATCH', 'OTHER']);
export type TeamEventKind = z.infer<typeof teamEventKindSchema>;

/** Calendar day, `YYYY-MM-DD`. Seasons are whole days, so no time zone. */
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a date (YYYY-MM-DD)');

// --- Seasons ----------------------------------------------------------------

const seasonBaseSchema = z.object({
  name: z.string().trim().min(1).max(40),
  startsOn: dateOnlySchema,
  endsOn: dateOnlySchema,
});

export const createTeamSeasonSchema = seasonBaseSchema.refine((v) => v.endsOn > v.startsOn, {
  path: ['endsOn'],
  message: 'The season must end after it starts',
});
export type CreateTeamSeasonInput = z.infer<typeof createTeamSeasonSchema>;

export const updateTeamSeasonSchema = seasonBaseSchema.partial();
export type UpdateTeamSeasonInput = z.infer<typeof updateTeamSeasonSchema>;

export interface TeamSeasonView {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  /** Today falls inside the season. */
  isCurrent: boolean;
  teamCount: number;
}

// --- Teams ------------------------------------------------------------------

export const createTeamSchema = z.object({
  seasonId: uuidSchema,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullish(),
  color: hexColorSchema.nullish(),
  trainerIds: z.array(uuidSchema).max(10).default([]),
});
export type CreateTeamInput = z.infer<typeof createTeamSchema>;

export const updateTeamSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullish(),
  color: hexColorSchema.nullish(),
});
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;

export const teamListQuerySchema = z.object({
  seasonId: uuidSchema.optional(),
  includeArchived: queryBooleanSchema.optional(),
  /** Only teams the caller plays or trains in (the "my teams" view). */
  mine: queryBooleanSchema.optional(),
});
export type TeamListQuery = z.infer<typeof teamListQuerySchema>;

export const teamRosterAddSchema = z.object({ memberId: uuidSchema });
export type TeamRosterAddInput = z.infer<typeof teamRosterAddSchema>;

export const teamStaffInputSchema = z.object({ role: teamStaffRoleSchema });
export type TeamStaffInput = z.infer<typeof teamStaffInputSchema>;

export const teamCandidateQuerySchema = z.object({ q: z.string().trim().min(2).max(100) });
export type TeamCandidateQuery = z.infer<typeof teamCandidateQuerySchema>;

export const teamRolloverSchema = z.object({
  seasonId: uuidSchema,
  keepRoster: z.boolean().default(true),
  keepStaff: z.boolean().default(true),
});
export type TeamRolloverInput = z.infer<typeof teamRolloverSchema>;

export type TeamWarning = 'NO_TRAINER' | 'EMPTY_ROSTER';

export interface TeamSessionSummary {
  id: string;
  kind: TeamEventKind;
  title: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  locationName: string | null;
  status: 'PUBLISHED' | 'CANCELLED' | 'DRAFT' | 'COMPLETED';
  /** The caller's answer to "will you be there?", if they gave one. */
  myAvailability: 'YES' | 'NO' | 'MAYBE' | null;
}

export interface TeamSummary {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  season: { id: string; name: string };
  groupId: string;
  rosterCount: number;
  staff: Array<{ memberId: string; displayName: string; role: TeamStaffRole }>;
  archived: boolean;
  warnings: TeamWarning[];
  /** null for a board member who is not on the team. */
  myRole: TeamMyRole | null;
  nextSession: TeamSessionSummary | null;
}

export interface TeamRosterEntry {
  memberId: string;
  displayName: string;
  /** Only when the member consented to photos. */
  photoUrl: string | null;
  role: TeamMyRole;
  since: string;
  /** Contact details are for staff and the board only. */
  email: string | null;
  phone: string | null;
}

export interface TeamAccessView {
  /** Edit the team itself, its roster and its trainings (trainer, board). */
  canManage: boolean;
  /** Mark attendance (trainer, captain, board). */
  canTakeAttendance: boolean;
  /** Change season, staff, archive (board only). */
  canAdminister: boolean;
}

export interface TeamDetail extends TeamSummary {
  access: TeamAccessView;
  roster: TeamRosterEntry[];
  /** Trainer contact for the whole team, even when the roster hides contacts. */
  contacts: Array<{
    memberId: string;
    displayName: string;
    role: TeamStaffRole;
    photoUrl: string | null;
    email: string | null;
    phone: string | null;
  }>;
  previousTeamId: string | null;
  /** Privacy mode: the roster holds only the staff and the caller (`rosterCount` stays). */
  rosterHidden: boolean;
}

export interface TeamCandidate {
  memberId: string;
  displayName: string;
}

// --- Trainings --------------------------------------------------------------

export const createTrainingSchema = z
  .object({
    kind: teamEventKindSchema.default('TRAINING'),
    title: z.string().trim().max(200).nullish(),
    startsAt: z.coerce.date(),
    durationMinutes: z
      .number()
      .int()
      .min(5)
      .max(60 * 12)
      .default(90),
    locationName: z.string().trim().max(200).nullish(),
    locationAddress: z.string().trim().max(300).nullish(),
    description: z.string().trim().max(2000).nullish(),
    timezone: z.string().min(1).max(64).default('Europe/Amsterdam'),
    /** Repeat every week on the same weekday until `until`. */
    repeatWeekly: z.boolean().default(false),
    until: z.coerce.date().nullish(),
  })
  .superRefine((value, ctx) => {
    if (value.repeatWeekly && !value.until) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['until'],
        message: 'Choose when the weekly training stops',
      });
    }
    if (value.until && value.until <= value.startsAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['until'],
        message: 'The last date must be after the first training',
      });
    }
  });
export type CreateTrainingInput = z.infer<typeof createTrainingSchema>;

export const updateTrainingSchema = z.object({
  startsAt: z.coerce.date().optional(),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(60 * 12)
    .optional(),
  locationName: z.string().trim().max(200).nullish(),
  locationAddress: z.string().trim().max(300).nullish(),
  description: z.string().trim().max(2000).nullish(),
  /** Tell the team when the time or place changes. */
  notify: z.boolean().default(true),
});
export type UpdateTrainingInput = z.infer<typeof updateTrainingSchema>;

export const cancelTrainingSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  notify: z.boolean().default(true),
});
export type CancelTrainingInput = z.infer<typeof cancelTrainingSchema>;

export const trainingListQuerySchema = z.object({
  scope: z.enum(['upcoming', 'past']).default('upcoming'),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type TrainingListQuery = z.infer<typeof trainingListQuerySchema>;

export const trainingAvailabilitySchema = z.object({
  response: availabilityResponseSchema,
  comment: z.string().trim().max(300).optional(),
});
export type TrainingAvailabilityInput = z.infer<typeof trainingAvailabilitySchema>;

export const teamAttendanceEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        memberId: uuidSchema,
        /** null clears the mark ("not marked yet"). */
        status: teamAttendanceStatusSchema.nullable(),
        reason: z.string().trim().max(200).nullish(),
      }),
    )
    .min(1)
    .max(300),
});
export type TeamAttendanceEntriesInput = z.infer<typeof teamAttendanceEntriesSchema>;

export interface TeamTrainingView extends TeamSessionSummary {
  seriesId: string | null;
  description: string | null;
  locationAddress: string | null;
  cancellationReason: string | null;
  availability: { yes: number; no: number; maybe: number; unanswered: number };
  attendance: { present: number; absent: number; excused: number; unmarked: number };
  /** How many people the roster had at the time (current roster for future sessions). */
  expected: number;
}

export interface TeamAttendanceRow {
  memberId: string;
  displayName: string;
  photoUrl: string | null;
  role: TeamMyRole;
  availability: 'YES' | 'NO' | 'MAYBE' | null;
  availabilityComment: string | null;
  status: TeamAttendanceStatus | null;
  reason: string | null;
  /** Streak of unexcused absences before this training (for a gentle nudge). */
  recentAbsences: number;
}

export interface TeamAttendanceSheet {
  training: TeamTrainingView;
  rows: TeamAttendanceRow[];
}

// --- Season overview --------------------------------------------------------

export interface TeamOverviewMember {
  memberId: string;
  displayName: string;
  role: TeamMyRole;
  present: number;
  absent: number;
  excused: number;
  /** Trainings held while this person was on the roster. */
  counted: number;
  /** present / (present + absent), excused trainings do not count against anyone. */
  rate: number | null;
  /** Unexcused absences in a row, most recent first. */
  absentStreak: number;
  lastPresentAt: string | null;
  /** One entry per held training, oldest first, aligned with `TeamOverview.held`. null = not marked. */
  history: Array<TeamAttendanceStatus | null>;
}

export interface TeamOverview {
  seasonId: string;
  sessionsHeld: number;
  averageAttendance: number | null;
  /** From this many unexcused absences in a row a member is flagged. */
  streakThreshold: number;
  members: TeamOverviewMember[];
  /** Trainings that took place and had attendance taken, oldest first. */
  held: Array<{
    id: string;
    startsAt: string;
    title: string;
    present: number;
    expected: number;
  }>;
}
