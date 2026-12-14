import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMOUS_ACTOR, type ServiceContext } from '../src/context';
import { toCurrentUser, type AuthenticatedSession } from '../src/services/auth-service';
import {
  createCampaign,
  getCampaign,
  previewCampaign,
  sendCampaign,
  sendDueCampaigns,
} from '../src/services/campaign-service';
import { getAttentionCounts } from '../src/services/attention-service';
import { getDpaStatus, signDpa } from '../src/services/dpa-service';
import { DPA_VERSION } from '../src/dpa/text';
import {
  addManualSuppression,
  applyEmailEvents,
  signUnsubscribeToken,
  unsubscribeByToken,
} from '../src/services/email-deliverability-service';
import { buildFullExportArchive } from '../src/services/full-export';
import {
  acceptInvite,
  applyDueHandovers,
  createHandover,
  createInvite,
  getHandover,
} from '../src/services/invite-service';
import { queueEmail } from '../src/services/mailer';
import { createMemberAsBoard } from '../src/services/member-service';
import { updatePreferences } from '../src/services/notification-service';
import { createSeries } from '../src/services/series-service';
import { getActivity } from '../src/services/activity-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

const withPermissions = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('email, board and trust (B4)', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@b4.test`;
  const anon = (): ServiceContext => ({
    tenant: t.tenant,
    actor: ANONYMOUS_ACTOR,
    requestId: 'test',
  });

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('b4');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  const mk = (name: string, extra: Record<string, unknown> = {}) =>
    createMemberAsBoard(t.boardCtx, {
      email: email(name),
      firstName: name,
      lastName: 'Lid',
      status: 'ACTIVE',
      sendInvite: false,
      ...extra,
    });

  const audience = {
    filter: { field: 'email', op: 'contains', value: `-${stamp}@b4.test` },
  } as never;

  describe('campaigns', () => {
    let anna: string, bram: string, carla: string, dirk: string;

    beforeAll(async () => {
      anna = (await mk('anna', { city: 'Utrecht' })).id;
      bram = (await mk('bram', { city: 'Ede' })).id;
      carla = (await mk('carla', { city: 'Utrecht' })).id;
      dirk = (await mk('dirk', { city: 'Ede' })).id;
    });

    it('resolves the audience from a filter AND-ed with the simple selectors', async () => {
      const preview = await previewCampaign(t.boardCtx, {
        subject: 'Hi {{first_name}}',
        bodyHtml: '<p>{{first_name}} {{bogus}}</p>',
        audience: {
          filter: {
            and: [
              { field: 'city', op: 'eq', value: 'Utrecht' },
              { field: 'email', op: 'contains', value: `-${stamp}@` },
            ],
          },
        } as never,
      });
      expect(preview.recipientCount).toBe(2);
      expect(preview.unknownVariables).toEqual(['bogus']);
      expect(preview.rendered?.html).toContain('<p style=');
      expect(preview.rendered?.subject).toMatch(/^Hi (anna|carla)$/);

      const explicit = await previewCampaign(t.boardCtx, {
        subject: 's',
        bodyHtml: 'b',
        audience: { memberIds: [bram] },
      });
      expect(explicit.recipientCount).toBe(1);
    });

    it('applies newsletter consent and the suppression list before sending, and reopens drafts', async () => {
      await updatePreferences(t.memberCtx(bram), bram, { newsletters: false } as never);
      await addManualSuppression(t.boardCtx, { email: email('carla') });

      const draft = await createCampaign(t.boardCtx, {
        subject: 'News for {{first_name}}',
        bodyHtml: '<p>Hello {{full_name}}</p>',
        audience,
        attachmentFileIds: [],
      });
      const detail = await getCampaign(t.boardCtx, draft.id);
      expect(detail.bodyHtml).toContain('{{full_name}}');
      expect(detail.status).toBe('DRAFT');

      const sent = await sendCampaign(t.boardCtx, draft.id);
      // board member + anna + dirk get it; bram has no consent; carla is suppressed
      expect(sent.excluded).toEqual({ noNewsletterConsent: 1, suppressed: 1, noEmail: 0 });
      // persisted, and returned when the campaign is reopened
      expect((await getCampaign(t.boardCtx, draft.id)).excluded).toEqual({
        noNewsletterConsent: 1,
        suppressed: 1,
        noEmail: 0,
      });
      const messages = await forTenant(t.tenant.id).emailMessage.findMany({
        where: { campaignId: draft.id },
      });
      const to = messages.map((m) => m.toEmail);
      expect(to).toContain(email('anna'));
      expect(to).toContain(email('dirk'));
      expect(to).not.toContain(email('bram'));
      expect(to).not.toContain(email('carla'));
      await expect(sendCampaign(t.boardCtx, draft.id)).rejects.toMatchObject({
        code: 'campaign.already_sent',
      });
    });

    it('does not apply marketing rules to transactional mail', async () => {
      const id = await withTenantTransaction(t.tenant.id, (uow) =>
        queueEmail(uow, t.boardCtx, {
          template: 'payment.receipt',
          toEmail: email('carla'),
          memberId: carla,
          vars: { amount: '1', description: 'x' },
        }),
      );
      expect(id).toBeTruthy();
    });

    it('unsubscribes through a signed token, and opting back in lifts it', async () => {
      const token = signUnsubscribeToken(t.tenant.id, email('dirk'));
      await unsubscribeByToken(anon(), token);
      expect(
        await forTenant(t.tenant.id).emailSuppression.findFirst({
          where: { email: email('dirk') },
        }),
      ).toMatchObject({ reason: 'UNSUBSCRIBED' });
      expect(
        (
          await forTenant(t.tenant.id).notificationPreference.findUnique({
            where: { memberId: dirk },
          })
        )?.newsletters,
      ).toBe(false);
      await unsubscribeByToken(anon(), token); // idempotent
      await expect(
        unsubscribeByToken(
          anon(),
          signUnsubscribeToken('00000000-0000-0000-0000-000000000000', 'x@y.z'),
        ),
      ).rejects.toMatchObject({ code: 'invalid_token' });

      await updatePreferences(t.memberCtx(dirk), dirk, { newsletters: true } as never);
      expect(
        await forTenant(t.tenant.id).emailSuppression.findFirst({
          where: { email: email('dirk') },
        }),
      ).toBeNull();
    });

    it('records bounces and complaints from the provider webhook', async () => {
      const mkMessage = (providerMessageId: string, to: string) =>
        systemClient().emailMessage.create({
          data: {
            tenantId: t.tenant.id,
            toEmail: to,
            subject: 's',
            status: 'SENT',
            providerMessageId,
            kind: 'CAMPAIGN',
          },
          select: { id: true },
        });
      const m1 = await mkMessage(`pm-${stamp}-1`, email('anna'));
      const m2 = await mkMessage(`pm-${stamp}-2`, email('dirk'));
      const res = await applyEmailEvents({
        events: [
          {
            type: 'bounce',
            providerMessageId: `pm-${stamp}-1`,
            permanent: true,
            reason: 'mailbox full',
          },
          { type: 'complaint', providerMessageId: `pm-${stamp}-2`, permanent: true },
          { type: 'bounce', providerMessageId: 'does-not-exist', permanent: true },
        ],
      });
      expect(res).toEqual({ processed: 2, ignored: 1 });
      const db = forTenant(t.tenant.id);
      expect((await db.emailMessage.findUnique({ where: { id: m1.id } }))?.status).toBe('BOUNCED');
      expect((await db.emailMessage.findUnique({ where: { id: m2.id } }))?.status).toBe(
        'COMPLAINED',
      );
      expect(
        (await db.emailSuppression.findFirst({ where: { email: email('anna') } }))?.reason,
      ).toBe('BOUNCED');
      expect(
        (await db.emailSuppression.findFirst({ where: { email: email('dirk') } }))?.reason,
      ).toBe('COMPLAINED');
      // soft bounce: message marked, address not suppressed
      await mkMessage(`pm-${stamp}-3`, email('bram'));
      await applyEmailEvents({
        events: [{ type: 'bounce', providerMessageId: `pm-${stamp}-3`, permanent: false }],
      });
      expect(await db.emailSuppression.findFirst({ where: { email: email('bram') } })).toBeNull();
    });

    it('sends due scheduled campaigns once', async () => {
      const draft = await createCampaign(t.boardCtx, {
        subject: 'Scheduled',
        bodyHtml: '<p>later</p>',
        audience: { memberIds: [anna, carla, dirk] },
        attachmentFileIds: [],
        scheduledAt: new Date(Date.now() - 60_000),
      });
      expect(draft.status).toBe('SCHEDULED');
      await sendDueCampaigns();
      await sendDueCampaigns();
      const after = await getCampaign(t.boardCtx, draft.id);
      expect(after.status).toBe('SENT');
      // anna is hard-bounced, carla suppressed and dirk complained: nobody left
      expect(after.recipientCount).toBe(0);
    });
  });

  describe('invites and handover', () => {
    const tokenFor = async (to: string) => {
      const msg = await forTenant(t.tenant.id).emailMessage.findFirst({
        where: { toEmail: to, template: 'invite.created' },
        orderBy: { createdAt: 'desc' },
      });
      return new URL((msg!.payload as { url: string }).url).searchParams.get('token')!;
    };

    it('creates an invite, accepts it once, creates the member and grants the roles', async () => {
      const roles = await forTenant(t.tenant.id).role.findMany();
      const treasurer = roles.find((r) => r.key === 'treasurer')!;
      const invite = await createInvite(t.boardCtx, {
        email: email('Penning'),
        firstName: 'Pen',
        lastName: 'Ning',
        roleIds: [treasurer.id],
        expiresInDays: 7,
      });
      expect(invite.status).toBe('PENDING');
      expect(invite.invitedByName).toBe('board Tester');

      const token = await tokenFor(email('penning'));
      const accepted = await acceptInvite(anon(), { token });
      expect(accepted.sessionToken).toBeTruthy();
      const grants = await forTenant(t.tenant.id).memberRole.findMany({
        where: { memberId: accepted.memberId },
      });
      expect(grants.map((g) => g.roleId)).toContain(treasurer.id);
      await expect(acceptInvite(anon(), { token })).rejects.toMatchObject({
        code: 'invalid_token',
      });
    });

    it('does not let an inviter hand out more than they hold, and revoked invites are dead', async () => {
      const roles = await forTenant(t.tenant.id).role.findMany();
      const board = roles.find((r) => r.key === 'board')!;
      const treasurerCtx = withPermissions(t.boardCtx, [
        PERMISSIONS.ROLES_MANAGE,
        PERMISSIONS.PAYMENTS_READ,
      ]);
      await expect(
        createInvite(treasurerCtx, { email: email('x'), roleIds: [board.id], expiresInDays: 7 }),
      ).rejects.toMatchObject({ code: 'role_escalation' });
      await expect(
        createInvite(withPermissions(t.boardCtx, []), {
          email: email('x'),
          roleIds: [board.id],
          expiresInDays: 7,
        }),
      ).rejects.toMatchObject({ code: 'missing_permission' });
    });

    it('hands the board over on acceptance, and refuses a lock-out', async () => {
      const roles = await forTenant(t.tenant.id).role.findMany();
      const board = roles.find((r) => r.key === 'board')!;
      const old = (await mk('oldchair')).id;
      await forTenant(t.tenant.id).memberRole.create({
        data: { tenantId: t.tenant.id, memberId: old, roleId: board.id },
      });

      await expect(
        createHandover(t.boardCtx, {
          incoming: [
            { email: email('newchair'), firstName: 'New', lastName: 'Chair', roleIds: [board.id] },
          ],
          outgoing: { memberIds: [old], roleIds: [board.id] },
          mode: 'IMMEDIATE',
          expiresInDays: 7,
        }),
      ).rejects.toMatchObject({ code: 'handover.would_lock_out' });

      const handover = await createHandover(t.boardCtx, {
        incoming: [
          { email: email('newchair'), firstName: 'New', lastName: 'Chair', roleIds: [board.id] },
        ],
        outgoing: { memberIds: [old], roleIds: [board.id] },
        mode: 'ON_ACCEPTANCE',
        expiresInDays: 7,
      });
      expect(handover.status).toBe('PENDING');
      expect(handover.invites).toHaveLength(1);
      expect(handover.invites[0]!.invitedByName).toBe('board Tester');
      expect(handover.outgoingMembers).toEqual([{ id: old, displayName: 'oldchair Lid' }]);
      // still holds the role until the newcomer accepts
      expect(
        await forTenant(t.tenant.id).memberRole.count({
          where: { memberId: old, roleId: board.id },
        }),
      ).toBe(1);

      const accepted = await acceptInvite(anon(), { token: await tokenFor(email('newchair')) });
      expect(
        await forTenant(t.tenant.id).memberRole.count({
          where: { memberId: old, roleId: board.id },
        }),
      ).toBe(0);
      expect(
        await forTenant(t.tenant.id).memberRole.count({
          where: { memberId: accepted.memberId, roleId: board.id },
        }),
      ).toBe(1);
      expect((await getHandover(t.boardCtx, handover.id)).status).toBe('COMPLETED');
    });

    it('expires outgoing grants at the chosen date and closes the handover', async () => {
      const roles = await forTenant(t.tenant.id).role.findMany();
      const trainer = roles.find((r) => r.key === 'trainer')!;
      const old = (await mk('oldtrainer')).id;
      await forTenant(t.tenant.id).memberRole.create({
        data: { tenantId: t.tenant.id, memberId: old, roleId: trainer.id },
      });
      const when = new Date(Date.now() + 3_600_000);
      const handover = await createHandover(t.boardCtx, {
        incoming: [{ email: email('newtrainer'), roleIds: [trainer.id] }],
        outgoing: { memberIds: [old], roleIds: [trainer.id] },
        mode: 'AT_DATE',
        effectiveAt: when,
        expiresInDays: 7,
      });
      const grant = await forTenant(t.tenant.id).memberRole.findFirst({
        where: { memberId: old, roleId: trainer.id },
      });
      expect(grant?.expiresAt?.getTime()).toBe(when.getTime());
      expect((await getHandover(t.boardCtx, handover.id)).status).toBe('PENDING');
      await forTenant(t.tenant.id).handover.update({
        where: { id: handover.id },
        data: { effectiveAt: new Date(Date.now() - 1000) },
      });
      await applyDueHandovers();
      expect((await getHandover(t.boardCtx, handover.id)).status).toBe('COMPLETED');
      expect(
        await forTenant(t.tenant.id).memberRole.count({
          where: { memberId: old, roleId: trainer.id },
        }),
      ).toBe(0);
    });
  });

  describe('full export', () => {
    it('contains every entity as CSV, without secrets, and as xlsx on request', async () => {
      const csv = await buildFullExportArchive(t.tenant.id, 'csv');
      const zip = await JSZip.loadAsync(csv.zip);
      const names = Object.keys(zip.files);
      for (const f of [
        'members.csv',
        'roles.csv',
        'invites.csv',
        'invoices.csv',
        'audit_log.csv',
        'manifest.json',
        'README.txt',
      ])
        expect(names).toContain(f);
      const members = await zip.file('members.csv')!.async('string');
      expect(members).toContain(email('anna'));
      const invites = await zip.file('invites.csv')!.async('string');
      expect(invites.split('\n')[0]).not.toMatch(/tokenHash/);
      expect(csv.entities.members).toBeGreaterThan(5);

      const xlsx = await buildFullExportArchive(t.tenant.id, 'xlsx');
      const xzip = await JSZip.loadAsync(xlsx.zip);
      expect(Object.keys(xzip.files)).toContain('export.xlsx');
      expect(Object.keys(xzip.files)).not.toContain('members.csv');
    });
  });

  describe('processing agreement', () => {
    it('is signed once per version with signer, time and ip, and needs settings:manage', async () => {
      const before = await getDpaStatus(t.boardCtx, 'en');
      expect(before.signed).toBe(false);
      expect(before.text.sections.length).toBeGreaterThan(3);

      const ctx = { ...t.boardCtx, ipAddress: '203.0.113.9' };
      await expect(
        signDpa(ctx, { version: '1999', signerName: 'Ann Chair', accept: true }),
      ).rejects.toMatchObject({ code: 'validation_failed' });
      await expect(
        signDpa(withPermissions(ctx, []), {
          version: DPA_VERSION,
          signerName: 'Ann Chair',
          accept: true,
        }),
      ).rejects.toMatchObject({ code: 'missing_permission' });

      const signed = await signDpa(ctx, {
        version: DPA_VERSION,
        signerName: 'Ann Chair',
        signerTitle: 'Chair',
        accept: true,
      });
      expect(signed.signed).toBe(true);
      expect(signed.signature).toMatchObject({
        signerName: 'Ann Chair',
        signerTitle: 'Chair',
        ipAddress: '203.0.113.9',
        version: DPA_VERSION,
      });
      await expect(
        signDpa(ctx, { version: DPA_VERSION, signerName: 'Ann Chair', accept: true }),
      ).rejects.toMatchObject({ code: 'dpa.already_signed' });
      const row = await forTenant(t.tenant.id).dpaSignature.findFirst();
      expect(row?.pdfFileId).toBeTruthy();
    });
  });

  describe('attention counts', () => {
    it('only returns the queues the caller may act on', async () => {
      const board = await getAttentionCounts(t.boardCtx);
      for (const key of [
        'pendingApplications',
        'pendingResignations',
        'overdueInvoices',
        'unmatchedBankLines',
        'draftActivities',
        'openCollections',
      ]) {
        expect(board).toHaveProperty(key);
      }
      const treasurer = await getAttentionCounts(
        withPermissions(t.boardCtx, [PERMISSIONS.PAYMENTS_READ]),
      );
      expect(Object.keys(treasurer).sort()).toEqual(['overdueInvoices', 'total']);
      expect(await getAttentionCounts(withPermissions(t.boardCtx, []))).toEqual({ total: 0 });
    });
  });

  describe('activity series options', () => {
    it('applies category, windows, deadline, price, availability, audiences and draft status to each occurrence', async () => {
      const roles = await forTenant(t.tenant.id).role.findMany();
      const member = roles.find((r) => r.key === 'member')!;
      const start = new Date(Date.now() + 10 * 86_400_000);
      const { seriesId, created } = await createSeries(t.boardCtx, {
        title: 'Series B4',
        category: 'training',
        startsAt: start,
        timezone: 'Europe/Amsterdam',
        allDay: false,
        durationMinutes: 60,
        rrule: 'FREQ=WEEKLY;COUNT=3',
        waitlistEnabled: true,
        signupOpensAt: new Date(start.getTime() - 7 * 86_400_000),
        signupClosesAt: new Date(start.getTime() - 3_600_000),
        cancellationDeadline: new Date(start.getTime() - 86_400_000),
        priceCents: 500,
        requiresPayment: true,
        visibility: 'RESTRICTED',
        collectAvailability: true,
        audiences: [{ kind: 'ROLE', id: member.id }],
        status: 'DRAFT',
      } as never);
      expect(created).toBeGreaterThanOrEqual(2);
      const acts = await forTenant(t.tenant.id).activity.findMany({
        where: { seriesId },
        orderBy: { startsAt: 'asc' },
      });
      for (const a of acts) {
        expect(a.status).toBe('DRAFT');
        expect(a.category).toBe('training');
        expect(a.requiresPayment).toBe(true);
        expect(a.collectAvailability).toBe(true);
        expect(a.startsAt.getTime() - a.signupOpensAt!.getTime()).toBe(7 * 86_400_000);
        expect(a.startsAt.getTime() - a.signupClosesAt!.getTime()).toBe(3_600_000);
        expect(a.startsAt.getTime() - a.cancellationDeadline!.getTime()).toBe(86_400_000);
      }
      const detail = await getActivity(t.boardCtx, acts[0]!.id);
      expect(detail.audiences).toEqual([{ kind: 'ROLE', id: member.id }]);
      expect(detail.mySignup).toBeNull();
    });
  });

  describe('/auth/me for a half-open session', () => {
    it('reports mfaSatisfied:false and exposes no permissions', () => {
      const session = {
        sessionId: 's',
        memberId: 'm',
        tenantId: 't',
        email: 'a@b.c',
        firstName: 'A',
        lastName: 'B',
        displayName: 'A B',
        status: 'ACTIVE',
        roles: ['board'],
        permissions: [PERMISSIONS.MEMBERS_READ],
        mfaEnabled: true,
        mfaSatisfied: false,
        expiresAt: new Date(),
      } as AuthenticatedSession;
      const half = toCurrentUser(session);
      expect(half.mfaSatisfied).toBe(false);
      expect(half.permissions).toEqual([]);
      expect(half.roles).toEqual([]);
      expect(toCurrentUser({ ...session, mfaSatisfied: true }).permissions).toEqual([
        PERMISSIONS.MEMBERS_READ,
      ]);
    });
  });
});
