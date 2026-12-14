import {
  CHECK_IN_TONES,
  PERMISSIONS,
  type CheckInActivityItem,
  type CheckInEntry,
  type CheckInMember,
  type CheckInMethod,
  type CheckInOutcome,
  type CheckInPayment,
  type CheckInResult,
  type CheckInSearchHit,
  type CheckInSummary,
  type CheckInTotals,
  type PublicTicketView,
  type ScanCheckInInput,
  type ManualCheckInInput,
  type TicketView,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { can } from '../authz';
import { actorId, type ServiceContext, type TenantContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { ports } from '../ports';
import { formatWhen } from './activity-service';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import {
  extractTicketToken,
  signTicketToken,
  ticketUrl,
  verifyTicketOrderToken,
  verifyTicketToken,
} from './checkin-token';
import {
  adjustTicketCheckIn,
  scanTicketOrder,
  ticketTotalsOf,
  undoTicketCheckIn,
} from './ticket-checkin';
import { queueEmail } from './mailer';
import { isPrivacyModeOn, privacyRestrictedError, privacyRestricts } from './privacy-service';

/**
 * Check-in at the door (QR scan, manual fallback, walk-ups).
 *
 * A check-in is the existing `ATTENDED` signup status plus who/when/how many
 * (`arrivedCount`, `checkedInBy`, `checkInMethod`), so the run page, the
 * attendance list and every export keep working unchanged.
 *
 * Idempotency: the status flip is a conditional UPDATE (`status IN
 * (REGISTERED, NO_SHOW)`), so two phones scanning the same code at the same
 * moment produce one check-in; the loser reports "already checked in".
 */

const memberSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
  photoConsent: true,
  photoFile: { select: { storageKey: true } },
} satisfies Prisma.MemberSelect;
type MemberRow = Prisma.MemberGetPayload<{ select: typeof memberSelect }>;

const signupSelect = {
  id: true,
  activityId: true,
  memberId: true,
  status: true,
  guestCount: true,
  arrivedCount: true,
  attendedAt: true,
  checkedInBy: true,
  checkInMethod: true,
  member: { select: memberSelect },
  charges: { select: { status: true, amountCents: true, paidCents: true } },
} satisfies Prisma.ActivitySignupSelect;
type SignupRow = Prisma.ActivitySignupGetPayload<{ select: typeof signupSelect }>;

const activitySelect = {
  id: true,
  title: true,
  startsAt: true,
  endsAt: true,
  timezone: true,
  locationName: true,
  status: true,
  committeeId: true,
  teamId: true,
  createdByMemberId: true,
  requiresPayment: true,
  priceCents: true,
  currency: true,
} satisfies Prisma.ActivitySelect;
type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof activitySelect }>;

/** Statuses of a booked seat: someone the activity expects. */
const BOOKED = ['REGISTERED', 'ATTENDED', 'NO_SHOW'] as const;

// --- small helpers ------------------------------------------------------------

function memberView(member: MemberRow): CheckInMember {
  return {
    id: member.id,
    displayName: displayName(member),
    photoUrl:
      member.photoConsent && member.photoFile
        ? ports.storage().publicUrl(member.photoFile.storageKey)
        : null,
  };
}

const seatsOf = (signup: { guestCount: number }): number => 1 + signup.guestCount;
const arrivedOf = (signup: { guestCount: number; arrivedCount: number | null }): number =>
  signup.arrivedCount ?? seatsOf(signup);

function paymentOf(charges: SignupRow['charges']): CheckInPayment {
  const live = charges.filter((c) => !['VOID', 'REFUNDED', 'WRITTEN_OFF'].includes(c.status));
  if (live.length === 0) return { status: 'NONE', openAmountCents: 0 };
  const open = live.filter((c) => c.status === 'OPEN' || c.status === 'PARTIALLY_PAID');
  if (open.length > 0) {
    return {
      status: 'OPEN',
      openAmountCents: open.reduce((sum, c) => sum + Math.max(0, c.amountCents - c.paidCents), 0),
    };
  }
  if (live.some((c) => c.status === 'ON_TAB' || c.status === 'INVOICED')) {
    return { status: 'ON_TAB', openAmountCents: 0 };
  }
  return { status: 'PAID', openAmountCents: 0 };
}

async function memberNames(
  ctx: ServiceContext,
  ids: Array<string | null>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = await forTenant(ctx.tenant.id).member.findMany({
    where: { id: { in: unique } },
    select: { id: true, firstName: true, preferredName: true, namePrefix: true, lastName: true },
  });
  return new Map(rows.map((row) => [row.id, displayName(row)]));
}

async function totalsOf(ctx: ServiceContext, activityId: string): Promise<CheckInTotals> {
  const db = forTenant(ctx.tenant.id);
  const [rows, activity] = await Promise.all([
    db.activitySignup.findMany({
      where: { activityId, status: { in: [...BOOKED] } },
      select: { status: true, guestCount: true, arrivedCount: true, checkInMethod: true },
    }),
    db.activity.findFirst({ where: { id: activityId }, select: { walkInGuestCount: true } }),
  ]);
  const totals: CheckInTotals = {
    expectedPeople: 0,
    arrivedPeople: 0,
    checkedInSignups: 0,
    totalSignups: 0,
    walkInGuests: activity?.walkInGuestCount ?? 0,
  };
  for (const row of rows) {
    // People added at the door were never "expected".
    if (row.checkInMethod !== 'WALKIN') {
      totals.expectedPeople += seatsOf(row);
      totals.totalSignups += 1;
    }
    if (row.status === 'ATTENDED') {
      totals.checkedInSignups += 1;
      totals.arrivedPeople += arrivedOf(row);
    }
  }
  // Public ticket orders (docs/public-ticketing.md) are people at the door too.
  const tickets = await ticketTotalsOf(ctx.tenant.id, activityId);
  if (tickets.orders > 0) {
    totals.expectedPeople += tickets.expectedPeople;
    totals.arrivedPeople += tickets.arrivedPeople;
    totals.tickets = tickets;
  }
  return totals;
}

// --- access -------------------------------------------------------------------

/**
 * Privacy mode: door staff who are only there through the committee or as the
 * creator (no sign-up or member permission) may scan tickets but not look
 * people up or see who else came in (docs/privacy-mode.md, row 12).
 */
function delegatedDoorRestricted(ctx: ServiceContext): Promise<boolean> {
  return privacyRestricts(ctx, [
    PERMISSIONS.SIGNUPS_READ,
    PERMISSIONS.SIGNUPS_MANAGE,
    PERMISSIONS.ACTIVITIES_WRITE,
  ]);
}

/**
 * Who may check people in: the board and anyone who manages signups or
 * activities (trainers), plus the people running this particular activity: the
 * members of its committee and the member who created it.
 */
async function canCheckInAt(ctx: ServiceContext, activity: ActivityRow): Promise<boolean> {
  if (can(ctx.actor, PERMISSIONS.SIGNUPS_MANAGE) || can(ctx.actor, PERMISSIONS.ACTIVITIES_WRITE)) {
    return true;
  }
  if (ctx.actor.type !== 'MEMBER') return false;
  const memberId = ctx.actor.memberId;
  if (activity.createdByMemberId === memberId) return true;
  if (activity.committeeId) {
    const now = new Date();
    const seat = await forTenant(ctx.tenant.id).committeeMembership.count({
      where: {
        committeeId: activity.committeeId,
        memberId,
        startedAt: { lte: now },
        OR: [{ endedAt: null }, { endedAt: { gt: now } }],
      },
    });
    if (seat > 0) return true;
  }
  return false;
}

async function loadActivity(ctx: ServiceContext, activityId: string): Promise<ActivityRow> {
  const activity = await forTenant(ctx.tenant.id).activity.findFirst({
    where: { id: activityId },
    select: activitySelect,
  });
  // Same answer for "does not exist" and "not yours": nothing to probe.
  if (!activity || !(await canCheckInAt(ctx, activity))) throw new NotFoundError('Activity');
  if (activity.teamId) {
    throw new ConflictError(
      'activity.team_event',
      'Team trainings use the attendance sheet of the team, not check-in',
    );
  }
  return activity;
}

// --- results ------------------------------------------------------------------

async function resultFor(
  ctx: ServiceContext,
  outcome: CheckInOutcome,
  signupId: string | null,
  extra: { otherActivity?: { id: string; title: string } | null; activityId: string },
): Promise<CheckInResult> {
  const totals = await totalsOf(ctx, extra.activityId);
  const base: CheckInResult = {
    outcome,
    tone: CHECK_IN_TONES[outcome],
    signupId: null,
    member: null,
    expectedCount: 0,
    arrivedCount: null,
    checkedInAt: null,
    checkedInByName: null,
    method: null,
    payment: { status: 'NONE', openAmountCents: 0 },
    otherActivity: extra.otherActivity ?? null,
    totals,
  };
  if (!signupId) return base;

  const signup = await forTenant(ctx.tenant.id).activitySignup.findFirst({
    where: { id: signupId },
    select: signupSelect,
  });
  if (!signup) return base;

  const checkedIn = signup.status === 'ATTENDED';
  const names =
    checkedIn && !(await delegatedDoorRestricted(ctx))
      ? await memberNames(ctx, [signup.checkedInBy])
      : new Map<string, string>();
  return {
    ...base,
    signupId: signup.id,
    member: memberView(signup.member),
    expectedCount: seatsOf(signup),
    arrivedCount: checkedIn ? arrivedOf(signup) : null,
    checkedInAt: checkedIn ? (signup.attendedAt?.toISOString() ?? null) : null,
    checkedInByName: signup.checkedInBy ? (names.get(signup.checkedInBy) ?? null) : null,
    method: checkedIn ? ((signup.checkInMethod as CheckInMethod | null) ?? 'MANUAL') : null,
    payment: paymentOf(signup.charges),
  };
}

// --- check in -----------------------------------------------------------------

async function checkInSignup(
  ctx: ServiceContext,
  activity: ActivityRow,
  signupId: string,
  options: { arrivedCount: number | undefined; method: 'QR' | 'MANUAL' },
): Promise<CheckInResult> {
  const db = forTenant(ctx.tenant.id);
  const signup = await db.activitySignup.findFirst({
    where: { id: signupId, activityId: activity.id },
    select: { id: true, status: true, guestCount: true },
  });
  const done = (outcome: CheckInOutcome, id: string | null = signup?.id ?? null) =>
    resultFor(ctx, outcome, id, { activityId: activity.id });

  if (!signup) return done('INVALID_CODE', null);
  if (activity.status === 'CANCELLED') return done('ACTIVITY_CANCELLED');
  if (signup.status === 'CANCELLED') return done('NOT_REGISTERED');
  if (signup.status === 'WAITLISTED') return done('WAITLISTED');
  if (signup.status === 'ATTENDED') return done('ALREADY_CHECKED_IN');

  const expected = seatsOf(signup);
  const arrived = Math.min(Math.max(options.arrivedCount ?? expected, 1), expected);
  const claimed = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const { count } = await uow.tx.activitySignup.updateMany({
      where: { id: signup.id, status: { in: ['REGISTERED', 'NO_SHOW'] } },
      data: {
        status: 'ATTENDED',
        attendedAt: new Date(),
        arrivedCount: arrived,
        checkedInBy: actorId(ctx.actor),
        checkInMethod: options.method,
      },
    });
    if (count === 0) return false;
    await recordAudit(uow, ctx, {
      action: 'signup.checked_in',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      after: { activityId: activity.id, method: options.method, arrivedCount: arrived, expected },
    });
    return true;
  });
  // Lost the race against another scanner: the answer is the same either way.
  return done(claimed ? 'CHECKED_IN' : 'ALREADY_CHECKED_IN');
}

/** A QR scan. Wrong, forged or stale codes are results (red/amber), not errors. */
export async function scanCheckIn(
  ctx: ServiceContext,
  activityId: string,
  input: ScanCheckInInput,
): Promise<CheckInResult> {
  const activity = await loadActivity(ctx, activityId);
  const claims = verifyTicketToken(extractTicketToken(input.code));

  // A public ticket order (version 2 token) instead of a member signup.
  const orderClaims = claims ? null : verifyTicketOrderToken(extractTicketToken(input.code));
  if (orderClaims && orderClaims.tenantId === ctx.tenant.id) {
    return scanTicketOrder(ctx, activity, orderClaims, input.arrivedCount, (id) =>
      totalsOf(ctx, id),
    );
  }

  if (!claims || claims.tenantId !== ctx.tenant.id) {
    return resultFor(ctx, 'INVALID_CODE', null, { activityId });
  }
  if (claims.activityId !== activityId) {
    const other = await forTenant(ctx.tenant.id).activity.findFirst({
      where: { id: claims.activityId },
      select: { id: true, title: true },
    });
    return resultFor(ctx, other ? 'WRONG_ACTIVITY' : 'INVALID_CODE', null, {
      activityId,
      otherActivity: other,
    });
  }
  return checkInSignup(ctx, activity, claims.signupId, {
    arrivedCount: input.arrivedCount,
    method: 'QR',
  });
}

/**
 * Manual fallback and walk-ups. A signed-up member is checked in like a scan; a
 * member who never signed up gets a signup created on the spot (capacity is not
 * enforced: the event is already happening), with the cost charged like a normal
 * signup.
 */
export async function manualCheckIn(
  ctx: ServiceContext,
  activityId: string,
  input: ManualCheckInInput,
): Promise<CheckInResult> {
  const activity = await loadActivity(ctx, activityId);
  const db = forTenant(ctx.tenant.id);
  const existing = await db.activitySignup.findFirst({
    where: { activityId, memberId: input.memberId },
    select: { id: true, status: true },
  });

  if (existing && existing.status !== 'CANCELLED') {
    return checkInSignup(ctx, activity, existing.id, {
      arrivedCount: input.arrivedCount,
      method: 'MANUAL',
    });
  }
  if (activity.status === 'CANCELLED') {
    return resultFor(ctx, 'ACTIVITY_CANCELLED', null, { activityId });
  }

  const member = await db.member.findFirst({
    where: {
      id: input.memberId,
      deletedAt: null,
      anonymizedAt: null,
      status: { in: ['ACTIVE', 'INACTIVE'] },
    },
    select: { id: true },
  });
  if (!member) throw new NotFoundError('Member');

  const people = input.arrivedCount ?? 1;
  const signupId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const data = {
      status: 'ATTENDED' as const,
      guestCount: people - 1,
      waitlistPosition: null,
      comment: null,
      registeredAt: new Date(),
      cancelledAt: null,
      cancelledBy: null,
      attendedAt: new Date(),
      arrivedCount: people,
      checkedInBy: actorId(ctx.actor),
      checkInMethod: 'WALKIN',
    };
    const signup = existing
      ? await uow.tx.activitySignup.update({
          where: { id: existing.id },
          data,
          select: { id: true },
        })
      : await uow.tx.activitySignup.create({
          data: { tenantId: ctx.tenant.id, activityId, memberId: member.id, ...data },
          select: { id: true },
        });
    await uow.tx.activity.update({
      where: { id: activityId },
      data: { registeredCount: { increment: people } },
    });
    // Mirrors `createSignup`: a paid activity costs the same at the door.
    if (activity.requiresPayment && activity.priceCents) {
      await uow.tx.charge.create({
        data: {
          tenantId: ctx.tenant.id,
          memberId: member.id,
          signupId: signup.id,
          source: 'ACTIVITY',
          description: activity.title,
          amountCents: activity.priceCents * people,
          currency: activity.currency,
          dueAt: activity.startsAt,
        },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'signup.walk_in',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      after: { activityId, memberId: member.id, people },
    });
    return signup.id;
  });
  return resultFor(ctx, 'CHECKED_IN', signupId, { activityId });
}

/** Correct how many people actually came (never more than were booked). */
export async function updateCheckIn(
  ctx: ServiceContext,
  activityId: string,
  signupId: string,
  arrivedCount: number,
): Promise<CheckInResult> {
  await loadActivity(ctx, activityId);
  const signup = await forTenant(ctx.tenant.id).activitySignup.findFirst({
    where: { id: signupId, activityId, status: 'ATTENDED' },
    select: { id: true, guestCount: true, arrivedCount: true },
  });
  if (!signup) throw new NotFoundError('Check-in');

  const next = Math.min(Math.max(arrivedCount, 1), seatsOf(signup));
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.activitySignup.update({ where: { id: signup.id }, data: { arrivedCount: next } });
    await recordAudit(uow, ctx, {
      action: 'signup.check_in_adjusted',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      before: { arrivedCount: arrivedOf(signup) },
      after: { arrivedCount: next },
    });
  });
  return resultFor(ctx, 'CHECKED_IN', signup.id, { activityId });
}

/**
 * Undo a check-in. A signup that only exists because staff added the person at
 * the door is cancelled again (and its charge voided); a normal signup goes
 * back to REGISTERED.
 */
export async function undoCheckIn(
  ctx: ServiceContext,
  activityId: string,
  signupId: string,
): Promise<CheckInTotals> {
  await loadActivity(ctx, activityId);
  const signup = await forTenant(ctx.tenant.id).activitySignup.findFirst({
    where: { id: signupId, activityId, status: 'ATTENDED' },
    select: { id: true, guestCount: true, checkInMethod: true },
  });
  if (!signup) throw new NotFoundError('Check-in');

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const clear = { attendedAt: null, arrivedCount: null, checkedInBy: null, checkInMethod: null };
    if (signup.checkInMethod === 'WALKIN') {
      await uow.tx.activitySignup.update({
        where: { id: signup.id },
        data: {
          ...clear,
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledBy: actorId(ctx.actor),
        },
      });
      await uow.tx.charge.updateMany({
        where: { signupId: signup.id, status: { in: ['OPEN', 'PARTIALLY_PAID'] } },
        data: { status: 'VOID', voidedAt: new Date() },
      });
      await uow.tx.activity.update({
        where: { id: activityId },
        data: { registeredCount: { decrement: seatsOf(signup) } },
      });
    } else {
      await uow.tx.activitySignup.update({
        where: { id: signup.id },
        data: { ...clear, status: 'REGISTERED' },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'signup.check_in_undone',
      entityType: 'ActivitySignup',
      entityId: signup.id,
      after: { activityId, walkIn: signup.checkInMethod === 'WALKIN' },
    });
  });
  return totalsOf(ctx, activityId);
}

/** People who came without signing up and without a name (a friend, a plus-one). */
export async function adjustWalkInGuests(
  ctx: ServiceContext,
  activityId: string,
  delta: number,
): Promise<CheckInTotals> {
  await loadActivity(ctx, activityId);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    // Relative and atomic: two doors counting at once never overwrite each other.
    await uow.tx.$executeRaw`
      UPDATE activities
      SET walk_in_guest_count = GREATEST(0, walk_in_guest_count + ${delta}::int)
      WHERE id = ${activityId}::uuid
    `;
    await recordAudit(uow, ctx, {
      action: 'activity.walk_in_guests_adjusted',
      entityType: 'Activity',
      entityId: activityId,
      after: { delta },
    });
  });
  return totalsOf(ctx, activityId);
}

// --- reading ------------------------------------------------------------------

export async function getCheckInSummary(
  ctx: ServiceContext,
  activityId: string,
): Promise<CheckInSummary> {
  const activity = await loadActivity(ctx, activityId);
  const hideRecent = await delegatedDoorRestricted(ctx);
  const rows = await forTenant(ctx.tenant.id).activitySignup.findMany({
    where: { activityId, status: 'ATTENDED', attendedAt: { not: null } },
    orderBy: { attendedAt: 'desc' },
    take: hideRecent ? 0 : 20,
    select: signupSelect,
  });
  const names = await memberNames(
    ctx,
    rows.map((row) => row.checkedInBy),
  );
  const recent: CheckInEntry[] = rows.map((row) => ({
    signupId: row.id,
    member: memberView(row.member),
    expectedCount: seatsOf(row),
    arrivedCount: arrivedOf(row),
    checkedInAt: row.attendedAt!.toISOString(),
    checkedInByName: row.checkedInBy ? (names.get(row.checkedInBy) ?? null) : null,
    method: (row.checkInMethod as CheckInMethod | null) ?? 'MANUAL',
  }));
  return {
    activity: {
      id: activity.id,
      title: activity.title,
      startsAt: activity.startsAt.toISOString(),
      endsAt: activity.endsAt.toISOString(),
      timezone: activity.timezone,
      locationName: activity.locationName,
      status: activity.status,
    },
    totals: await totalsOf(ctx, activityId),
    recent,
  };
}

/** Find a member by (part of) their name, for the manual fallback and walk-ups. */
export async function searchForCheckIn(
  ctx: ServiceContext,
  activityId: string,
  query: string,
): Promise<CheckInSearchHit[]> {
  await loadActivity(ctx, activityId);
  if (await delegatedDoorRestricted(ctx)) throw privacyRestrictedError('Searching members');
  const db = forTenant(ctx.tenant.id);
  const words = query.split(/\s+/).filter(Boolean).slice(0, 4);
  const members = await db.member.findMany({
    where: {
      deletedAt: null,
      anonymizedAt: null,
      status: { in: ['ACTIVE', 'INACTIVE'] },
      AND: words.map((word) => ({
        OR: [
          { firstName: { contains: word, mode: 'insensitive' as const } },
          { preferredName: { contains: word, mode: 'insensitive' as const } },
          { namePrefix: { contains: word, mode: 'insensitive' as const } },
          { lastName: { contains: word, mode: 'insensitive' as const } },
        ],
      })),
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    take: 8,
    select: memberSelect,
  });
  if (members.length === 0) return [];

  const signups = await db.activitySignup.findMany({
    where: { activityId, memberId: { in: members.map((m) => m.id) } },
    select: { id: true, memberId: true, status: true, guestCount: true, arrivedCount: true },
  });
  const byMember = new Map(signups.map((s) => [s.memberId, s]));

  return members.map((member) => {
    const signup = byMember.get(member.id);
    const live = signup && signup.status !== 'CANCELLED' ? signup : undefined;
    const state: CheckInSearchHit['state'] = !live
      ? 'NOT_SIGNED_UP'
      : live.status === 'WAITLISTED'
        ? 'WAITLISTED'
        : live.status === 'ATTENDED'
          ? 'CHECKED_IN'
          : 'REGISTERED';
    return {
      member: memberView(member),
      state,
      signupId: live?.id ?? null,
      expectedCount: live ? seatsOf(live) : 1,
      arrivedCount: live?.status === 'ATTENDED' ? arrivedOf(live) : null,
    };
  });
}

/**
 * Activities the caller can run the door for: published, happening within the
 * next day and a half or started no more than six hours ago.
 */
export async function listCheckInActivities(ctx: ServiceContext): Promise<CheckInActivityItem[]> {
  if (ctx.actor.type === 'ANONYMOUS') return [];
  const now = Date.now();
  const candidates = await forTenant(ctx.tenant.id).activity.findMany({
    where: {
      status: 'PUBLISHED',
      teamId: null,
      endsAt: { gte: new Date(now - 6 * 3_600_000) },
      startsAt: { lte: new Date(now + 36 * 3_600_000) },
    },
    orderBy: { startsAt: 'asc' },
    take: 30,
    select: activitySelect,
  });
  const allowed: ActivityRow[] = [];
  for (const activity of candidates) {
    if (await canCheckInAt(ctx, activity)) allowed.push(activity);
  }
  return Promise.all(
    allowed.map(async (activity) => ({
      id: activity.id,
      title: activity.title,
      startsAt: activity.startsAt.toISOString(),
      endsAt: activity.endsAt.toISOString(),
      timezone: activity.timezone,
      locationName: activity.locationName,
      totals: await totalsOf(ctx, activity.id),
    })),
  );
}

// --- tickets (the member's side) ------------------------------------------------

function ticketTokenFor(ctx: ServiceContext, signup: { id: string; activityId: string }): string {
  return signTicketToken({
    tenantId: ctx.tenant.id,
    activityId: signup.activityId,
    signupId: signup.id,
  });
}

/** The caller's valid entry tickets, soonest first. */
export async function listMyTickets(
  ctx: ServiceContext,
  filter: { activityId?: string } = {},
): Promise<TicketView[]> {
  if (ctx.actor.type !== 'MEMBER')
    throw new ForbiddenError('Sign in to see your tickets', 'not_a_member');
  const rows = await forTenant(ctx.tenant.id).activitySignup.findMany({
    where: {
      memberId: ctx.actor.memberId,
      status: { in: ['REGISTERED', 'ATTENDED'] },
      ...(filter.activityId ? { activityId: filter.activityId } : {}),
      activity: {
        teamId: null,
        status: { in: ['PUBLISHED', 'COMPLETED'] },
        endsAt: { gte: new Date(Date.now() - 12 * 3_600_000) },
      },
    },
    orderBy: { activity: { startsAt: 'asc' } },
    take: 50,
    select: {
      id: true,
      activityId: true,
      status: true,
      guestCount: true,
      arrivedCount: true,
      attendedAt: true,
      activity: {
        select: {
          id: true,
          title: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          locationName: true,
          status: true,
        },
      },
    },
  });
  return rows.map((row) => {
    const token = ticketTokenFor(ctx, row);
    const url = ticketUrl(ctx.tenant, token);
    return {
      signupId: row.id,
      activity: {
        id: row.activity.id,
        title: row.activity.title,
        startsAt: row.activity.startsAt.toISOString(),
        endsAt: row.activity.endsAt.toISOString(),
        timezone: row.activity.timezone,
        locationName: row.activity.locationName,
        status: row.activity.status,
      },
      status: row.status === 'ATTENDED' ? 'ATTENDED' : 'REGISTERED',
      guestCount: row.guestCount,
      expectedCount: seatsOf(row),
      arrivedCount: row.status === 'ATTENDED' ? arrivedOf(row) : null,
      checkedInAt: row.attendedAt?.toISOString() ?? null,
      qrPayload: url,
      url,
    };
  });
}

/**
 * The page behind the link in the confirmation email, readable without logging
 * in (people open it on the way to the door). The token is the capability; the
 * page shows the first name only.
 */
export async function getPublicTicket(
  tenant: TenantContext,
  token: string,
): Promise<PublicTicketView> {
  const claims = verifyTicketToken(extractTicketToken(token));
  if (!claims || claims.tenantId !== tenant.id) throw new NotFoundError('Ticket');
  const signup = await forTenant(tenant.id).activitySignup.findFirst({
    where: { id: claims.signupId, activityId: claims.activityId },
    select: {
      id: true,
      activityId: true,
      status: true,
      guestCount: true,
      member: { select: { firstName: true, preferredName: true } },
      activity: {
        select: {
          title: true,
          startsAt: true,
          endsAt: true,
          timezone: true,
          locationName: true,
          status: true,
        },
      },
    },
  });
  if (!signup) throw new NotFoundError('Ticket');

  const state: PublicTicketView['state'] =
    signup.activity.status === 'CANCELLED'
      ? 'ACTIVITY_CANCELLED'
      : signup.status === 'CANCELLED'
        ? 'CANCELLED'
        : signup.status === 'WAITLISTED'
          ? 'WAITLISTED'
          : signup.status === 'ATTENDED'
            ? 'CHECKED_IN'
            : 'VALID';
  return {
    state,
    // Anyone holding the link sees this page: no name in privacy mode.
    firstName: (await isPrivacyModeOn(tenant.id))
      ? null
      : signup.member.preferredName?.trim() || signup.member.firstName,
    activityTitle: signup.activity.title,
    startsAt: signup.activity.startsAt.toISOString(),
    endsAt: signup.activity.endsAt.toISOString(),
    timezone: signup.activity.timezone,
    locationName: signup.activity.locationName,
    expectedCount: seatsOf(signup),
    associationName: tenant.name,
    qrPayload: ticketUrl(tenant, extractTicketToken(token)),
  };
}

// --- confirmation email -----------------------------------------------------------

/** "You're in" mail with a link to the ticket page; queued inside the signup transaction. */
export async function queueSignupConfirmation(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: {
    signupId: string;
    activityId: string;
    memberId: string;
    title: string;
    startsAt: Date;
    locationName: string | null;
    guestCount: number;
  },
): Promise<void> {
  const member = await uow.tx.member.findUnique({
    where: { tenantId_id: { tenantId: ctx.tenant.id, id: input.memberId } },
    select: { email: true, firstName: true, preferredName: true },
  });
  if (!member) return;
  const token = ticketTokenFor(ctx, { id: input.signupId, activityId: input.activityId });
  await queueEmail(uow, ctx, {
    template: 'signup.confirmed',
    toEmail: member.email,
    memberId: input.memberId,
    vars: {
      // The worker attaches this activity as an .ics file (email.processor).
      activity_id: input.activityId,
      first_name: member.preferredName?.trim() || member.firstName,
      title: input.title,
      when_text: formatWhen(input.startsAt, ctx.tenant.timezone, ctx.tenant.locale),
      location: input.locationName ?? '',
      guests: input.guestCount > 0 ? String(input.guestCount) : '',
      url: ticketUrl(ctx.tenant, token),
    },
  });
}

// --- public ticket orders at the door (docs/public-ticketing.md) ------------------------

/** Correct how many people of a ticket order came. */
export async function updateTicketOrderCheckIn(
  ctx: ServiceContext,
  activityId: string,
  orderId: string,
  arrivedCount: number,
): Promise<CheckInResult> {
  await loadActivity(ctx, activityId);
  return adjustTicketCheckIn(ctx, activityId, orderId, arrivedCount, (id) => totalsOf(ctx, id));
}

/** Undo the check-in of a ticket order. */
export async function undoTicketOrderCheckIn(
  ctx: ServiceContext,
  activityId: string,
  orderId: string,
): Promise<CheckInTotals> {
  await loadActivity(ctx, activityId);
  await undoTicketCheckIn(ctx, activityId, orderId);
  return totalsOf(ctx, activityId);
}
