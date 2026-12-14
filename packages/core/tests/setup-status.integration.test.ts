import { PERMISSIONS, SETUP_STEP_KEYS, type Permission } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { DPA_VERSION } from '../src/dpa/text';
import {
  getSetupStatus,
  sendSetupTestEmail,
  setSetupHidden,
  setStepDismissed,
} from '../src/services/setup-service';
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

describe.skipIf(!available)('setup checklist status', () => {
  let t: TestTenant;
  const state = async (key: string, ctx = t.boardCtx) =>
    (await getSetupStatus(ctx)).steps.find((s) => s.key === key)?.state;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('setup');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('starts at zero for a new tenant', async () => {
    const s = await getSetupStatus(t.boardCtx);
    expect(s.steps.map((x) => x.key)).toEqual([...SETUP_STEP_KEYS]);
    expect(s.completed).toBe(0);
    expect(s.total).toBe(SETUP_STEP_KEYS.length);
    expect(s.brandNew).toBe(true);
    expect(s.allDone).toBe(false);
  });

  it('derives completion from real data', async () => {
    const db = systemClient();
    const id = t.tenant.id;

    await db.tenantBranding.upsert({
      where: { tenantId: id },
      create: { tenantId: id },
      update: {},
    });
    expect(await state('branding')).toBe('todo'); // defaults do not count
    await db.tenantBranding.update({ where: { tenantId: id }, data: { primaryColor: '#16a34a' } });
    expect(await state('branding')).toBe('done');

    const tier = await db.membershipTier.create({
      data: { tenantId: id, name: 'Member', priceCents: 2500 },
    });
    expect(await state('tiers')).toBe('done');
    expect(await state('dues')).toBe('todo');
    await db.duesRule.create({
      data: { tenantId: id, tierId: tier.id, name: 'Yearly', amountCents: 2500 },
    });
    expect(await state('dues')).toBe('done');

    await db.billingSettings.upsert({
      where: { tenantId: id },
      create: { tenantId: id, creditorId: 'NL02ZZZ123456780000' },
      update: {},
    });
    expect(await state('billing')).toBe('todo'); // needs the IBAN as well
    await db.billingSettings.update({
      where: { tenantId: id },
      data: { creditorIbanEncrypted: Buffer.from('x') },
    });
    expect(await state('billing')).toBe('done');

    await db.signupForm.create({
      data: {
        tenantId: id,
        slug: 'join',
        title: 'Join',
        tierId: tier.id,
        active: false,
        embedAllowedOrigins: [],
      },
    });
    expect(await state('signupForm')).toBe('todo');
    await db.signupForm.updateMany({ where: { tenantId: id }, data: { active: true } });
    const s = await getSetupStatus(t.boardCtx);
    expect(s.steps.find((x) => x.key === 'signupForm')?.state).toBe('done');
    expect(s.signupFormSlug).toBe('join');
    expect(s.brandNew).toBe(false);

    await db.dpaSignature.create({
      data: {
        tenantId: id,
        version: DPA_VERSION,
        locale: 'nl',
        textHash: 'x',
        signerName: 'Board',
      },
    });
    expect(await state('dpa')).toBe('done');

    // the board step ignores the caller's own role, and counts a pending invite
    expect(await state('board')).toBe('todo');
    await db.invite.create({
      data: {
        tenantId: id,
        email: 'x@setup.test',
        roleIds: [],
        tokenHash: `h-${Date.now()}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    expect(await state('board')).toBe('done');
  });

  it('skips only skippable steps, reopens them, and a finished step stays done', async () => {
    await expect(setStepDismissed(t.boardCtx, 'branding', true)).rejects.toThrow();
    let s = await setStepDismissed(t.boardCtx, 'import', true);
    expect(s.steps.find((x) => x.key === 'import')?.state).toBe('skipped');
    s = await setStepDismissed(t.boardCtx, 'import', false);
    expect(s.steps.find((x) => x.key === 'import')?.state).toBe('todo');
    await setStepDismissed(t.boardCtx, 'import', true);
  });

  it('test email ticks the email step, then everything is done and hide persists', async () => {
    const s = await sendSetupTestEmail(t.boardCtx);
    expect(s.steps.find((x) => x.key === 'email')?.state).toBe('done');
    expect(s.allDone).toBe(true);
    expect(s.completed).toBe(s.total);
    expect((await setSetupHidden(t.boardCtx, true)).hidden).toBe(true);
    expect((await getSetupStatus(t.boardCtx)).hidden).toBe(true);
    expect((await setSetupHidden(t.boardCtx, false)).hidden).toBe(false);
  });

  it('is permission-aware', async () => {
    const treasurer = withPermissions(t.boardCtx, [PERMISSIONS.PAYMENTS_MANAGE]);
    const s = await getSetupStatus(treasurer);
    expect(s.steps.map((x) => x.key)).toEqual(['billing']);
    expect(s.total).toBe(1);
    await expect(setSetupHidden(treasurer, true)).rejects.toThrow();
    await expect(setStepDismissed(treasurer, 'import', true)).rejects.toThrow();
    const none = await getSetupStatus(withPermissions(t.boardCtx, []));
    expect(none.total).toBe(0);
    expect(none.allDone).toBe(false);
  });

  it('is isolated per tenant', async () => {
    const other = await createTestTenant('setup2');
    try {
      const s = await getSetupStatus(other.boardCtx);
      expect(s.completed).toBe(0);
      expect(s.hidden).toBe(false);
    } finally {
      await other.cleanup();
    }
  });
});
