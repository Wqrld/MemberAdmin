import { SYSTEM_ROLES, type Permission } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { ForbiddenError, NotFoundError } from '../src/errors';
import {
  adjustWalkInGuests,
  getCheckInSummary,
  getPublicTicket,
  listCheckInActivities,
  listMyTickets,
  manualCheckIn,
  scanCheckIn,
  searchForCheckIn,
  undoCheckIn,
  updateCheckIn,
} from '../src/services/checkin-service';
import { createSignup } from '../src/services/signup-service';
import { signTicketToken } from '../src/services/checkin-token';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

describe.skipIf(!available)('check-in', () => {
  let t: TestTenant;
  let other: TestTenant;
  let anna: string; // signed up with one guest
  let bram: string; // signed up alone
  let carla: string; // waitlisted
  let dirk: string; // cancelled
  let eva: string; // never signed up
  let committeeMember: string;
  let outsider: string;
  let activityId: string;
  let otherActivityId: string;
  let paidActivityId: string;
  const signups: Record<string, string> = {};

  const db = () => systemClient();
  const tokenFor = (signupId: string, activity = activityId, tenantId = t.tenant.id) =>
    signTicketToken({ tenantId, activityId: activity, signupId });

  const trainerCtx = (memberId: string): ServiceContext => ({
    tenant: t.tenant,
    requestId: 'test',
    actor: {
      type: 'MEMBER',
      memberId,
      label: 'Trainer',
      roles: ['trainer'],
      permissions: SYSTEM_ROLES.find((r) => r.key === 'trainer')!.permissions as Permission[],
      sessionId: 'test',
    },
  });

  async function makeActivity(title: string, extra: Record<string, unknown> = {}) {
    const start = new Date(Date.now() + 3_600_000);
    return (
      await db().activity.create({
        data: {
          tenantId: t.tenant.id,
          title,
          slug: `${title.toLowerCase().replace(/\W+/g, '-')}-${Math.random().toString(36).slice(2, 6)}`,
          status: 'PUBLISHED',
          startsAt: start,
          endsAt: new Date(start.getTime() + 7_200_000),
          timezone: 'Europe/Amsterdam',
          ...extra,
        },
        select: { id: true },
      })
    ).id;
  }

  async function signup(activity: string, memberId: string, status: string, guestCount = 0) {
    return (
      await db().activitySignup.create({
        data: {
          tenantId: t.tenant.id,
          activityId: activity,
          memberId,
          status: status as never,
          guestCount,
        },
        select: { id: true },
      })
    ).id;
  }

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('checkin');
    other = await createTestTenant('checkin-other');
    [anna, bram, carla, dirk, eva, committeeMember, outsider] = (await Promise.all(
      ['anna', 'bram', 'carla', 'dirk', 'eva', 'comm', 'outsider'].map((n) =>
        t.createMember(`${n}@checkin.test`),
      ),
    )) as [string, string, string, string, string, string, string];

    const committee = await db().committee.create({
      data: { tenantId: t.tenant.id, name: 'Feestcommissie', slug: 'feest' },
      select: { id: true },
    });
    await db().committeeMembership.create({
      data: { tenantId: t.tenant.id, committeeId: committee.id, memberId: committeeMember },
    });

    activityId = await makeActivity('Borrel', { committeeId: committee.id });
    otherActivityId = await makeActivity('Pubquiz');
    paidActivityId = await makeActivity('Workshop', { requiresPayment: true, priceCents: 500 });

    signups.anna = await signup(activityId, anna, 'REGISTERED', 1);
    signups.bram = await signup(activityId, bram, 'REGISTERED');
    signups.carla = await signup(activityId, carla, 'WAITLISTED');
    signups.dirk = await signup(activityId, dirk, 'CANCELLED');
    signups.annaOther = await signup(otherActivityId, anna, 'REGISTERED');
  });

  afterAll(async () => {
    // purgeTenant deletes activities before charges, and charges point at signups.
    if (t) await db().charge.deleteMany({ where: { tenantId: t.tenant.id } });
    await t?.cleanup();
    await other?.cleanup();
  });

  it('checks a party in with one scan and reports the whole headcount', async () => {
    const result = await scanCheckIn(t.boardCtx, activityId, { code: tokenFor(signups.anna!) });
    expect(result.outcome).toBe('CHECKED_IN');
    expect(result.tone).toBe('success');
    expect(result.expectedCount).toBe(2);
    expect(result.arrivedCount).toBe(2);
    expect(result.member?.displayName).toContain('anna');
    expect(result.method).toBe('QR');
    expect(result.totals).toMatchObject({
      expectedPeople: 3,
      arrivedPeople: 2,
      checkedInSignups: 1,
      totalSignups: 2,
    });

    const row = await db().activitySignup.findUniqueOrThrow({ where: { id: signups.anna! } });
    expect(row.status).toBe('ATTENDED');
    expect(row.checkedInBy).toBe(t.boardMemberId);
    expect(row.attendedAt).toBeInstanceOf(Date);
  });

  it('accepts the ticket URL as printed in the QR code', async () => {
    const result = await scanCheckIn(t.boardCtx, activityId, {
      code: `https://club.example/ticket/${tokenFor(signups.bram!)}`,
    });
    expect(result.outcome).toBe('CHECKED_IN');
  });

  it('is idempotent: a second scan reports who and when, and counts nobody twice', async () => {
    const again = await scanCheckIn(t.boardCtx, activityId, { code: tokenFor(signups.anna!) });
    expect(again.outcome).toBe('ALREADY_CHECKED_IN');
    expect(again.tone).toBe('warning');
    expect(again.checkedInAt).not.toBeNull();
    expect(again.checkedInByName).toContain('board');
    expect(again.totals.arrivedPeople).toBe(3);
  });

  it('survives two phones scanning the same code at once', async () => {
    const fresh = await makeActivity('Race');
    const id = await signup(fresh, anna, 'REGISTERED');
    const results = await Promise.all([
      scanCheckIn(t.boardCtx, fresh, { code: tokenFor(id, fresh) }),
      scanCheckIn(t.boardCtx, fresh, { code: tokenFor(id, fresh) }),
      scanCheckIn(t.boardCtx, fresh, { code: tokenFor(id, fresh) }),
    ]);
    expect(results.filter((r) => r.outcome === 'CHECKED_IN')).toHaveLength(1);
    expect(results.filter((r) => r.outcome === 'ALREADY_CHECKED_IN')).toHaveLength(2);
  });

  it('answers waitlisted, cancelled, wrong-activity, forged and foreign codes without throwing', async () => {
    const waitlisted = await scanCheckIn(t.boardCtx, activityId, {
      code: tokenFor(signups.carla!),
    });
    expect(waitlisted.outcome).toBe('WAITLISTED');
    expect(
      (await db().activitySignup.findUniqueOrThrow({ where: { id: signups.carla! } })).status,
    ).toBe('WAITLISTED');

    expect(
      (await scanCheckIn(t.boardCtx, activityId, { code: tokenFor(signups.dirk!) })).outcome,
    ).toBe('NOT_REGISTERED');

    const wrong = await scanCheckIn(t.boardCtx, activityId, {
      code: tokenFor(signups.annaOther!, otherActivityId),
    });
    expect(wrong.outcome).toBe('WRONG_ACTIVITY');
    expect(wrong.otherActivity?.title).toBe('Pubquiz');
    expect(wrong.member).toBeNull();

    const forged = await scanCheckIn(t.boardCtx, activityId, { code: 'A'.repeat(87) });
    expect(forged.outcome).toBe('INVALID_CODE');
    expect(forged.tone).toBe('error');

    const foreign = await scanCheckIn(t.boardCtx, activityId, {
      code: tokenFor(signups.bram!, activityId, other.tenant.id),
    });
    expect(foreign.outcome).toBe('INVALID_CODE');
  });

  it('reports a cancelled activity, and unpaid status is information only', async () => {
    const paid = await signup(paidActivityId, bram, 'REGISTERED');
    await db().charge.create({
      data: {
        tenantId: t.tenant.id,
        memberId: bram,
        signupId: paid,
        source: 'ACTIVITY',
        description: 'Workshop',
        amountCents: 500,
      },
    });
    const result = await scanCheckIn(t.boardCtx, paidActivityId, {
      code: tokenFor(paid, paidActivityId),
    });
    expect(result.outcome).toBe('CHECKED_IN');
    expect(result.payment).toEqual({ status: 'OPEN', openAmountCents: 500 });

    const cancelled = await makeActivity('Afgelast', { status: 'CANCELLED' });
    const s = await signup(cancelled, anna, 'REGISTERED');
    expect(
      (await scanCheckIn(t.boardCtx, cancelled, { code: tokenFor(s, cancelled) })).outcome,
    ).toBe('ACTIVITY_CANCELLED');
  });

  it('lets staff correct the headcount (never above the booking) and undo', async () => {
    const lower = await updateCheckIn(t.boardCtx, activityId, signups.anna!, 1);
    expect(lower.arrivedCount).toBe(1);
    expect(lower.totals.arrivedPeople).toBe(2);
    expect((await updateCheckIn(t.boardCtx, activityId, signups.anna!, 9)).arrivedCount).toBe(2);

    const totals = await undoCheckIn(t.boardCtx, activityId, signups.anna!);
    expect(totals.checkedInSignups).toBe(1);
    const row = await db().activitySignup.findUniqueOrThrow({ where: { id: signups.anna! } });
    expect(row).toMatchObject({
      status: 'REGISTERED',
      attendedAt: null,
      arrivedCount: null,
      checkedInBy: null,
    });
    await expect(undoCheckIn(t.boardCtx, activityId, signups.anna!)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('checks in with less than the whole party when the scan says so', async () => {
    const result = await scanCheckIn(t.boardCtx, activityId, {
      code: tokenFor(signups.anna!),
      arrivedCount: 1,
    });
    expect(result.arrivedCount).toBe(1);
    await undoCheckIn(t.boardCtx, activityId, signups.anna!);
  });

  it('checks in a signed-up member by name (manual) and a walk-up who never signed up', async () => {
    const manual = await manualCheckIn(t.boardCtx, activityId, { memberId: anna });
    expect(manual).toMatchObject({ outcome: 'CHECKED_IN', method: 'MANUAL', arrivedCount: 2 });

    const walkUp = await manualCheckIn(t.boardCtx, paidActivityId, {
      memberId: eva,
      arrivedCount: 2,
    });
    expect(walkUp).toMatchObject({
      outcome: 'CHECKED_IN',
      method: 'WALKIN',
      arrivedCount: 2,
      expectedCount: 2,
    });
    expect(walkUp.payment).toEqual({ status: 'OPEN', openAmountCents: 1000 });
    // Not "expected": people added at the door do not inflate the denominator.
    const summary = await getCheckInSummary(t.boardCtx, paidActivityId);
    expect(summary.totals.expectedPeople).toBe(1);
    expect(summary.totals.arrivedPeople).toBe(3);
    expect(
      (await db().activity.findUniqueOrThrow({ where: { id: paidActivityId } })).registeredCount,
    ).toBe(2);

    // Undoing a walk-up removes the signup again and voids its charge.
    await undoCheckIn(t.boardCtx, paidActivityId, walkUp.signupId!);
    const gone = await db().activitySignup.findUniqueOrThrow({ where: { id: walkUp.signupId! } });
    expect(gone.status).toBe('CANCELLED');
    expect(await db().charge.count({ where: { signupId: walkUp.signupId!, status: 'VOID' } })).toBe(
      1,
    );
    expect(
      (await db().activity.findUniqueOrThrow({ where: { id: paidActivityId } })).registeredCount,
    ).toBe(0);
    await undoCheckIn(t.boardCtx, activityId, signups.anna!);
  });

  it('refuses walk-ups who are not active members', async () => {
    const trashed = await t.createMember('trashed@checkin.test');
    await db().member.update({ where: { id: trashed }, data: { deletedAt: new Date() } });
    await expect(
      manualCheckIn(t.boardCtx, activityId, { memberId: trashed }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      manualCheckIn(t.boardCtx, activityId, { memberId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('counts unnamed walk-in guests relatively and never below zero', async () => {
    expect((await adjustWalkInGuests(t.boardCtx, activityId, 3)).walkInGuests).toBe(3);
    const both = await Promise.all([
      adjustWalkInGuests(t.boardCtx, activityId, 1),
      adjustWalkInGuests(t.boardCtx, activityId, 1),
    ]);
    expect(Math.max(...both.map((x) => x.walkInGuests))).toBe(5);
    expect((await adjustWalkInGuests(t.boardCtx, activityId, -50)).walkInGuests).toBe(0);
  });

  it('searches active members by name and shows where they stand', async () => {
    await manualCheckIn(t.boardCtx, activityId, { memberId: bram }).catch(() => undefined);
    const hits = await searchForCheckIn(t.boardCtx, activityId, 'tester');
    const byName = new Map(hits.map((h) => [h.member.displayName.split(' ')[0], h.state]));
    expect(byName.get('anna')).toBe('REGISTERED');
    expect(byName.get('bram')).toBe('CHECKED_IN');
    expect(byName.get('carla')).toBe('WAITLISTED');
    expect(byName.get('dirk')).toBe('NOT_SIGNED_UP');
    expect(byName.get('eva')).toBe('NOT_SIGNED_UP');
    expect(await searchForCheckIn(t.boardCtx, activityId, 'zzzzz')).toEqual([]);
  });

  it('limits who may run the door', async () => {
    // Trainer role: yes. Plain member and a member of an unrelated committee: no.
    expect(
      (await scanCheckIn(trainerCtx(outsider), activityId, { code: tokenFor(signups.bram!) }))
        .outcome,
    ).toBe('ALREADY_CHECKED_IN');
    await expect(
      scanCheckIn(t.memberCtx(outsider), activityId, { code: tokenFor(signups.bram!) }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(getCheckInSummary(t.memberCtx(outsider), activityId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      searchForCheckIn(t.memberCtx(outsider), activityId, 'anna'),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(adjustWalkInGuests(t.memberCtx(outsider), activityId, 1)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // The committee that runs the Borrel can, but only for the Borrel.
    expect((await getCheckInSummary(t.memberCtx(committeeMember), activityId)).activity.title).toBe(
      'Borrel',
    );
    await expect(
      getCheckInSummary(t.memberCtx(committeeMember), otherActivityId),
    ).rejects.toBeInstanceOf(NotFoundError);
    const mine = await listCheckInActivities(t.memberCtx(committeeMember));
    expect(mine.map((a) => a.title)).toEqual(['Borrel']);
    expect(await listCheckInActivities(t.memberCtx(outsider))).toEqual([]);

    // Ended committee seats stop working.
    await db().committeeMembership.updateMany({
      where: { memberId: committeeMember },
      data: { endedAt: new Date(Date.now() - 1000) },
    });
    await expect(
      getCheckInSummary(t.memberCtx(committeeMember), activityId),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses team trainings, which use the team attendance sheet', async () => {
    const season = await db().teamSeason.create({
      data: {
        tenantId: t.tenant.id,
        name: '26-27',
        startsOn: new Date('2026-09-01'),
        endsOn: new Date('2027-06-30'),
      },
      select: { id: true },
    });
    const group = await db().memberGroup.create({
      data: { tenantId: t.tenant.id, kind: 'GROUP', name: 'Team 1', slug: 'team-1' },
      select: { id: true },
    });
    const team = await db().team.create({
      data: { tenantId: t.tenant.id, seasonId: season.id, groupId: group.id, name: 'Team 1' },
      select: { id: true },
    });
    const training = await makeActivity('Training', { teamId: team.id });
    await expect(getCheckInSummary(t.boardCtx, training)).rejects.toMatchObject({
      code: 'activity.team_event',
    });
  });

  it('keeps tenants apart', async () => {
    await expect(getCheckInSummary(other.boardCtx, activityId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      scanCheckIn(other.boardCtx, activityId, { code: tokenFor(signups.bram!) }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('gives a member their own valid tickets, and the public page shows the first name only', async () => {
    const tickets = await listMyTickets(t.memberCtx(anna));
    expect(tickets.map((x) => x.activity.title).sort()).toEqual(['Borrel', 'Pubquiz', 'Race']);
    const ticket = tickets.find((x) => x.activity.title === 'Borrel')!;
    expect(ticket).toMatchObject({ expectedCount: 2, guestCount: 1, status: 'REGISTERED' });
    expect(ticket.qrPayload).toMatch(/\/ticket\/[A-Za-z0-9_-]{87}$/);

    // Waitlisted and cancelled signups get no ticket.
    expect(await listMyTickets(t.memberCtx(carla))).toEqual([]);
    expect(await listMyTickets(t.memberCtx(dirk))).toEqual([]);
    expect(await listMyTickets(t.memberCtx(anna), { activityId })).toHaveLength(1);
    await expect(
      listMyTickets({ ...t.memberCtx(anna), actor: { type: 'ANONYMOUS', label: 'x' } as never }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const token = ticket.url.split('/ticket/')[1]!;
    const publicView = await getPublicTicket(t.tenant, token);
    expect(publicView).toMatchObject({
      state: 'VALID',
      firstName: 'anna',
      activityTitle: 'Borrel',
      expectedCount: 2,
    });
    expect(JSON.stringify(publicView)).not.toContain('Tester');
    expect(JSON.stringify(publicView)).not.toContain('@');

    await expect(getPublicTicket(other.tenant, token)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getPublicTicket(t.tenant, 'A'.repeat(87))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('queues a confirmation mail with the ticket link when a member signs up, not when waitlisted', async () => {
    const open = await makeActivity('Filmavond', { locationName: 'Zaal 1', capacity: 1 });
    const result = await createSignup(t.memberCtx(eva), open, { guestCount: 0 });
    expect(result.status).toBe('REGISTERED');
    const mail = await db().emailMessage.findFirst({
      where: { tenantId: t.tenant.id, memberId: eva, template: 'signup.confirmed' },
    });
    expect(mail).not.toBeNull();
    const vars = mail!.payload as Record<string, string>;
    expect(vars.title).toBe('Filmavond');
    expect(vars.location).toBe('Zaal 1');
    expect(vars.url).toMatch(/\/ticket\/[A-Za-z0-9_-]{87}$/);

    const waitlisted = await createSignup(t.memberCtx(committeeMember), open, { guestCount: 0 });
    expect(waitlisted.status).toBe('WAITLISTED');
    expect(
      await db().emailMessage.count({
        where: { memberId: committeeMember, template: 'signup.confirmed' },
      }),
    ).toBe(0);
  });
});
