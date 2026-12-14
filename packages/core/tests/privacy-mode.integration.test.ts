import { SYSTEM_ROLES, type Permission } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SmtpEmailAdapter } from '../src/adapters/smtp-email';
import type { ServiceContext } from '../src/context';
import { renderShell } from '../src/pwa/pwa-service';
import { getActivity } from '../src/services/activity-service';
import { getOwnCalendarLinks, renderCalendarFeed } from '../src/services/calendar-service';
import { createCampaign, sendCampaign } from '../src/services/campaign-service';
import {
  getCheckInSummary,
  getPublicTicket,
  scanCheckIn,
  searchForCheckIn,
} from '../src/services/checkin-service';
import { signTicketToken } from '../src/services/checkin-token';
import {
  addCommitteeMember,
  createCommittee,
  getCommittee,
} from '../src/services/committee-service';
import { listGroupMembers } from '../src/services/group-service';
import { createInvite } from '../src/services/invite-service';
import { queueEmail } from '../src/services/mailer';
import { getMember } from '../src/services/member-service';
import { getPrivacyModeView, updatePrivacyMode } from '../src/services/privacy-service';
import { cancelSignup, createSignup, listSignups } from '../src/services/signup-service';
import {
  addPlayer,
  cancelTraining,
  createSeason,
  createTeam,
  createTraining,
  getTeam,
  searchCandidates,
} from '../src/services/team-service';
import { getTenantBootstrap } from '../src/services/tenant-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;
const RESTRICTED = { code: 'privacy_mode.restricted' };

describe.skipIf(!available)('privacy mode', () => {
  let t: TestTenant;
  const stamp = Date.now().toString(36);
  // First names are the email local part: distinctive, so a leak is easy to find.
  const names = ['aliceprv', 'bobprv', 'carolprv', 'tinaprv', 'danprv'] as const;
  const id: Record<(typeof names)[number], string> = {} as never;
  let committeeId: string;
  let teamId: string;
  let groupId: string;
  let activityId: string;
  let doorActivityId: string;

  const db = () => systemClient();
  /** The seeded "Lid" role: activities:read, committees:read. */
  const member = (memberId: string): ServiceContext => ({
    tenant: t.tenant,
    requestId: 'test',
    actor: {
      type: 'MEMBER',
      memberId,
      label: 'Member',
      roles: ['member'],
      permissions: SYSTEM_ROLES.find((r) => r.key === 'member')!.permissions as Permission[],
      sessionId: 'test',
    },
  });
  const apiKey = (permissions: Permission[]): ServiceContext => ({
    tenant: t.tenant,
    requestId: 'test',
    actor: { type: 'API_KEY', apiKeyId: 'k', label: 'key', permissions },
  });
  const setMode = (enabled: boolean) => updatePrivacyMode(t.boardCtx, { enabled, confirm: true });
  /** Runs the same assertion with the mode off and on. */
  async function bothWays(check: (on: boolean) => Promise<void>) {
    await setMode(false);
    await check(false);
    await setMode(true);
    await check(true);
    await setMode(false);
  }

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('privacy');
    for (const n of names) id[n] = await t.createMember(`${n}-${stamp}@privacy.test`);

    // Committee: bob holds a seat, alice does not.
    const committee = await createCommittee(t.boardCtx, { name: 'Gebedscommissie' });
    committeeId = committee.id;
    await addCommitteeMember(t.boardCtx, committeeId, { memberId: id.bobprv, role: 'MEMBER' });

    // Team: tina is the trainer by team role only, alice and bob play.
    const season = await createSeason(t.boardCtx, {
      name: 'Seizoen',
      startsOn: '2026-09-01',
      endsOn: '2027-08-31',
    });
    const team = await createTeam(t.boardCtx, {
      seasonId: season.id,
      name: 'Dames 1',
      trainerIds: [id.tinaprv],
    });
    teamId = team.id;
    groupId = team.groupId;
    await addPlayer(t.boardCtx, teamId, id.aliceprv);
    await addPlayer(t.boardCtx, teamId, id.bobprv);

    const start = new Date(Date.now() + 2 * DAY);
    activityId = (
      await db().activity.create({
        data: {
          tenantId: t.tenant.id,
          title: 'Open avond',
          slug: `open-avond-${stamp}`,
          status: 'PUBLISHED',
          visibility: 'PUBLIC',
          capacity: 1,
          waitlistEnabled: true,
          startsAt: start,
          endsAt: new Date(start.getTime() + 2 * 3_600_000),
          timezone: 'Europe/Amsterdam',
        },
        select: { id: true },
      })
    ).id;
    const soon = new Date(Date.now() + 3_600_000);
    doorActivityId = (
      await db().activity.create({
        data: {
          tenantId: t.tenant.id,
          title: 'Borrel',
          slug: `borrel-${stamp}`,
          status: 'PUBLISHED',
          startsAt: soon,
          endsAt: new Date(soon.getTime() + 2 * 3_600_000),
          timezone: 'Europe/Amsterdam',
          committeeId,
        },
        select: { id: true },
      })
    ).id;
  });

  afterAll(async () => {
    if (t) await db().charge.deleteMany({ where: { tenantId: t.tenant.id } });
    await t?.cleanup();
  });

  it('is a setting the board changes with a confirmation, audited, in the bootstrap', async () => {
    expect((await getTenantBootstrap(t.tenant)).privacy).toEqual({
      mode: false,
      strictConsent: false,
    });
    await expect(updatePrivacyMode(t.boardCtx, { enabled: true })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      updatePrivacyMode(member(id.aliceprv), { enabled: true, confirm: true }),
    ).rejects.toMatchObject({
      code: 'missing_permission',
    });

    const on = await setMode(true);
    expect(on).toMatchObject({
      enabled: true,
      strictConsent: true,
      changedByName: expect.any(String),
    });
    expect((await getTenantBootstrap(t.tenant)).privacy).toEqual({
      mode: true,
      strictConsent: true,
    });
    // Only the wording, no confirmation needed.
    await updatePrivacyMode(t.boardCtx, { enabled: true, strictConsent: false });
    expect((await getPrivacyModeView(t.boardCtx)).strictConsent).toBe(false);

    const off = await setMode(false);
    expect(off).toMatchObject({ enabled: false, strictConsent: false });
    const audit = await db().auditLog.findMany({
      where: { tenantId: t.tenant.id, action: 'tenant.privacy_mode_updated' },
    });
    expect(audit.length).toBe(3);
  });

  it('member directory and groups stay board-only', async () => {
    await bothWays(async () => {
      await expect(getMember(member(id.aliceprv), id.bobprv)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        listGroupMembers(member(id.aliceprv), groupId, { limit: 25 } as never),
      ).rejects.toMatchObject({
        status: 403,
      });
      expect((await getMember(t.boardCtx, id.bobprv)).id).toBe(id.bobprv);
    });
  });

  it('committee roster: hidden from members, visible to the committee itself and the board', async () => {
    await bothWays(async (on) => {
      const seen = await getCommittee(member(id.aliceprv), committeeId);
      expect(seen.memberCount).toBe(1);
      expect(seen.membersHidden).toBe(on);
      expect(seen.members.map((m) => m.memberId)).toEqual(on ? [] : [id.bobprv]);
      expect(JSON.stringify(seen)).not.toContain(on ? 'bobprv' : '\u0000');

      expect((await getCommittee(member(id.bobprv), committeeId)).members).toHaveLength(1);
      expect((await getCommittee(t.boardCtx, committeeId)).members).toHaveLength(1);
    });
  });

  it('public API: same rule for keys (committees:read only is hidden, members:read sees)', async () => {
    await bothWays(async (on) => {
      const narrow = await getCommittee(apiKey(['committees:read']), committeeId);
      expect(narrow.members).toHaveLength(on ? 0 : 1);
      const board = await getCommittee(apiKey(['committees:read', 'members:read']), committeeId);
      expect(board.members).toHaveLength(1);
    });
  });

  it('team roster: players see the staff and themselves; staff and board see everyone', async () => {
    await bothWays(async (on) => {
      const alice = await getTeam(member(id.aliceprv), teamId);
      expect(alice.rosterCount).toBe(2);
      expect(alice.rosterHidden).toBe(on);
      const ids = alice.roster.map((r) => r.memberId);
      expect(ids).toContain(id.aliceprv);
      expect(ids).toContain(id.tinaprv); // trainer contact stays
      expect(ids.includes(id.bobprv)).toBe(!on);
      expect(alice.contacts.map((c) => c.memberId)).toEqual([id.tinaprv]);

      const trainer = await getTeam(member(id.tinaprv), teamId);
      expect(trainer.roster.map((r) => r.memberId)).toContain(id.bobprv);
      expect((await getTeam(t.boardCtx, teamId)).roster.map((r) => r.memberId)).toContain(
        id.bobprv,
      );
    });
  });

  it('team candidate search is a directory probe: board only', async () => {
    await bothWays(async (on) => {
      const search = searchCandidates(member(id.tinaprv), teamId, 'carolprv');
      if (on) await expect(search).rejects.toMatchObject(RESTRICTED);
      else expect((await search).map((c) => c.memberId)).toEqual([id.carolprv]);
      expect(await searchCandidates(t.boardCtx, teamId, 'carolprv')).toHaveLength(1);
    });
  });

  it('activities show counts, never who; sign-up lists are board-only', async () => {
    await createSignup(member(id.bobprv), activityId, { guestCount: 0 } as never);
    await bothWays(async () => {
      const detail = await getActivity(member(id.aliceprv), activityId);
      expect(detail.registeredCount).toBe(1);
      const json = JSON.stringify(detail);
      expect(json).not.toContain(id.bobprv);
      expect(json).not.toContain('bobprv');
      await expect(listSignups(member(id.aliceprv), activityId)).rejects.toMatchObject({
        status: 403,
      });
    });
    await cancelSignup(member(id.bobprv), activityId, id.bobprv);
  });

  it('check-in: delegated door staff cannot look people up; public ticket has no name', async () => {
    const carolSignup = (
      await db().activitySignup.create({
        data: {
          tenantId: t.tenant.id,
          activityId: doorActivityId,
          memberId: id.carolprv,
          status: 'REGISTERED',
        },
        select: { id: true },
      })
    ).id;
    const token = signTicketToken({
      tenantId: t.tenant.id,
      activityId: doorActivityId,
      signupId: carolSignup,
    });
    await scanCheckIn(t.boardCtx, doorActivityId, { code: token });
    const door = member(id.bobprv); // committee seat, no sign-up permission

    await bothWays(async (on) => {
      const search = searchForCheckIn(door, doorActivityId, 'carolprv');
      if (on) await expect(search).rejects.toMatchObject(RESTRICTED);
      else expect((await search).map((h) => h.member.id)).toEqual([id.carolprv]);

      const summary = await getCheckInSummary(door, doorActivityId);
      expect(summary.totals).toBeDefined();
      expect(summary.recent).toHaveLength(on ? 0 : 1);
      // The board keeps its view.
      expect((await getCheckInSummary(t.boardCtx, doorActivityId)).recent).toHaveLength(1);
      expect((await searchForCheckIn(t.boardCtx, doorActivityId, 'carolprv')).length).toBe(1);

      const ticket = await getPublicTicket(t.tenant, token);
      expect(ticket.firstName).toBe(on ? null : `carolprv-${stamp}`);
    });
  });

  it('ICS feeds and share previews carry no member data; previews are noindex when on', async () => {
    await createSignup(member(id.aliceprv), activityId, { guestCount: 0 } as never);
    const links = await getOwnCalendarLinks(member(id.aliceprv));
    const token = (url: string) =>
      url
        .split('/')
        .pop()!
        .replace(/\.ics$/, '');
    const shell = '<!doctype html><html><head><title>x</title></head><body></body></html>';
    await bothWays(async (on) => {
      for (const url of [links.mine.url, links.all.url]) {
        const ics = await renderCalendarFeed(t.tenant, token(url));
        expect(ics).toContain('BEGIN:VCALENDAR');
        for (const n of names) expect(ics).not.toContain(n);
        expect(ics).not.toMatch(/ATTENDEE|ORGANIZER/);
      }
      const html = await renderShell(t.tenant, { kind: 'activity', id: activityId }, shell);
      expect(html).toContain('Open avond');
      for (const n of names) expect(html).not.toContain(n);
      expect(html.includes('noindex')).toBe(on);
    });
    await cancelSignup(member(id.aliceprv), activityId, id.aliceprv);
  });

  it('bulk mail: one message per recipient, never a shared address field', async () => {
    await setMode(true);
    const draft = await createCampaign(t.boardCtx, {
      subject: 'Nieuws',
      bodyHtml: '<p>Hallo {{first_name}}</p>',
      audience: { memberIds: [id.aliceprv, id.bobprv, id.carolprv] },
      attachmentFileIds: [],
    });
    const sent = await sendCampaign(t.boardCtx, draft.id);
    const rows = await db().emailMessage.findMany({
      where: { tenantId: t.tenant.id, campaignId: draft.id },
      select: { toEmail: true, memberId: true },
    });
    expect(rows).toHaveLength(sent.recipientCount);
    expect(rows.length).toBe(3);
    expect(new Set(rows.map((r) => r.toEmail)).size).toBe(rows.length);
    for (const row of rows) expect(row.toEmail).toMatch(/^[^,;@\s]+@[^,;@\s]+$/);

    // The queue refuses a list...
    await expect(
      (async () => {
        const { withTenantTransaction } = await import('@memberadmin/database');
        await withTenantTransaction(t.tenant.id, (uow) =>
          queueEmail(uow, t.boardCtx, {
            template: 'auth.login-link',
            toEmail: `a-${stamp}@privacy.test, b-${stamp}@privacy.test`,
            vars: {},
          }),
        );
      })(),
    ).rejects.toThrow(/exactly one recipient/);

    // ...and so does the SMTP adapter, which also drops recipient headers.
    const handed: Array<Record<string, unknown>> = [];
    const smtp = new SmtpEmailAdapter({
      sendMail: async (m: Record<string, unknown>) => {
        handed.push(m);
        return { messageId: 'x' };
      },
    } as never);
    await expect(smtp.send({ to: 'a@x.test,b@x.test', subject: 's', html: 'h' })).rejects.toThrow();
    await smtp.send({
      to: 'a@x.test',
      subject: 's',
      html: 'h',
      headers: { Bcc: 'spy@x.test', cc: 'c@x.test', 'List-Unsubscribe': '<u>' },
    });
    expect(handed).toHaveLength(1);
    expect(handed[0]!.to).toBe('a@x.test');
    expect(handed[0]!.cc).toBeUndefined();
    expect(handed[0]!.bcc).toBeUndefined();
    expect(handed[0]!.headers).toEqual({ 'List-Unsubscribe': '<u>' });
    await setMode(false);
  });

  it('notifications to members never name another member', async () => {
    await setMode(true);
    const before = new Date();
    // Waitlist promotion: dan waits, alice cancels, dan is promoted.
    await createSignup(member(id.aliceprv), activityId, { guestCount: 0 } as never);
    await createSignup(member(id.danprv), activityId, { guestCount: 0 } as never);
    await cancelSignup(member(id.aliceprv), activityId, id.aliceprv);
    // Team mail: a cancelled training.
    const training = await createTraining(member(id.tinaprv), teamId, {
      kind: 'TRAINING',
      startsAt: new Date(Date.now() + 3 * DAY),
      durationMinutes: 60,
      timezone: 'Europe/Amsterdam',
      locationName: 'Zaal',
    } as never);
    expect(training.created).toBe(1);
    const trainings = await db().activity.findMany({
      where: { tenantId: t.tenant.id, teamId },
      select: { id: true },
    });
    await cancelTraining(member(id.tinaprv), teamId, trainings[0]!.id, { notify: true } as never);
    // Board invitation.
    const role = await db().role.findFirstOrThrow({
      where: { tenantId: t.tenant.id, key: 'treasurer' },
    });
    await createInvite(t.boardCtx, {
      email: `new-${stamp}@privacy.test`,
      roleIds: [role.id],
      expiresInDays: 7,
    });

    const mails = await db().emailMessage.findMany({
      where: { tenantId: t.tenant.id, createdAt: { gte: before }, campaignId: null },
      select: { template: true, memberId: true, payload: true },
    });
    const templates = new Set(mails.map((m) => m.template));
    for (const tpl of ['signup.promoted', 'activity.cancelled', 'invite.created'])
      expect(templates).toContain(tpl);
    for (const mail of mails) {
      const body = JSON.stringify(mail.payload);
      for (const n of names) {
        if (mail.memberId === id[n]) continue; // your own name is fine
        expect(body, `${mail.template} names ${n}`).not.toContain(n);
      }
    }
    const invite = mails.find((m) => m.template === 'invite.created')!;
    expect((invite.payload as Record<string, unknown>).inviterName).toMatch(
      /^(het bestuur|the board)$/,
    );
    await setMode(false);
  });
});
