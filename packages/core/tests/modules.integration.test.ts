import { ALL_MODULES_ON, DEFAULT_MODULES } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ValidationError,
  getTenantBootstrap,
  isModuleEnabled,
  loadModules,
  sendDueCampaigns,
  updateModules,
} from '../src';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

describe.skipIf(!available)('association modules', () => {
  let t: TestTenant;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('modules');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('gives an association that never chose every module', async () => {
    expect(await loadModules(t.tenant.id)).toEqual(ALL_MODULES_ON);
    expect((await getTenantBootstrap(t.tenant)).modules).toEqual(ALL_MODULES_ON);
  });

  it('refuses a set where a module lacks its prerequisite', async () => {
    await expect(
      updateModules(t.boardCtx, { modules: { ...ALL_MODULES_ON, invoicing: false } }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await loadModules(t.tenant.id)).toEqual(ALL_MODULES_ON);
  });

  it('stores the set, audits the change and shows it in the bootstrap', async () => {
    const next = { ...DEFAULT_MODULES, teams: true };
    const view = await updateModules(t.boardCtx, { modules: next });
    expect(view.modules).toEqual(next);
    expect(await loadModules(t.tenant.id)).toEqual(next);
    expect(await isModuleEnabled({ id: t.tenant.id }, 'sponsors')).toBe(false);

    const boot = await getTenantBootstrap(t.tenant);
    expect(boot.modules.teams).toBe(true);
    expect(boot.modules.sponsors).toBe(false);
    expect(boot.sponsors).toEqual([]);

    const audit = await systemClient().auditLog.findFirst({
      where: { tenantId: t.tenant.id, action: 'tenant.modules_updated' },
      orderBy: { createdAt: 'desc' },
    });
    // Only what changed: teams was already on (everything was).
    expect(audit?.after).toMatchObject({ sponsors: false, publicApi: false });
    expect(audit?.after).not.toHaveProperty('teams');
  });

  it('prefers the set carried on the context over the database', async () => {
    expect(
      await isModuleEnabled(
        { id: t.tenant.id, modules: { ...ALL_MODULES_ON, teams: false } },
        'teams',
      ),
    ).toBe(false);
  });

  it('leaves scheduled campaigns alone while campaigns are off', async () => {
    await updateModules(t.boardCtx, { modules: { ...DEFAULT_MODULES, campaigns: false } });
    const campaign = await systemClient().emailCampaign.create({
      data: {
        tenantId: t.tenant.id,
        subject: 'Off',
        bodyHtml: '<p>Hi</p>',
        status: 'SCHEDULED',
        scheduledAt: new Date(Date.now() - 60_000),
      },
      select: { id: true },
    });
    await sendDueCampaigns();
    const after = await systemClient().emailCampaign.findUniqueOrThrow({
      where: { id: campaign.id },
    });
    expect(after.status).toBe('SCHEDULED');
  });
});
