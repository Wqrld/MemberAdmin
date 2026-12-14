import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { runBulkAction } from '../src/services/bulk-service';
import {
  getConsentOverview,
  giveOwnConsent,
  withdrawOwnConsent,
} from '../src/services/consent-service';
import { createGroup } from '../src/services/group-service';
import { compileMemberWhere } from '../src/services/member-filter';
import {
  createMemberAsBoard,
  listMembers,
  signUp,
  updateMemberAsBoard,
} from '../src/services/member-service';
import { getPreferences, updatePreferences } from '../src/services/notification-service';
import {
  applyDueResignations,
  decideResignation,
  requestResignation,
} from '../src/services/resignation-service';
import {
  createSavedFilter,
  listSavedFilters,
  updateSavedFilter,
} from '../src/services/saved-filter-service';
import { createSignupForm, getPublicSignupForm } from '../src/services/signup-form-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const listQuery = { limit: 100, sort: 'lastName', direction: 'asc' } as const;

const withPermissions = (ctx: ServiceContext, permissions: Permission[]): ServiceContext => ({
  ...ctx,
  actor: { ...(ctx.actor as Extract<ServiceContext['actor'], { type: 'MEMBER' }>), permissions },
});

describe.skipIf(!available)('register operations and intake', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@ops.test`;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('ops');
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

  it('filters with and/or/not, null-safe negation, and as_of from status history', async () => {
    const a = await mk('anna', { city: 'Utrecht' });
    const b = await mk('bram', { city: 'Ede' });
    const c = await mk('carla'); // no city: must survive "not Utrecht"

    const ids = async (filter: unknown, asOf?: Date) => {
      const where = await compileMemberWhere(t.tenant.id, {
        base: { deletedAt: null },
        filters: [filter as never],
        asOf,
      });
      return (await forTenant(t.tenant.id).member.findMany({ where, select: { id: true } })).map(
        (m) => m.id,
      );
    };

    expect(await ids({ not: { field: 'city', op: 'eq', value: 'Utrecht' } })).toEqual(
      expect.arrayContaining([b.id, c.id]),
    );
    expect(await ids({ not: { field: 'city', op: 'eq', value: 'Utrecht' } })).not.toContain(a.id);
    expect(
      await ids({
        or: [
          { field: 'city', op: 'eq', value: 'utrecht' },
          { field: 'city', op: 'eq', value: 'ede' },
        ],
      }),
    ).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(await ids({ field: 'city', op: 'isNull' })).toContain(c.id);

    // As-of: bram becomes ALUMNUS effective 2025-06-01.
    await updateMemberAsBoard(t.boardCtx, b.id, {
      status: 'ALUMNUS',
      statusEffectiveAt: new Date('2025-06-01T00:00:00Z'),
    });
    const active = { field: 'status', op: 'in', value: ['ACTIVE'] };
    expect(await ids(active)).not.toContain(b.id);
    // Before the change he was still active... but status history starts at creation (now), so no one existed in 2024.
    expect(await ids(active, new Date('2024-01-01'))).toEqual([]);
    // History with real dates (as an import writes it):
    await systemClient().memberStatusChange.createMany({
      data: [
        {
          tenantId: t.tenant.id,
          memberId: c.id,
          fromStatus: null,
          toStatus: 'ACTIVE',
          effectiveAt: new Date('2020-01-01'),
        },
        {
          tenantId: t.tenant.id,
          memberId: c.id,
          fromStatus: 'ACTIVE',
          toStatus: 'INACTIVE',
          effectiveAt: new Date('2023-01-01'),
        },
      ],
    });
    expect(await ids(active, new Date('2021-05-05'))).toContain(c.id);
    expect(await ids(active, new Date('2023-05-05'))).not.toContain(c.id);

    const page = await listMembers(t.boardCtx, {
      ...listQuery,
      status: 'ACTIVE',
      as_of: new Date('2021-05-05'),
    });
    expect(page.items.map((m) => m.id)).toContain(c.id);
  });

  it('saved filters: personal vs shared visibility and edit rights', async () => {
    const memberId = await t.createMember(email('reader'));
    const reader = withPermissions(t.memberCtx(memberId), [PERMISSIONS.MEMBERS_READ]);
    const definition = { field: 'status', op: 'in', value: ['ACTIVE'] } as never;

    const shared = await createSavedFilter(t.boardCtx, {
      name: 'Shared',
      definition,
      shared: true,
    });
    const personal = await createSavedFilter(t.boardCtx, {
      name: 'Mine',
      definition,
      shared: false,
    });
    await expect(
      createSavedFilter(reader, { name: 'Nope', definition, shared: true }),
    ).rejects.toThrow(/members:write/);

    const seen = (await listSavedFilters(reader)).map((f) => f.name);
    expect(seen).toContain('Shared');
    expect(seen).not.toContain('Mine');
    expect((await listSavedFilters(reader)).find((f) => f.name === 'Shared')?.editable).toBe(false);
    await expect(updateSavedFilter(reader, shared.id, { name: 'Hijack' })).rejects.toThrow();
    await expect(updateSavedFilter(reader, personal.id, { name: 'x' })).rejects.toThrow(); // not visible

    const viaFilter = await listMembers(t.boardCtx, { ...listQuery, savedFilterId: shared.id });
    expect(viaFilter.items.length).toBeGreaterThan(0);
  });

  it('bulk actions: permissions, status change with effective date, skips, groups, trash', async () => {
    const x = await mk('bulkx');
    const y = await mk('bulky', { status: 'ALUMNUS' });
    const group = await createGroup(t.boardCtx, { name: 'Bulk', kind: 'TAG' } as never);
    const ids = [x.id, y.id, '00000000-0000-7000-8000-000000000000'];

    const memberId = await t.createMember(email('limited'));
    const limited = withPermissions(t.memberCtx(memberId), [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.MEMBERS_WRITE,
    ]);
    await expect(
      runBulkAction(limited, { ids, action: { kind: 'trash' }, dryRun: false }),
    ).rejects.toThrow(/members:delete/);
    await expect(
      runBulkAction(limited, {
        ids,
        action: { kind: 'add_to_group', groupId: group.id },
        dryRun: false,
      }),
    ).rejects.toThrow(/groups:write/);
    await expect(
      runBulkAction(limited, { ids, action: { kind: 'export' }, dryRun: false }),
    ).rejects.toThrow(/members:export/);
    // `email` is implemented (B4): a body is required, then it sends a one-off campaign
    await expect(
      runBulkAction(t.boardCtx, { ids, action: { kind: 'email' }, dryRun: false }),
    ).rejects.toMatchObject({ status: 400, code: 'validation_failed' });
    const mail = await runBulkAction(t.boardCtx, {
      ids,
      action: { kind: 'email', subject: 'Hi {{first_name}}', bodyHtml: '<p>Hi</p>' },
      dryRun: false,
    });
    expect(mail).toMatchObject({ action: 'email' });
    expect(mail.matched).toBeGreaterThan(0);
    expect(mail.affected).toBe(mail.matched);
    expect(mail.campaignId).toBeTruthy();

    const effectiveAt = new Date('2024-03-01T00:00:00Z');
    const dry = await runBulkAction(t.boardCtx, {
      ids,
      action: { kind: 'change_status', status: 'INACTIVE', effectiveAt, reason: 'Sabbatical' },
      dryRun: true,
    });
    expect(dry).toMatchObject({ matched: 2, affected: 1 });
    expect(
      (await forTenant(t.tenant.id).member.findUniqueOrThrow({ where: { id: x.id } })).status,
    ).toBe('ACTIVE');

    const result = await runBulkAction(t.boardCtx, {
      ids,
      action: { kind: 'change_status', status: 'INACTIVE', effectiveAt, reason: 'Sabbatical' },
      dryRun: false,
    });
    expect(result).toMatchObject({ matched: 2, affected: 1 });
    expect(result.skipped.map((s) => s.reason).sort()).toEqual(['invalid_transition', 'not_found']);
    const history = await forTenant(t.tenant.id).memberStatusChange.findFirstOrThrow({
      where: { memberId: x.id, toStatus: 'INACTIVE' },
    });
    expect(history.effectiveAt).toEqual(effectiveAt);
    expect(history.reason).toBe('Sabbatical');

    const added = await runBulkAction(t.boardCtx, {
      filter: { field: 'q', op: 'contains', value: 'bulk' },
      action: { kind: 'add_to_group', groupId: group.id },
      dryRun: false,
    });
    expect(added.affected).toBe(2);
    const again = await runBulkAction(t.boardCtx, {
      ids: [x.id],
      action: { kind: 'add_to_group', groupId: group.id },
      dryRun: false,
    });
    expect(again).toMatchObject({ affected: 0, skippedCount: 1 });
    const removed = await runBulkAction(t.boardCtx, {
      ids: [x.id],
      action: { kind: 'remove_from_group', groupId: group.id },
      dryRun: false,
    });
    expect(removed.affected).toBe(1);

    const trashed = await runBulkAction(t.boardCtx, {
      ids: [x.id],
      action: { kind: 'trash' },
      dryRun: false,
    });
    expect(trashed.affected).toBe(1);
    const audit = await forTenant(t.tenant.id).auditLog.findFirst({
      where: { action: 'member.bulk_action' },
    });
    expect(audit).not.toBeNull();
  });

  it('consents: newsletter consent and notification preference stay in sync', async () => {
    const m = await mk('consent');
    const ctx = t.memberCtx(m.id);
    await giveOwnConsent(ctx, m.id, { purpose: 'NEWSLETTER' });
    expect((await getPreferences(ctx, m.id)).newsletters).toBe(true);
    await withdrawOwnConsent(ctx, m.id, 'NEWSLETTER');
    expect((await getPreferences(ctx, m.id)).newsletters).toBe(false);

    await updatePreferences(ctx, m.id, {
      newsletters: true,
      activityReminders: true,
      paymentReminders: true,
      waitlistAlerts: true,
    });
    const overview = await getConsentOverview(ctx, m.id);
    expect(overview.current.map((c) => c.purpose)).toEqual(['NEWSLETTER']);
    expect(overview.history).toHaveLength(2);

    // Another member cannot give consent for them; the board can read it.
    const other = t.memberCtx(await t.createMember(email('nosy')));
    await expect(giveOwnConsent(other, m.id, { purpose: 'PHOTO' })).rejects.toThrow();
    await expect(getConsentOverview(other, m.id)).rejects.toThrow();
    expect((await getConsentOverview(t.boardCtx, m.id)).history).toHaveLength(2);
  });

  it('resignation: board decides, past dates apply at once, future dates wait for the job', async () => {
    const soon = await mk('resign-now');
    const later = await mk('resign-later');
    const today = new Date(new Date().toISOString().slice(0, 10));

    const r1 = await requestResignation(t.memberCtx(soon.id), soon.id, {
      desiredEndDate: today,
      reason: 'Moving',
    });
    await expect(
      requestResignation(t.memberCtx(soon.id), soon.id, { desiredEndDate: today }),
    ).rejects.toMatchObject({ code: 'resignation.already_requested' });
    await expect(
      decideResignation(t.memberCtx(soon.id), r1.id, { decision: 'APPROVED' }),
    ).rejects.toThrow(/members:approve/);
    const decided = await decideResignation(t.boardCtx, r1.id, { decision: 'APPROVED' });
    expect(decided.status).toBe('APPLIED');
    const after = await forTenant(t.tenant.id).member.findUniqueOrThrow({ where: { id: soon.id } });
    expect(after.status).toBe('ALUMNUS');
    expect(after.leftAt?.toISOString().slice(0, 10)).toBe(today.toISOString().slice(0, 10));

    const future = new Date(Date.now() + 40 * 86_400_000);
    const r2 = await requestResignation(t.memberCtx(later.id), later.id, {
      desiredEndDate: future,
    });
    const pending = await decideResignation(t.boardCtx, r2.id, { decision: 'APPROVED' });
    expect(pending.status).toBe('APPROVED');
    expect(
      (await forTenant(t.tenant.id).member.findUniqueOrThrow({ where: { id: later.id } })).status,
    ).toBe('ACTIVE');
    // The daily job picks it up once the date has arrived.
    await systemClient().resignationRequest.update({
      where: { id: r2.id },
      data: { effectiveAt: new Date(Date.now() - 1000) },
    });
    await applyDueResignations();
    expect(
      (await forTenant(t.tenant.id).member.findUniqueOrThrow({ where: { id: later.id } })).status,
    ).toBe('ALUMNUS');
  });

  it('sign-up form: assigns the tier, enforces required consent, records consents', async () => {
    const tier = await systemClient().membershipTier.create({
      data: {
        tenantId: t.tenant.id,
        name: 'Form tier',
        priceCents: 1000,
        requiresApproval: false,
        selfServe: false,
      },
      select: { id: true },
    });
    const form = await createSignupForm(t.boardCtx, {
      slug: 'join-me',
      title: 'Join',
      tierId: tier.id,
      customFieldIds: [],
      consents: [
        { purpose: 'NEWSLETTER', label: 'Newsletter please', required: false },
        { purpose: 'PRIVACY', label: 'Privacy', required: true, textVersion: 'v2' },
      ],
      paymentOnSignup: true,
      mandateOnSignup: false,
      embedAllowedOrigins: ['https://www.club.nl'],
      active: true,
    } as never);
    expect(form.shareUrl).toContain('/join/join-me');
    expect(form.frameAncestors).toBe("'self' https://www.club.nl");
    await expect(
      createSignupForm(t.boardCtx, { slug: 'join-me', title: 'dup' } as never),
    ).rejects.toMatchObject({ code: 'signup_form.slug_taken' });
    await expect(
      createSignupForm(withPermissions(t.memberCtx(t.boardMemberId), []), {
        slug: 'x1',
        title: 'x',
      } as never),
    ).rejects.toThrow(/settings:manage/);

    const anon = {
      ...t.boardCtx,
      actor: { type: 'ANONYMOUS', label: 'anonymous' },
    } as ServiceContext;
    expect((await getPublicSignupForm(anon, 'join-me')).tier?.name).toBe('Form tier');

    const base = {
      firstName: 'Nieuw',
      lastName: 'Lid',
      email: email('joiner'),
      acceptTerms: true as const,
      formSlug: 'join-me',
    };
    await expect(
      signUp(anon, { ...base, consents: [{ purpose: 'NEWSLETTER', given: true }] }),
    ).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(
      signUp(anon, { ...base, consents: [{ purpose: 'OTHER', given: true }] }),
    ).rejects.toMatchObject({ code: 'validation_failed' });

    const result = await signUp(anon, {
      ...base,
      consents: [
        { purpose: 'PRIVACY', given: true },
        { purpose: 'NEWSLETTER', given: false },
      ],
    });
    expect(result).toMatchObject({
      status: 'ACTIVE',
      paymentRequested: true,
      mandateRequested: false,
    });
    const consents = await forTenant(t.tenant.id).consent.findMany({
      where: { memberId: result.memberId },
    });
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({
      purpose: 'PRIVACY',
      source: 'SIGNUP_FORM',
      sourceRef: form.id,
      textVersion: 'v2',
      textSnapshot: 'Privacy',
    });
    const memberships = await forTenant(t.tenant.id).membership.findMany({
      where: { memberId: result.memberId },
    });
    expect(memberships.map((m) => m.tierId)).toEqual([tier.id]);
    expect(
      (
        await forTenant(t.tenant.id).notificationPreference.findUniqueOrThrow({
          where: { memberId: result.memberId },
        })
      ).newsletters,
    ).toBe(false);
  });
});
