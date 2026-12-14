import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSignup } from '../src/services/signup-service';
import {
  addPlayer,
  answerTraining,
  archiveTeam,
  cancelTraining,
  createSeason,
  createTeam,
  createTraining,
  exportAttendanceCsv,
  getAttendanceSheet,
  getOverview,
  getTeam,
  listTeams,
  listTrainings,
  removePlayer,
  rolloverTeam,
  saveAttendance,
  searchCandidates,
  setTeamStaff,
  updateTraining,
} from '../src/services/team-service';
import { deleteGroup } from '../src/services/group-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;

describe.skipIf(!available)('teams', () => {
  let t: TestTenant;
  let seasonId: string;
  let teamId: string;
  let trainer: string;
  let captain: string;
  let anna: string;
  let bram: string;
  let carl: string;
  let outsider: string;
  const stamp = Date.now();
  const ago = (days: number) => new Date(Date.now() - days * DAY);

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('teams');
    [trainer, captain, anna, bram, carl, outsider] = (await Promise.all(
      ['trainer', 'captain', 'anna', 'bram', 'carl', 'outsider'].map((n) =>
        t.createMember(`${n}-${stamp}@teams.test`),
      ),
    )) as [string, string, string, string, string, string];

    const season = await createSeason(t.boardCtx, {
      name: '2026-27',
      startsOn: '2026-09-01',
      endsOn: '2027-08-31',
    });
    seasonId = season.id;
    const team = await createTeam(t.boardCtx, { seasonId, name: 'Heren 1', trainerIds: [trainer] });
    teamId = team.id;
    await setTeamStaff(t.boardCtx, teamId, captain, 'CAPTAIN');
    for (const id of [anna, bram, carl, captain]) await addPlayer(t.memberCtx(trainer), teamId, id);
    // They joined at the start of the season, before the (past) trainings below.
    const group = await systemClient().team.findUniqueOrThrow({
      where: { id: teamId },
      select: { groupId: true },
    });
    await systemClient().memberGroupMembership.updateMany({
      where: { groupId: group.groupId },
      data: { startedAt: ago(60) },
    });
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('is a group underneath, and the group cannot be deleted from under the team', async () => {
    const team = await getTeam(t.boardCtx, teamId);
    expect(team.warnings).toEqual([]);
    expect(team.rosterCount).toBe(4);
    await expect(deleteGroup(t.boardCtx, team.groupId)).rejects.toMatchObject({
      code: 'group.is_team',
    });
  });

  it('lets only the team and the board see a team, and hides contact details from players', async () => {
    await expect(getTeam(t.memberCtx(outsider), teamId)).rejects.toMatchObject({ status: 404 });
    expect(await listTeams(t.memberCtx(outsider), {})).toEqual([]);

    const asPlayer = await getTeam(t.memberCtx(anna), teamId);
    expect(asPlayer.myRole).toBe('PLAYER');
    expect(asPlayer.roster.every((p) => p.email === null && p.phone === null)).toBe(true);
    expect(asPlayer.access).toEqual({
      canManage: false,
      canTakeAttendance: false,
      canAdminister: false,
    });
    // The trainer's contact details are shown to the whole team.
    expect(asPlayer.contacts.map((c) => c.memberId)).toContain(trainer);

    const asTrainer = await getTeam(t.memberCtx(trainer), teamId);
    expect(asTrainer.access.canManage).toBe(true);
    expect(asTrainer.roster.find((p) => p.memberId === anna)?.email).toContain('anna-');

    const mine = await listTeams(t.memberCtx(anna), {});
    expect(mine.map((x) => x.id)).toEqual([teamId]);
  });

  it('lets a trainer manage the roster by name, but not assign trainers', async () => {
    const found = await searchCandidates(t.memberCtx(trainer), teamId, 'outsider');
    expect(found).toEqual([
      { memberId: outsider, displayName: expect.stringContaining('outsider') },
    ]);
    expect(JSON.stringify(found)).not.toContain('@');

    await expect(searchCandidates(t.memberCtx(anna), teamId, 'outsider')).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      setTeamStaff(t.memberCtx(trainer), teamId, outsider, 'TRAINER'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(addPlayer(t.memberCtx(anna), teamId, outsider)).rejects.toMatchObject({
      status: 403,
    });

    await addPlayer(t.memberCtx(trainer), teamId, outsider);
    await expect(addPlayer(t.memberCtx(trainer), teamId, outsider)).rejects.toMatchObject({
      code: 'team.already_member',
    });
    await removePlayer(t.memberCtx(trainer), teamId, outsider);
    expect((await getTeam(t.boardCtx, teamId)).rosterCount).toBe(4);
  });

  it('schedules a weekly training for the roster only, answered with one tap instead of a signup', async () => {
    const start = new Date(Date.now() + 2 * DAY);
    const result = await createTraining(t.memberCtx(trainer), teamId, {
      kind: 'TRAINING',
      startsAt: start,
      durationMinutes: 90,
      timezone: 'Europe/Amsterdam',
      repeatWeekly: true,
      until: new Date(Date.now() + 24 * DAY),
      locationName: 'Sporthal',
    });
    expect(result.created).toBeGreaterThanOrEqual(3);

    const upcoming = await listTrainings(t.memberCtx(anna), teamId, {
      scope: 'upcoming',
      limit: 30,
    });
    expect(upcoming).toHaveLength(result.created);
    expect(upcoming[0]).toMatchObject({ kind: 'TRAINING', status: 'PUBLISHED', expected: 4 });

    const first = upcoming[0]!;
    await answerTraining(t.memberCtx(anna), teamId, first.id, { response: 'YES' });
    await answerTraining(t.memberCtx(bram), teamId, first.id, {
      response: 'NO',
      comment: 'Tentamen',
    });
    const after = (
      await listTrainings(t.memberCtx(anna), teamId, { scope: 'upcoming', limit: 1 })
    )[0]!;
    expect(after.myAvailability).toBe('YES');
    expect(after.availability).toEqual({ yes: 1, no: 1, maybe: 0, unanswered: 2 });

    await expect(
      answerTraining(t.memberCtx(outsider), teamId, first.id, { response: 'YES' }),
    ).rejects.toMatchObject({ status: 404 });
    // A team training is not an activity you sign up for.
    await expect(
      createSignup(t.memberCtx(anna), first.id, { guestCount: 0 }),
    ).rejects.toMatchObject({ code: 'activity.team_event' });

    const summary = (await listTeams(t.memberCtx(anna), {}))[0]!;
    expect(summary.nextSession).toMatchObject({ id: first.id, myAvailability: 'YES' });
  });

  it('tells the team when a training is moved or cancelled, and nobody else', async () => {
    const [next] = await listTrainings(t.memberCtx(trainer), teamId, {
      scope: 'upcoming',
      limit: 2,
    }).then((l) => l.slice(1));
    const queued = (template: string) =>
      systemClient().emailMessage.findMany({ where: { tenantId: t.tenant.id, template } });

    await updateTraining(t.memberCtx(trainer), teamId, next!.id, {
      startsAt: new Date(new Date(next!.startsAt).getTime() + 3_600_000),
      notify: true,
    });
    const moved = await queued('team.training-moved');
    // 4 players + trainer, minus the trainer who made the change.
    expect(moved).toHaveLength(4);
    expect(moved.map((m) => m.toEmail)).not.toContain(`trainer-${stamp}@teams.test`);
    expect(moved.map((m) => m.toEmail)).not.toContain(`outsider-${stamp}@teams.test`);

    await cancelTraining(t.memberCtx(trainer), teamId, next!.id, {
      reason: 'Zaal dicht',
      notify: true,
    });
    expect(await queued('activity.cancelled')).toHaveLength(4);
    const view = (
      await listTrainings(t.memberCtx(anna), teamId, { scope: 'upcoming', limit: 5 })
    ).find((x) => x.id === next!.id)!;
    expect(view).toMatchObject({ status: 'CANCELLED', cancellationReason: 'Zaal dicht' });
    await expect(
      answerTraining(t.memberCtx(anna), teamId, next!.id, { response: 'YES' }),
    ).rejects.toMatchObject({ code: 'activity.cancelled' });
  });

  describe('attendance', () => {
    const past: string[] = [];

    beforeAll(async () => {
      // Oldest first: three past trainings.
      for (const days of [21, 14, 7]) {
        const r = await createTraining(t.memberCtx(trainer), teamId, {
          kind: 'TRAINING',
          startsAt: ago(days),
          durationMinutes: 60,
          timezone: 'Europe/Amsterdam',
          repeatWeekly: false,
        });
        past.push(r.firstTrainingId!);
      }
    });

    it('only staff take attendance', async () => {
      await expect(getAttendanceSheet(t.memberCtx(anna), teamId, past[0]!)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        saveAttendance(t.memberCtx(anna), teamId, past[0]!, {
          entries: [{ memberId: anna, status: 'PRESENT' }],
        }),
      ).rejects.toMatchObject({ status: 403 });
      // A captain may.
      await saveAttendance(t.memberCtx(captain), teamId, past[0]!, {
        entries: [
          { memberId: anna, status: 'PRESENT' },
          { memberId: bram, status: 'ABSENT' },
          { memberId: carl, status: 'EXCUSED', reason: 'Ziek' },
        ],
      });
      // Somebody who was never on the roster cannot be marked.
      const stranger = await t.createMember(`stranger-${stamp}@teams.test`);
      await expect(
        saveAttendance(t.memberCtx(trainer), teamId, past[0]!, {
          entries: [{ memberId: stranger, status: 'PRESENT' }],
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('builds the sheet with availability, marks and the absence streak', async () => {
      await saveAttendance(t.memberCtx(trainer), teamId, past[1]!, {
        entries: [
          { memberId: anna, status: 'PRESENT' },
          { memberId: bram, status: 'ABSENT' },
          { memberId: carl, status: 'PRESENT' },
        ],
      });
      await saveAttendance(t.memberCtx(trainer), teamId, past[2]!, {
        entries: [
          { memberId: anna, status: 'ABSENT', reason: 'x' },
          { memberId: bram, status: 'ABSENT' },
          { memberId: carl, status: 'PRESENT' },
          { memberId: anna, status: null },
        ],
      });
      const sheet = await getAttendanceSheet(t.memberCtx(trainer), teamId, past[2]!);
      const row = (id: string) => sheet.rows.find((r) => r.memberId === id)!;
      expect(row(bram)).toMatchObject({ status: 'ABSENT', recentAbsences: 2 });
      expect(row(anna).status).toBeNull();
      expect(row(carl)).toMatchObject({ status: 'PRESENT', recentAbsences: 0 });
      expect(sheet.training.attendance).toMatchObject({ present: 1, absent: 1, unmarked: 2 });
    });

    it('summarises the season per player and exports it', async () => {
      const overview = await getOverview(t.memberCtx(trainer), teamId);
      expect(overview.sessionsHeld).toBe(3);
      const of = (id: string) => overview.members.find((m) => m.memberId === id)!;
      expect(of(bram)).toMatchObject({ present: 0, absent: 3, rate: 0, absentStreak: 3 });
      // Excused is neither a present nor an absence: carl's rate counts only what he could be held to.
      expect(of(carl)).toMatchObject({ present: 2, excused: 1, rate: 1, absentStreak: 0 });
      // anna's last mark was cleared again, so only two marks count.
      expect(of(anna)).toMatchObject({ present: 2, absent: 0, counted: 3 });

      const csv = await exportAttendanceCsv(t.memberCtx(trainer), teamId);
      const lines = csv.trim().split('\r\n');
      expect(lines[0]).toMatch(/^Naam,/);
      expect(lines.find((l) => l.startsWith(`bram-${stamp}`))).toContain('afwezig');
      await expect(getOverview(t.memberCtx(anna), teamId)).rejects.toMatchObject({ status: 403 });
    });
  });

  it('rolls a team over: active players and staff move, others are counted as skipped', async () => {
    await systemClient().member.update({ where: { id: carl }, data: { status: 'ALUMNUS' } });
    const next = await createSeason(t.boardCtx, {
      name: '2027-28',
      startsOn: '2027-09-01',
      endsOn: '2028-08-31',
    });
    const result = await rolloverTeam(t.boardCtx, teamId, {
      seasonId: next.id,
      keepRoster: true,
      keepStaff: true,
    });
    expect(result).toMatchObject({ copied: 3, skipped: 1 });
    await expect(
      rolloverTeam(t.boardCtx, teamId, { seasonId: next.id, keepRoster: true, keepStaff: true }),
    ).rejects.toMatchObject({ code: 'team.already_rolled_over' });

    const rolled = await getTeam(t.boardCtx, result.teamId);
    expect(rolled).toMatchObject({ name: 'Heren 1', previousTeamId: teamId, rosterCount: 3 });
    expect(rolled.staff.map((s) => s.role).sort()).toEqual(['CAPTAIN', 'TRAINER']);
    // History of the old season is untouched.
    expect((await getTeam(t.boardCtx, teamId)).rosterCount).toBe(4);
  });

  it('warns the board about teams without a trainer or players, and archives', async () => {
    const empty = await createTeam(t.boardCtx, { seasonId, name: 'Dames 2', trainerIds: [] });
    expect(empty.warnings.sort()).toEqual(['EMPTY_ROSTER', 'NO_TRAINER']);
    await archiveTeam(t.boardCtx, empty.id);
    const visible = await listTeams(t.boardCtx, { seasonId });
    expect(visible.map((x) => x.name)).not.toContain('Dames 2');
    expect(
      (await listTeams(t.boardCtx, { seasonId, includeArchived: true })).map((x) => x.name),
    ).toContain('Dames 2');
    await expect(
      createTraining(t.memberCtx(trainer), empty.id, {
        kind: 'TRAINING',
        startsAt: new Date(),
        durationMinutes: 60,
        timezone: 'Europe/Amsterdam',
        repeatWeekly: false,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
