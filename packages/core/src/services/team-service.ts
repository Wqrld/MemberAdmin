import {
  PERMISSIONS,
  type CancelTrainingInput,
  type CreateTeamInput,
  type CreateTeamSeasonInput,
  type CreateTrainingInput,
  type Permission,
  type TeamAccessView,
  type TeamAttendanceEntriesInput,
  type TeamAttendanceRow,
  type TeamAttendanceSheet,
  type TeamCandidate,
  type TeamDetail,
  type TeamEventKind,
  type TeamListQuery,
  type TeamMyRole,
  type TeamOverview,
  type TeamOverviewMember,
  type TeamRolloverInput,
  type TeamRosterEntry,
  type TeamSeasonView,
  type TeamSessionSummary,
  type TeamStaffRole,
  type TeamSummary,
  type TeamTrainingView,
  type TeamWarning,
  type TrainingAvailabilityInput,
  type TrainingListQuery,
  type UpdateTeamInput,
  type UpdateTeamSeasonInput,
  type UpdateTrainingInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { can } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { ports } from '../ports';
import {
  cancelActivity,
  createActivity,
  formatWhen,
  publishActivity,
  slugify,
  updateActivity,
} from './activity-service';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { csvCell } from './full-export';
import { currentGroupMembership } from './group-membership';
import { queueEmail } from './mailer';
import { privacyRestrictedError, privacyRestricts } from './privacy-service';
import { createSeries } from './series-service';
import { setAvailability } from './signup-service';

/**
 * Teams. A team is a member group (the roster, with start and end dates) plus a
 * season and staff. Trainings are ordinary activities with `teamId` set,
 * restricted to the team's group, where members answer "will you be there?"
 * instead of signing up. See docs/teams.md.
 *
 * Authorisation is per team, not global: a trainer manages the teams they
 * train. `resolveAccess` is the single place that decides.
 */

/** From this many unexcused absences in a row someone is flagged to the trainer. */
export const ABSENCE_STREAK_THRESHOLD = 3;

// --- small helpers ----------------------------------------------------------

const EVENT_LABELS: Record<TeamEventKind, { nl: string; en: string }> = {
  TRAINING: { nl: 'Training', en: 'Training' },
  MATCH: { nl: 'Wedstrijd', en: 'Match' },
  OTHER: { nl: 'Overig', en: 'Other' },
};

/** The category label is what the agenda shows, so it is stored localised. */
function eventLabel(kind: TeamEventKind, locale: string): string {
  return locale.toLowerCase().startsWith('nl') ? EVENT_LABELS[kind].nl : EVENT_LABELS[kind].en;
}

export function eventKindOf(category: string | null): TeamEventKind {
  const value = category?.trim().toLowerCase();
  if (value === 'wedstrijd' || value === 'match') return 'MATCH';
  if (value === 'overig' || value === 'other') return 'OTHER';
  return 'TRAINING';
}

const dayStart = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const isoDay = (date: Date): string => date.toISOString().slice(0, 10);

function weekdayCode(date: Date, timezone: string): string {
  const short = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: timezone }).format(
    date,
  );
  return short.slice(0, 2).toUpperCase();
}

function mustBeMember(ctx: ServiceContext): string {
  if (ctx.actor.type !== 'MEMBER') {
    throw new ForbiddenError('Teams are only available to signed-in members', 'member_required');
  }
  return ctx.actor.memberId;
}

/**
 * Lends the caller permissions for one team-scoped call, after `resolveAccess`
 * has proven they hold the team role. Audit still names the real member.
 */
function lend(ctx: ServiceContext, permissions: Permission[]): ServiceContext {
  if (ctx.actor.type !== 'MEMBER') return ctx;
  return {
    ...ctx,
    actor: {
      ...ctx.actor,
      permissions: [...new Set([...ctx.actor.permissions, ...permissions])],
    },
  };
}

const memberSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
  email: true,
  phone: true,
  photoConsent: true,
  photoFile: { select: { storageKey: true } },
} satisfies Prisma.MemberSelect;
type MemberRow = Prisma.MemberGetPayload<{ select: typeof memberSelect }>;

/** Photos only where the member consented. Consent is the whole rule. */
function photoOf(member: MemberRow): string | null {
  return member.photoConsent && member.photoFile
    ? ports.storage().publicUrl(member.photoFile.storageKey)
    : null;
}

const teamSelect = {
  id: true,
  name: true,
  description: true,
  groupId: true,
  previousTeamId: true,
  archivedAt: true,
  season: { select: { id: true, name: true, startsOn: true, endsOn: true } },
  group: { select: { color: true } },
  staff: { select: { memberId: true, role: true, member: { select: memberSelect } } },
} satisfies Prisma.TeamSelect;
type TeamRow = Prisma.TeamGetPayload<{ select: typeof teamSelect }>;

interface TeamAccess extends TeamAccessView {
  role: TeamMyRole | null;
  canView: boolean;
}

async function resolveAccess(ctx: ServiceContext, team: TeamRow): Promise<TeamAccess> {
  const memberId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  const staff = memberId ? team.staff.find((row) => row.memberId === memberId) : undefined;
  let role: TeamMyRole | null = staff?.role ?? null;
  if (!role && memberId) {
    const onRoster = await forTenant(ctx.tenant.id).memberGroupMembership.count({
      where: { groupId: team.groupId, memberId, ...currentGroupMembership() },
    });
    if (onRoster > 0) role = 'PLAYER';
  }
  return accessFor(ctx, role);
}

function accessFor(ctx: ServiceContext, role: TeamMyRole | null): TeamAccess {
  const administer = can(ctx.actor, PERMISSIONS.GROUPS_WRITE);
  // The seeded Trainer role already schedules activities for the whole
  // association; teams must not narrow what a role grants.
  const manage = administer || can(ctx.actor, PERMISSIONS.ACTIVITIES_WRITE) || role === 'TRAINER';
  const attendance = manage || can(ctx.actor, PERMISSIONS.SIGNUPS_MANAGE) || role === 'CAPTAIN';
  return {
    role,
    canAdminister: administer,
    canManage: manage,
    canTakeAttendance: attendance,
    canView: attendance || can(ctx.actor, PERMISSIONS.MEMBERS_READ) || role !== null,
  };
}

/** A team the caller may not see does not exist, as far as they can tell. */
async function loadTeam(
  ctx: ServiceContext,
  teamId: string,
): Promise<{ team: TeamRow; access: TeamAccess }> {
  const team = await forTenant(ctx.tenant.id).team.findFirst({
    where: { id: teamId },
    select: teamSelect,
  });
  if (!team) throw new NotFoundError('Team');
  const access = await resolveAccess(ctx, team);
  if (!access.canView) throw new NotFoundError('Team');
  return { team, access };
}

function assertCan(allowed: boolean, message: string): void {
  if (!allowed) throw new ForbiddenError(message, 'missing_team_role');
}

function assertActive(team: TeamRow): void {
  if (team.archivedAt) throw new ConflictError('team.archived', 'This team is archived');
}

// --- seasons ----------------------------------------------------------------

function seasonView(
  row: { id: string; name: string; startsOn: Date; endsOn: Date; _count?: { teams: number } },
  today: Date,
): TeamSeasonView {
  return {
    id: row.id,
    name: row.name,
    startsOn: isoDay(row.startsOn),
    endsOn: isoDay(row.endsOn),
    isCurrent: row.startsOn <= today && today <= row.endsOn,
    teamCount: row._count?.teams ?? 0,
  };
}

export async function listSeasons(ctx: ServiceContext): Promise<TeamSeasonView[]> {
  mustBeMember(ctx);
  const rows = await forTenant(ctx.tenant.id).teamSeason.findMany({
    orderBy: { startsOn: 'desc' },
    select: {
      id: true,
      name: true,
      startsOn: true,
      endsOn: true,
      _count: { select: { teams: true } },
    },
  });
  const today = dayStart(isoDay(new Date()));
  return rows.map((row) => seasonView(row, today));
}

export async function createSeason(
  ctx: ServiceContext,
  input: CreateTeamSeasonInput,
): Promise<TeamSeasonView> {
  assertCan(can(ctx.actor, PERMISSIONS.GROUPS_WRITE), 'Only the board can create seasons');
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const taken = await uow.tx.teamSeason.findUnique({
      where: { tenantId_name: { tenantId: ctx.tenant.id, name: input.name } },
      select: { id: true },
    });
    if (taken) throw new ConflictError('team.season_exists', 'A season with this name exists');
    const row = await uow.tx.teamSeason.create({
      data: {
        tenantId: ctx.tenant.id,
        name: input.name,
        startsOn: dayStart(input.startsOn),
        endsOn: dayStart(input.endsOn),
      },
      select: { id: true, name: true, startsOn: true, endsOn: true },
    });
    await recordAudit(uow, ctx, {
      action: 'team_season.created',
      entityType: 'TeamSeason',
      entityId: row.id,
      after: { name: row.name },
    });
    return seasonView(row, dayStart(isoDay(new Date())));
  });
}

export async function updateSeason(
  ctx: ServiceContext,
  seasonId: string,
  input: UpdateTeamSeasonInput,
): Promise<TeamSeasonView> {
  assertCan(can(ctx.actor, PERMISSIONS.GROUPS_WRITE), 'Only the board can edit seasons');
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.teamSeason.findUnique({
      where: { id: seasonId },
      select: { name: true, startsOn: true, endsOn: true },
    });
    if (!before) throw new NotFoundError('Season');
    const startsOn = input.startsOn ? dayStart(input.startsOn) : before.startsOn;
    const endsOn = input.endsOn ? dayStart(input.endsOn) : before.endsOn;
    if (endsOn <= startsOn) {
      throw new ValidationError('The season must end after it starts', [
        { path: 'endsOn', message: 'The season must end after it starts' },
      ]);
    }
    const row = await uow.tx.teamSeason.update({
      where: { id: seasonId },
      data: { name: input.name ?? before.name, startsOn, endsOn },
      select: { id: true, name: true, startsOn: true, endsOn: true },
    });
    await recordAudit(uow, ctx, {
      action: 'team_season.updated',
      entityType: 'TeamSeason',
      entityId: seasonId,
      before: { name: before.name },
      after: { name: row.name },
    });
    return seasonView(row, dayStart(isoDay(new Date())));
  });
}

// --- listing ----------------------------------------------------------------

type SessionRow = {
  id: string;
  title: string;
  category: string | null;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  locationName: string | null;
  status: 'PUBLISHED' | 'CANCELLED' | 'DRAFT' | 'COMPLETED';
};

function toSession(row: SessionRow, mine: 'YES' | 'NO' | 'MAYBE' | null): TeamSessionSummary {
  return {
    id: row.id,
    kind: eventKindOf(row.category),
    title: row.title,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    timezone: row.timezone,
    locationName: row.locationName,
    status: row.status,
    myAvailability: mine,
  };
}

const sessionSelect = {
  id: true,
  title: true,
  category: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  locationName: true,
  status: true,
} satisfies Prisma.ActivitySelect;

async function summarise(ctx: ServiceContext, teams: TeamRow[]): Promise<TeamSummary[]> {
  if (teams.length === 0) return [];
  const db = forTenant(ctx.tenant.id);
  const memberId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  const groupIds = teams.map((team) => team.groupId);
  const teamIds = teams.map((team) => team.id);

  const [counts, mine, upcoming] = await Promise.all([
    db.memberGroupMembership.groupBy({
      by: ['groupId'],
      where: {
        groupId: { in: groupIds },
        member: { deletedAt: null },
        ...currentGroupMembership(),
      },
      _count: { _all: true },
    }),
    memberId
      ? db.memberGroupMembership.findMany({
          where: { groupId: { in: groupIds }, memberId, ...currentGroupMembership() },
          select: { groupId: true },
        })
      : Promise.resolve([]),
    db.activity.findMany({
      where: { teamId: { in: teamIds }, status: 'PUBLISHED', endsAt: { gte: new Date() } },
      orderBy: [{ teamId: 'asc' }, { startsAt: 'asc' }],
      distinct: ['teamId'],
      select: { ...sessionSelect, teamId: true },
    }),
  ]);
  const answers =
    memberId && upcoming.length
      ? await db.activityAvailability.findMany({
          where: { memberId, activityId: { in: upcoming.map((row) => row.id) } },
          select: { activityId: true, response: true },
        })
      : [];

  const rosterCount = new Map(counts.map((row) => [row.groupId, row._count._all]));
  const playerOf = new Set(mine.map((row) => row.groupId));
  const answerOf = new Map(answers.map((row) => [row.activityId, row.response]));
  const nextOf = new Map(upcoming.map((row) => [row.teamId, row]));

  return teams.map((team) => {
    const roster = rosterCount.get(team.groupId) ?? 0;
    const staffRole = memberId
      ? team.staff.find((row) => row.memberId === memberId)?.role
      : undefined;
    const next = nextOf.get(team.id);
    const warnings: TeamWarning[] = [];
    if (!team.staff.some((row) => row.role === 'TRAINER')) warnings.push('NO_TRAINER');
    if (roster === 0) warnings.push('EMPTY_ROSTER');
    return {
      id: team.id,
      name: team.name,
      description: team.description,
      color: team.group.color,
      season: { id: team.season.id, name: team.season.name },
      groupId: team.groupId,
      rosterCount: roster,
      staff: team.staff
        .map((row) => ({
          memberId: row.memberId,
          displayName: displayName(row.member),
          role: row.role,
        }))
        .sort((a, b) =>
          a.role === b.role
            ? a.displayName.localeCompare(b.displayName)
            : a.role === 'TRAINER'
              ? -1
              : 1,
        ),
      archived: team.archivedAt !== null,
      warnings,
      myRole: staffRole ?? (playerOf.has(team.groupId) ? 'PLAYER' : null),
      nextSession: next ? toSession(next, answerOf.get(next.id) ?? null) : null,
    };
  });
}

/** The season people mean by default: the one running now, else the next, else the latest. */
async function defaultSeasonId(ctx: ServiceContext): Promise<string | null> {
  const seasons = await forTenant(ctx.tenant.id).teamSeason.findMany({
    orderBy: { startsOn: 'asc' },
    select: { id: true, startsOn: true, endsOn: true },
  });
  const today = dayStart(isoDay(new Date()));
  return (
    seasons.find((s) => s.startsOn <= today && today <= s.endsOn)?.id ??
    seasons.find((s) => s.startsOn > today)?.id ??
    seasons.at(-1)?.id ??
    null
  );
}

/**
 * Teams the caller may see. The board (and anyone who can read members) sees
 * every team of the season; everyone else only the teams they are on.
 */
export async function listTeams(
  ctx: ServiceContext,
  query: TeamListQuery & { mine?: boolean | undefined },
): Promise<TeamSummary[]> {
  const memberId = mustBeMember(ctx);
  const broad =
    can(ctx.actor, PERMISSIONS.GROUPS_WRITE) || can(ctx.actor, PERMISSIONS.MEMBERS_READ);
  const onlyMine = query.mine || !broad;

  const where: Prisma.TeamWhereInput = {
    ...(query.includeArchived ? {} : { archivedAt: null }),
  };
  if (onlyMine && !query.seasonId) {
    // "My teams" are the ones of seasons that have not ended yet.
    where.season = { endsOn: { gte: dayStart(isoDay(new Date())) } };
  } else {
    const seasonId = query.seasonId ?? (await defaultSeasonId(ctx));
    if (!seasonId) return [];
    where.seasonId = seasonId;
  }
  if (onlyMine) {
    where.OR = [
      { staff: { some: { memberId } } },
      { group: { memberships: { some: { memberId, ...currentGroupMembership() } } } },
    ];
  }
  const teams = await forTenant(ctx.tenant.id).team.findMany({
    where,
    orderBy: [{ season: { startsOn: 'desc' } }, { name: 'asc' }],
    select: teamSelect,
  });
  return summarise(ctx, teams);
}

// --- detail -----------------------------------------------------------------

export async function getTeam(ctx: ServiceContext, teamId: string): Promise<TeamDetail> {
  const { team, access } = await loadTeam(ctx, teamId);
  const [summary] = await summarise(ctx, [team]);
  const rows = await forTenant(ctx.tenant.id).memberGroupMembership.findMany({
    where: { groupId: team.groupId, member: { deletedAt: null }, ...currentGroupMembership() },
    select: { startedAt: true, member: { select: memberSelect } },
  });

  const contactsVisible = access.canTakeAttendance;
  const entries = new Map<string, TeamRosterEntry>();
  for (const row of rows) {
    entries.set(row.member.id, {
      memberId: row.member.id,
      displayName: displayName(row.member),
      photoUrl: photoOf(row.member),
      role: 'PLAYER',
      since: row.startedAt.toISOString(),
      email: contactsVisible ? row.member.email : null,
      phone: contactsVisible ? row.member.phone : null,
    });
  }
  for (const staff of team.staff) {
    const existing = entries.get(staff.memberId);
    entries.set(staff.memberId, {
      memberId: staff.memberId,
      displayName: displayName(staff.member),
      photoUrl: photoOf(staff.member),
      role: staff.role,
      since: existing?.since ?? new Date(0).toISOString(),
      email: contactsVisible ? staff.member.email : null,
      phone: contactsVisible ? staff.member.phone : null,
    });
  }
  // Privacy mode: players see the staff and themselves; the staff take attendance and see all.
  const rosterHidden =
    !access.canTakeAttendance && (await privacyRestricts(ctx, [PERMISSIONS.GROUPS_WRITE]));
  if (rosterHidden) {
    const selfId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
    for (const [id, entry] of entries) {
      if (entry.role === 'PLAYER' && id !== selfId) entries.delete(id);
    }
  }
  const order: Record<TeamMyRole, number> = { TRAINER: 0, CAPTAIN: 1, PLAYER: 2 };
  const roster = [...entries.values()].sort(
    (a, b) => order[a.role] - order[b.role] || a.displayName.localeCompare(b.displayName),
  );

  return {
    ...summary!,
    access: {
      canManage: access.canManage,
      canTakeAttendance: access.canTakeAttendance,
      canAdminister: access.canAdminister,
    },
    roster,
    // Staff opted in by taking the role, so their contact details are shown to the whole team.
    contacts: team.staff
      .map((staff) => ({
        memberId: staff.memberId,
        displayName: displayName(staff.member),
        role: staff.role,
        photoUrl: photoOf(staff.member),
        email: staff.member.email,
        phone: staff.member.phone,
      }))
      .sort((a, b) => (a.role === b.role ? 0 : a.role === 'TRAINER' ? -1 : 1)),
    previousTeamId: team.previousTeamId,
    rosterHidden,
  };
}

// --- create / update / archive / rollover -----------------------------------

const groupNameFor = (name: string, season: string) => `${name} ${season}`;

async function uniqueGroupSlug(uow: UnitOfWork, tenantId: string, base: string): Promise<string> {
  const root = slugify(base).slice(0, 70);
  for (let attempt = 0; attempt < 20; attempt++) {
    const slug = attempt === 0 ? root : `${root}-${attempt + 1}`;
    const taken = await uow.tx.memberGroup.findUnique({
      where: { tenantId_slug: { tenantId, slug } },
      select: { id: true },
    });
    if (!taken) return slug;
  }
  throw new ConflictError('group.slug_taken', 'Could not find a free name for this team');
}

export async function createTeam(ctx: ServiceContext, input: CreateTeamInput): Promise<TeamDetail> {
  assertCan(can(ctx.actor, PERMISSIONS.GROUPS_WRITE), 'Only the board can create teams');

  const teamId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const season = await uow.tx.teamSeason.findUnique({
      where: { id: input.seasonId },
      select: { id: true, name: true },
    });
    if (!season) throw new NotFoundError('Season');
    const trainers = [...new Set(input.trainerIds)];
    if (trainers.length) {
      const found = await uow.tx.member.count({ where: { id: { in: trainers }, deletedAt: null } });
      if (found !== trainers.length) throw new NotFoundError('Member');
    }

    const name = groupNameFor(input.name, season.name);
    const group = await uow.tx.memberGroup.create({
      data: {
        tenantId: ctx.tenant.id,
        kind: 'GROUP',
        name,
        slug: await uniqueGroupSlug(uow, ctx.tenant.id, name),
        color: input.color ?? null,
        description: input.description ?? null,
      },
      select: { id: true },
    });
    const team = await uow.tx.team.create({
      data: {
        tenantId: ctx.tenant.id,
        seasonId: season.id,
        groupId: group.id,
        name: input.name,
        description: input.description ?? null,
      },
      select: { id: true },
    });
    if (trainers.length) {
      await uow.tx.teamStaff.createMany({
        data: trainers.map((memberId) => ({
          tenantId: ctx.tenant.id,
          teamId: team.id,
          memberId,
          role: 'TRAINER' as const,
        })),
      });
    }
    await recordAudit(uow, ctx, {
      action: 'team.created',
      entityType: 'Team',
      entityId: team.id,
      after: { name: input.name, season: season.name },
    });
    return team.id;
  });
  return getTeam(ctx, teamId);
}

export async function updateTeam(
  ctx: ServiceContext,
  teamId: string,
  input: UpdateTeamInput,
): Promise<TeamDetail> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can edit this team');
  assertActive(team);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const name = input.name ?? team.name;
    await uow.tx.team.update({
      where: { id: teamId },
      data: {
        name,
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });
    // The group is the roster everywhere else in the product, so it follows the team.
    await uow.tx.memberGroup.update({
      where: { id: team.groupId },
      data: {
        name: groupNameFor(name, team.season.name),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'team.updated',
      entityType: 'Team',
      entityId: teamId,
      before: { name: team.name, description: team.description },
      after: { name, description: input.description ?? team.description },
    });
  });
  return getTeam(ctx, teamId);
}

export async function archiveTeam(ctx: ServiceContext, teamId: string): Promise<void> {
  const { access } = await loadTeam(ctx, teamId);
  assertCan(access.canAdminister, 'Only the board can archive a team');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.team.update({ where: { id: teamId }, data: { archivedAt: new Date() } });
    await recordAudit(uow, ctx, { action: 'team.archived', entityType: 'Team', entityId: teamId });
  });
}

export async function restoreTeam(ctx: ServiceContext, teamId: string): Promise<void> {
  const { access } = await loadTeam(ctx, teamId);
  assertCan(access.canAdminister, 'Only the board can restore a team');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.team.update({ where: { id: teamId }, data: { archivedAt: null } });
    await recordAudit(uow, ctx, { action: 'team.restored', entityType: 'Team', entityId: teamId });
  });
}

/**
 * Starts the same team in another season: a new group, the staff, and the
 * players who are still active. Skipped players (alumni, inactive, trashed)
 * are counted so the board can see who did not make the move.
 */
export async function rolloverTeam(
  ctx: ServiceContext,
  teamId: string,
  input: TeamRolloverInput,
): Promise<{ teamId: string; copied: number; skipped: number }> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canAdminister, 'Only the board can roll a team over');

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const season = await uow.tx.teamSeason.findUnique({
      where: { id: input.seasonId },
      select: { id: true, name: true },
    });
    if (!season) throw new NotFoundError('Season');
    if (season.id === team.season.id) {
      throw new ConflictError('team.same_season', 'Choose a different season');
    }
    const already = await uow.tx.team.findFirst({
      where: { previousTeamId: teamId, seasonId: season.id },
      select: { id: true },
    });
    if (already) {
      throw new ConflictError(
        'team.already_rolled_over',
        'This team already exists in that season',
      );
    }

    const name = groupNameFor(team.name, season.name);
    const group = await uow.tx.memberGroup.create({
      data: {
        tenantId: ctx.tenant.id,
        kind: 'GROUP',
        name,
        slug: await uniqueGroupSlug(uow, ctx.tenant.id, name),
        color: team.group.color,
        description: team.description,
      },
      select: { id: true },
    });
    const created = await uow.tx.team.create({
      data: {
        tenantId: ctx.tenant.id,
        seasonId: season.id,
        groupId: group.id,
        name: team.name,
        description: team.description,
        previousTeamId: team.id,
      },
      select: { id: true },
    });

    let copied = 0;
    let skipped = 0;
    if (input.keepRoster) {
      const rows = await uow.tx.memberGroupMembership.findMany({
        where: { groupId: team.groupId, member: { deletedAt: null }, ...currentGroupMembership() },
        select: { memberId: true, member: { select: { status: true } } },
      });
      const keep = rows.filter((row) => row.member.status === 'ACTIVE');
      skipped = rows.length - keep.length;
      copied = keep.length;
      if (keep.length) {
        await uow.tx.memberGroupMembership.createMany({
          data: keep.map((row) => ({
            tenantId: ctx.tenant.id,
            groupId: group.id,
            memberId: row.memberId,
            addedBy: actorId(ctx.actor),
          })),
        });
      }
    }
    if (input.keepStaff && team.staff.length) {
      await uow.tx.teamStaff.createMany({
        data: team.staff.map((row) => ({
          tenantId: ctx.tenant.id,
          teamId: created.id,
          memberId: row.memberId,
          role: row.role,
        })),
      });
    }
    await recordAudit(uow, ctx, {
      action: 'team.rolled_over',
      entityType: 'Team',
      entityId: created.id,
      after: { from: team.id, season: season.name, copied, skipped },
    });
    return { teamId: created.id, copied, skipped };
  });
}

// --- staff and roster -------------------------------------------------------

export async function setTeamStaff(
  ctx: ServiceContext,
  teamId: string,
  memberId: string,
  role: TeamStaffRole,
): Promise<void> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canAdminister, 'Only the board can assign trainers');
  assertActive(team);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError('Member');
    await uow.tx.teamStaff.upsert({
      where: { tenantId_teamId_memberId: { tenantId: ctx.tenant.id, teamId, memberId } },
      create: { tenantId: ctx.tenant.id, teamId, memberId, role },
      update: { role },
    });
    await recordAudit(uow, ctx, {
      action: 'team.staff_set',
      entityType: 'Team',
      entityId: teamId,
      after: { memberId, role },
    });
  });
}

export async function removeTeamStaff(
  ctx: ServiceContext,
  teamId: string,
  memberId: string,
): Promise<void> {
  const { access } = await loadTeam(ctx, teamId);
  assertCan(access.canAdminister, 'Only the board can remove trainers');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const { count } = await uow.tx.teamStaff.deleteMany({ where: { teamId, memberId } });
    if (count === 0) throw new NotFoundError('Team staff');
    await recordAudit(uow, ctx, {
      action: 'team.staff_removed',
      entityType: 'Team',
      entityId: teamId,
      before: { memberId },
    });
  });
}

export async function addPlayer(
  ctx: ServiceContext,
  teamId: string,
  memberId: string,
): Promise<void> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can change the roster');
  assertActive(team);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!member) throw new NotFoundError('Member');
    if (member.status !== 'ACTIVE') {
      throw new ValidationError('Only active members can join a team', [
        { path: 'memberId', message: 'Not an active member' },
      ]);
    }
    const key = {
      tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId: team.groupId, memberId },
    };
    const existing = await uow.tx.memberGroupMembership.findUnique({
      where: key,
      select: { endedAt: true },
    });
    if (existing && (!existing.endedAt || existing.endedAt > new Date())) {
      throw new ConflictError('team.already_member', 'Already on the roster');
    }
    const now = new Date();
    await uow.tx.memberGroupMembership.upsert({
      where: key,
      create: {
        tenantId: ctx.tenant.id,
        groupId: team.groupId,
        memberId,
        startedAt: now,
        addedBy: actorId(ctx.actor),
      },
      update: { startedAt: now, endedAt: null },
    });
    await recordAudit(uow, ctx, {
      action: 'team.player_added',
      entityType: 'Team',
      entityId: teamId,
      after: { memberId },
    });
  });
}

/** Ends the membership (history and past attendance stay). */
export async function removePlayer(
  ctx: ServiceContext,
  teamId: string,
  memberId: string,
): Promise<void> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can change the roster');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const { count } = await uow.tx.memberGroupMembership.updateMany({
      where: { groupId: team.groupId, memberId, ...currentGroupMembership() },
      data: { endedAt: new Date() },
    });
    if (count === 0) throw new NotFoundError('Player');
    await recordAudit(uow, ctx, {
      action: 'team.player_removed',
      entityType: 'Team',
      entityId: teamId,
      before: { memberId },
    });
  });
}

/**
 * Name-only search so a trainer can add players without holding members:read.
 * Contact details never leave this function.
 */
export async function searchCandidates(
  ctx: ServiceContext,
  teamId: string,
  q: string,
): Promise<TeamCandidate[]> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can add players');
  // A name search over every member is a directory probe: board only in privacy mode.
  if (await privacyRestricts(ctx, [PERMISSIONS.GROUPS_WRITE])) {
    throw privacyRestrictedError('Searching members');
  }
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 4);
  const rows = await forTenant(ctx.tenant.id).member.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      AND: terms.map((term) => ({
        OR: [
          { firstName: { contains: term, mode: 'insensitive' as const } },
          { preferredName: { contains: term, mode: 'insensitive' as const } },
          { lastName: { contains: term, mode: 'insensitive' as const } },
        ],
      })),
      groupMemberships: { none: { groupId: team.groupId, ...currentGroupMembership() } },
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    take: 8,
    select: { id: true, firstName: true, preferredName: true, namePrefix: true, lastName: true },
  });
  return rows.map((row) => ({ memberId: row.id, displayName: displayName(row) }));
}

// --- trainings --------------------------------------------------------------

type ExpectedMember = { member: MemberRow; startedAt: Date; endedAt: Date | null };

/**
 * The moment whose roster a training expects: its end if it is over, otherwise
 * now. So a player added during tonight's training is on tonight's sheet.
 */
function expectedAt(training: { endsAt: Date }, now = new Date()): Date {
  return training.endsAt < now ? training.endsAt : now;
}

/** Everyone the roster expected at a moment in time (joined before, not yet left). */
async function rosterAt(ctx: ServiceContext, groupId: string, at: Date): Promise<ExpectedMember[]> {
  return forTenant(ctx.tenant.id).memberGroupMembership.findMany({
    where: { groupId, member: { deletedAt: null }, ...currentGroupMembership(at) },
    select: { startedAt: true, endedAt: true, member: { select: memberSelect } },
  });
}

async function loadTraining(ctx: ServiceContext, teamId: string, activityId: string) {
  const activity = await forTenant(ctx.tenant.id).activity.findFirst({
    where: { id: activityId, teamId },
    select: {
      ...sessionSelect,
      seriesId: true,
      description: true,
      locationAddress: true,
      cancellationReason: true,
    },
  });
  if (!activity) throw new NotFoundError('Training');
  return activity;
}

async function trainingViews(
  ctx: ServiceContext,
  team: TeamRow,
  rows: Array<Awaited<ReturnType<typeof loadTraining>>>,
): Promise<TeamTrainingView[]> {
  if (rows.length === 0) return [];
  const db = forTenant(ctx.tenant.id);
  const memberId = ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null;
  const ids = rows.map((row) => row.id);
  const [availability, marks, memberships, mine] = await Promise.all([
    db.activityAvailability.groupBy({
      by: ['activityId', 'response'],
      where: { activityId: { in: ids }, member: { deletedAt: null } },
      _count: { _all: true },
    }),
    db.teamAttendance.groupBy({
      by: ['activityId', 'status'],
      where: { activityId: { in: ids } },
      _count: { _all: true },
    }),
    db.memberGroupMembership.findMany({
      where: { groupId: team.groupId, member: { deletedAt: null } },
      select: { startedAt: true, endedAt: true },
    }),
    memberId
      ? db.activityAvailability.findMany({
          where: { memberId, activityId: { in: ids } },
          select: { activityId: true, response: true },
        })
      : Promise.resolve([]),
  ]);
  const mineOf = new Map(mine.map((row) => [row.activityId, row.response]));

  return rows.map((row) => {
    const count = (list: typeof availability, key: string) =>
      list.find((entry) => entry.activityId === row.id && entry.response === key)?._count._all ?? 0;
    const marked = (key: string) =>
      marks.find((entry) => entry.activityId === row.id && entry.status === key)?._count._all ?? 0;
    const at = expectedAt(row);
    const expected = memberships.filter(
      (m) => m.startedAt <= at && (!m.endedAt || m.endedAt > at),
    ).length;
    const yes = count(availability, 'YES');
    const no = count(availability, 'NO');
    const maybe = count(availability, 'MAYBE');
    const present = marked('PRESENT');
    const absent = marked('ABSENT');
    const excused = marked('EXCUSED');
    return {
      ...toSession(row, mineOf.get(row.id) ?? null),
      seriesId: row.seriesId,
      description: row.description,
      locationAddress: row.locationAddress,
      cancellationReason: row.cancellationReason,
      expected,
      availability: { yes, no, maybe, unanswered: Math.max(0, expected - yes - no - maybe) },
      attendance: {
        present,
        absent,
        excused,
        unmarked: Math.max(0, expected - present - absent - excused),
      },
    };
  });
}

export async function listTrainings(
  ctx: ServiceContext,
  teamId: string,
  query: TrainingListQuery,
): Promise<TeamTrainingView[]> {
  const { team } = await loadTeam(ctx, teamId);
  const now = new Date();
  const rows = await forTenant(ctx.tenant.id).activity.findMany({
    where: {
      teamId,
      status: { in: ['PUBLISHED', 'CANCELLED', 'COMPLETED'] },
      ...(query.scope === 'upcoming' ? { endsAt: { gte: now } } : { endsAt: { lt: now } }),
    },
    orderBy: { startsAt: query.scope === 'upcoming' ? 'asc' : 'desc' },
    take: query.limit,
    select: {
      ...sessionSelect,
      seriesId: true,
      description: true,
      locationAddress: true,
      cancellationReason: true,
    },
  });
  return trainingViews(ctx, team, rows);
}

export async function createTraining(
  ctx: ServiceContext,
  teamId: string,
  input: CreateTrainingInput,
): Promise<{ created: number; firstTrainingId: string | null }> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can schedule trainings');
  assertActive(team);

  const category = eventLabel(input.kind, ctx.tenant.locale);
  const title = input.title?.trim() || `${team.name} · ${category}`;
  const lent = lend(ctx, [PERMISSIONS.ACTIVITIES_WRITE, PERMISSIONS.ACTIVITIES_PUBLISH]);
  const common = {
    title,
    description: input.description ?? null,
    category,
    timezone: input.timezone,
    allDay: false,
    locationName: input.locationName ?? null,
    locationAddress: input.locationAddress ?? null,
    capacity: null,
    waitlistEnabled: false,
    requiresPayment: false,
    // Only the roster sees a team training, and they answer instead of signing up.
    visibility: 'RESTRICTED' as const,
    collectAvailability: true,
    teamId,
    audiences: [{ kind: 'GROUP' as const, id: team.groupId }],
  };

  let created = 1;
  let first: string | null = null;
  if (input.repeatWeekly) {
    const result = await createSeries(lent, {
      ...common,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(input.startsAt, input.timezone)}`,
      until: input.until ?? null,
      status: 'PUBLISHED',
    });
    created = result.created;
    first =
      (
        await forTenant(ctx.tenant.id).activity.findFirst({
          where: { seriesId: result.seriesId },
          orderBy: { startsAt: 'asc' },
          select: { id: true },
        })
      )?.id ?? null;
  } else {
    const activity = await createActivity(lent, {
      ...common,
      startsAt: input.startsAt,
      endsAt: new Date(input.startsAt.getTime() + input.durationMinutes * 60_000),
    });
    await publishActivity(lent, activity.id);
    first = activity.id;
  }
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    recordAudit(uow, ctx, {
      action: 'team.training_scheduled',
      entityType: 'Team',
      entityId: teamId,
      after: { kind: input.kind, count: created, repeatWeekly: input.repeatWeekly },
    }),
  );
  return { created, firstTrainingId: first };
}

async function teamRecipients(
  uow: UnitOfWork,
  team: TeamRow,
  exceptMemberId: string | null,
): Promise<Array<{ id: string; email: string }>> {
  const [players, staff] = await Promise.all([
    uow.tx.memberGroupMembership.findMany({
      where: { groupId: team.groupId, member: { deletedAt: null }, ...currentGroupMembership() },
      select: { member: { select: { id: true, email: true } } },
    }),
    uow.tx.teamStaff.findMany({
      where: { teamId: team.id, member: { deletedAt: null } },
      select: { member: { select: { id: true, email: true } } },
    }),
  ]);
  const byId = new Map<string, { id: string; email: string }>();
  for (const row of [...players, ...staff]) byId.set(row.member.id, row.member);
  if (exceptMemberId) byId.delete(exceptMemberId);
  return [...byId.values()];
}

export async function updateTraining(
  ctx: ServiceContext,
  teamId: string,
  activityId: string,
  input: UpdateTrainingInput,
): Promise<TeamTrainingView> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can change trainings');
  const before = await loadTraining(ctx, teamId, activityId);
  if (before.status === 'CANCELLED') {
    throw new ConflictError('activity.cancelled', 'A cancelled training cannot be changed');
  }

  const startsAt = input.startsAt ?? before.startsAt;
  const duration =
    input.durationMinutes ??
    Math.round((before.endsAt.getTime() - before.startsAt.getTime()) / 60_000);
  const endsAt = new Date(startsAt.getTime() + duration * 60_000);
  const moved =
    startsAt.getTime() !== before.startsAt.getTime() ||
    endsAt.getTime() !== before.endsAt.getTime() ||
    (input.locationName !== undefined && (input.locationName ?? null) !== before.locationName);

  await updateActivity(lend(ctx, [PERMISSIONS.ACTIVITIES_WRITE]), activityId, {
    startsAt,
    endsAt,
    ...(input.locationName !== undefined ? { locationName: input.locationName } : {}),
    ...(input.locationAddress !== undefined ? { locationAddress: input.locationAddress } : {}),
    ...(input.description !== undefined ? { description: input.description } : {}),
  } as Parameters<typeof updateActivity>[2]);

  if (moved && input.notify) {
    const after = await loadTraining(ctx, teamId, activityId);
    await withTenantTransaction(ctx.tenant.id, async (uow) => {
      const recipients = await teamRecipients(uow, team, actorId(ctx.actor));
      for (const person of recipients) {
        await queueEmail(uow, ctx, {
          template: 'team.training-moved',
          toEmail: person.email,
          memberId: person.id,
          vars: {
            title: after.title,
            whenText: formatWhen(after.startsAt, ctx.tenant.timezone, ctx.tenant.locale),
            location: after.locationName,
            url: tenantUrl(loadEnv(), ctx.tenant, `/teams/${teamId}`),
          },
        });
      }
    });
  }
  const after = await loadTraining(ctx, teamId, activityId);
  return (await trainingViews(ctx, team, [after]))[0]!;
}

export async function cancelTraining(
  ctx: ServiceContext,
  teamId: string,
  activityId: string,
  input: CancelTrainingInput,
): Promise<void> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canManage, 'Only a trainer or the board can cancel trainings');
  const training = await loadTraining(ctx, teamId, activityId);
  if (training.status === 'CANCELLED') return;

  // Nobody signs up for a team training, so the activity's own notice reaches
  // no one; the team gets the mail below instead.
  await cancelActivity(lend(ctx, [PERMISSIONS.ACTIVITIES_WRITE]), activityId, {
    notifyParticipants: false,
    ...(input.reason ? { reason: input.reason } : {}),
  });
  if (input.notify) {
    await withTenantTransaction(ctx.tenant.id, async (uow) => {
      const recipients = await teamRecipients(uow, team, actorId(ctx.actor));
      for (const person of recipients) {
        await queueEmail(uow, ctx, {
          template: 'activity.cancelled',
          toEmail: person.email,
          memberId: person.id,
          vars: {
            title: training.title,
            whenText: formatWhen(training.startsAt, ctx.tenant.timezone, ctx.tenant.locale),
            reason: input.reason ?? null,
            url: tenantUrl(loadEnv(), ctx.tenant, `/teams/${teamId}`),
          },
        });
      }
    });
  }
}

/** "Will you be there?" in one tap. Players answer for themselves only. */
export async function answerTraining(
  ctx: ServiceContext,
  teamId: string,
  activityId: string,
  input: TrainingAvailabilityInput,
): Promise<void> {
  const memberId = mustBeMember(ctx);
  const { access } = await loadTeam(ctx, teamId);
  assertCan(access.role !== null, 'Only people on the team can answer');
  const training = await loadTraining(ctx, teamId, activityId);
  if (training.status === 'CANCELLED') {
    throw new ConflictError('activity.cancelled', 'This training has been cancelled');
  }
  if (training.endsAt < new Date()) {
    throw new ConflictError('training.over', 'This training is over');
  }
  await setAvailability(ctx, activityId, memberId, {
    response: input.response,
    comment: input.comment,
  });
}

// --- attendance -------------------------------------------------------------

/**
 * Unexcused absences in a row before `before`, per member. A present mark ends
 * the streak; an excused absence or a session nobody marked neither adds to it
 * nor ends it, so a trainer who forgot to take attendance does not punish anyone.
 */
async function absenceStreaks(
  ctx: ServiceContext,
  teamId: string,
  memberIds: string[],
  before: Date,
): Promise<Map<string, number>> {
  const streaks = new Map<string, number>();
  if (memberIds.length === 0) return streaks;
  const marks = await forTenant(ctx.tenant.id).teamAttendance.findMany({
    where: {
      memberId: { in: memberIds },
      activity: { teamId, startsAt: { lt: before }, status: { not: 'CANCELLED' } },
    },
    orderBy: { activity: { startsAt: 'desc' } },
    select: { memberId: true, status: true },
  });
  const done = new Set<string>();
  for (const mark of marks) {
    if (done.has(mark.memberId)) continue;
    if (mark.status === 'PRESENT') done.add(mark.memberId);
    else if (mark.status === 'ABSENT')
      streaks.set(mark.memberId, (streaks.get(mark.memberId) ?? 0) + 1);
  }
  return streaks;
}

export async function getAttendanceSheet(
  ctx: ServiceContext,
  teamId: string,
  activityId: string,
): Promise<TeamAttendanceSheet> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canTakeAttendance, 'Only staff can take attendance');
  const training = await loadTraining(ctx, teamId, activityId);
  const db = forTenant(ctx.tenant.id);

  const [expected, answers, marks] = await Promise.all([
    rosterAt(ctx, team.groupId, expectedAt(training)),
    db.activityAvailability.findMany({
      where: { activityId },
      select: { memberId: true, response: true, comment: true },
    }),
    db.teamAttendance.findMany({
      where: { activityId },
      select: { memberId: true, status: true, reason: true },
    }),
  ]);

  const people = new Map<string, MemberRow>(expected.map((row) => [row.member.id, row.member]));
  // Somebody marked who has since left the roster still belongs on the sheet.
  const stray = marks.map((m) => m.memberId).filter((id) => !people.has(id));
  if (stray.length) {
    const extra = await db.member.findMany({ where: { id: { in: stray } }, select: memberSelect });
    for (const member of extra) people.set(member.id, member);
  }
  const staffRole = new Map(team.staff.map((row) => [row.memberId, row.role]));
  const answerOf = new Map(answers.map((a) => [a.memberId, a]));
  const markOf = new Map(marks.map((m) => [m.memberId, m]));
  const streaks = await absenceStreaks(ctx, teamId, [...people.keys()], training.startsAt);

  const rows: TeamAttendanceRow[] = [...people.values()]
    .map((member) => ({
      memberId: member.id,
      displayName: displayName(member),
      photoUrl: photoOf(member),
      role: (staffRole.get(member.id) ?? 'PLAYER') as TeamMyRole,
      availability: answerOf.get(member.id)?.response ?? null,
      availabilityComment: answerOf.get(member.id)?.comment ?? null,
      status: markOf.get(member.id)?.status ?? null,
      reason: markOf.get(member.id)?.reason ?? null,
      recentAbsences: streaks.get(member.id) ?? 0,
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  return { training: (await trainingViews(ctx, team, [training]))[0]!, rows };
}

export async function saveAttendance(
  ctx: ServiceContext,
  teamId: string,
  activityId: string,
  input: TeamAttendanceEntriesInput,
): Promise<void> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canTakeAttendance, 'Only staff can take attendance');
  const training = await loadTraining(ctx, teamId, activityId);
  if (training.status === 'CANCELLED') {
    throw new ConflictError('activity.cancelled', 'This training has been cancelled');
  }

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const ids = [...new Set(input.entries.map((entry) => entry.memberId))];
    // Only people who are, or ever were, on this team's roster.
    const known = await uow.tx.memberGroupMembership.findMany({
      where: { groupId: team.groupId, memberId: { in: ids } },
      select: { memberId: true },
    });
    const allowed = new Set(known.map((row) => row.memberId));
    if (ids.some((id) => !allowed.has(id))) throw new NotFoundError('Player');

    const by = actorId(ctx.actor);
    for (const entry of input.entries) {
      const key = {
        tenantId_activityId_memberId: {
          tenantId: ctx.tenant.id,
          activityId,
          memberId: entry.memberId,
        },
      };
      if (entry.status === null) {
        await uow.tx.teamAttendance.deleteMany({ where: { activityId, memberId: entry.memberId } });
        continue;
      }
      // A reason only makes sense for an absence.
      const reason = entry.status === 'PRESENT' ? null : entry.reason?.trim() || null;
      await uow.tx.teamAttendance.upsert({
        where: key,
        create: {
          tenantId: ctx.tenant.id,
          activityId,
          memberId: entry.memberId,
          status: entry.status,
          reason,
          markedBy: by,
        },
        update: { status: entry.status, reason, markedBy: by, markedAt: new Date() },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'team.attendance_recorded',
      entityType: 'Activity',
      entityId: activityId,
      after: { teamId, count: input.entries.length },
    });
  });
}

// --- season overview --------------------------------------------------------

export async function getOverview(ctx: ServiceContext, teamId: string): Promise<TeamOverview> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canTakeAttendance, 'Only staff can see the attendance overview');
  const db = forTenant(ctx.tenant.id);
  const now = new Date();

  const sessions = await db.activity.findMany({
    where: {
      teamId,
      status: { in: ['PUBLISHED', 'COMPLETED', 'CANCELLED'] },
      endsAt: { lt: now },
      startsAt: {
        gte: team.season.startsOn,
        lt: new Date(team.season.endsOn.getTime() + 86_400_000),
      },
    },
    orderBy: { startsAt: 'desc' },
    select: { id: true, title: true, startsAt: true, endsAt: true, status: true },
  });
  const [marks, memberships] = await Promise.all([
    db.teamAttendance.findMany({
      where: { activityId: { in: sessions.map((s) => s.id) } },
      select: { activityId: true, memberId: true, status: true },
    }),
    db.memberGroupMembership.findMany({
      where: { groupId: team.groupId, member: { deletedAt: null } },
      select: { startedAt: true, endedAt: true, memberId: true, member: { select: memberSelect } },
    }),
  ]);

  const marksBySession = new Map<string, Map<string, TeamOverviewMemberStatus>>();
  for (const mark of marks) {
    const inner = marksBySession.get(mark.activityId) ?? new Map();
    inner.set(mark.memberId, mark.status);
    marksBySession.set(mark.activityId, inner);
  }
  // Held = it happened and somebody took attendance; unmarked sessions count against no one.
  const held = sessions.filter((s) => s.status !== 'CANCELLED' && marksBySession.has(s.id));
  const staffRole = new Map(team.staff.map((row) => [row.memberId, row.role]));
  const coversAt = (m: { startedAt: Date; endedAt: Date | null }, at: Date) =>
    m.startedAt <= at && (!m.endedAt || m.endedAt > at);

  const members: TeamOverviewMember[] = memberships
    .filter((m) => coversAt(m, now))
    .map((m) => {
      let present = 0;
      let absent = 0;
      let excused = 0;
      let counted = 0;
      let streak = 0;
      let streakOpen = true;
      let lastPresentAt: Date | null = null;
      const history: Array<TeamOverviewMemberStatus | null> = [];
      // `held` is newest first; the streak walks that way, the strip is drawn oldest first.
      for (const session of held) {
        const status = marksBySession.get(session.id)?.get(m.memberId);
        history.unshift(status ?? null);
        if (!coversAt(m, expectedAt(session)) && !status) continue;
        counted++;
        if (status === 'PRESENT') {
          present++;
          streakOpen = false;
          lastPresentAt ??= session.startsAt;
        } else if (status === 'ABSENT') {
          absent++;
          if (streakOpen) streak++;
        } else if (status === 'EXCUSED') excused++;
      }
      const attended = present + absent;
      return {
        memberId: m.memberId,
        displayName: displayName(m.member),
        role: (staffRole.get(m.memberId) ?? 'PLAYER') as TeamMyRole,
        present,
        absent,
        excused,
        counted,
        rate: attended > 0 ? present / attended : null,
        absentStreak: streak,
        lastPresentAt: lastPresentAt ? lastPresentAt.toISOString() : null,
        history,
      };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const totalPresent = members.reduce((n, m) => n + m.present, 0);
  const totalMarked = members.reduce((n, m) => n + m.present + m.absent, 0);

  return {
    seasonId: team.season.id,
    sessionsHeld: held.length,
    averageAttendance: totalMarked > 0 ? totalPresent / totalMarked : null,
    streakThreshold: ABSENCE_STREAK_THRESHOLD,
    members,
    held: [...held].reverse().map((s) => {
      const sessionMarks = marksBySession.get(s.id);
      return {
        id: s.id,
        startsAt: s.startsAt.toISOString(),
        title: s.title,
        present: [...(sessionMarks?.values() ?? [])].filter((v) => v === 'PRESENT').length,
        expected: memberships.filter((m) => coversAt(m, expectedAt(s))).length,
      };
    }),
  };
}

type TeamOverviewMemberStatus = 'PRESENT' | 'ABSENT' | 'EXCUSED';

/** One row per player, one column per training: what a trainer pastes into the club's sheet. */
export async function exportAttendanceCsv(ctx: ServiceContext, teamId: string): Promise<string> {
  const { team, access } = await loadTeam(ctx, teamId);
  assertCan(access.canTakeAttendance, 'Only staff can export attendance');
  const nl = ctx.tenant.locale.toLowerCase().startsWith('nl');
  const words = nl
    ? {
        name: 'Naam',
        PRESENT: 'aanwezig',
        ABSENT: 'afwezig',
        EXCUSED: 'afgemeld',
        present: 'Aanwezig',
        absent: 'Afwezig',
        excused: 'Afgemeld',
        rate: 'Percentage',
      }
    : {
        name: 'Name',
        PRESENT: 'present',
        ABSENT: 'absent',
        EXCUSED: 'excused',
        present: 'Present',
        absent: 'Absent',
        excused: 'Excused',
        rate: 'Rate',
      };

  const overview = await getOverview(ctx, teamId);
  const held = overview.held;
  const marks = await forTenant(ctx.tenant.id).teamAttendance.findMany({
    where: { activityId: { in: held.map((s) => s.id) } },
    select: { activityId: true, memberId: true, status: true },
  });
  const markOf = new Map(marks.map((m) => [`${m.activityId}:${m.memberId}`, m.status]));
  const dateHeader = (iso: string) =>
    new Intl.DateTimeFormat(nl ? 'nl-NL' : 'en-GB', {
      day: '2-digit',
      month: '2-digit',
      timeZone: ctx.tenant.timezone,
    }).format(new Date(iso));

  const lines = [
    [
      words.name,
      ...held.map((s) => dateHeader(s.startsAt)),
      words.present,
      words.absent,
      words.excused,
      words.rate,
    ]
      .map(csvCell)
      .join(','),
  ];
  for (const member of overview.members) {
    const cells = held.map((s) => {
      const status = markOf.get(`${s.id}:${member.memberId}`);
      return status ? words[status] : '';
    });
    lines.push(
      [
        member.displayName,
        ...cells,
        member.present,
        member.absent,
        member.excused,
        member.rate === null ? '' : `${Math.round(member.rate * 100)}%`,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  void team;
  return lines.join('\r\n') + '\r\n';
}
