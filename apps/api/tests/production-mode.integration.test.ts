import { EVENT_MODULES, type EventType } from '@memberadmin/contracts';
import {
  ConflictError,
  FeatureDisabledError,
  ModuleDisabledError,
  changeTenantBetaKeys,
  createImport,
  createWebhookEndpoint,
  describeTenantRelease,
  getImportCatalog,
  getModulesView,
  getRedis,
  getTenantBootstrap,
  listEmailTemplates,
  loadEnv,
  purgeTicketBuyerData,
  relayOutboxEvents,
  resetEnvCache,
  resolveTenantByHost,
  updateModules,
  type TenantContext,
} from '@memberadmin/core';
import { systemClient } from '@memberadmin/database';
import type { Request } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from '../../../packages/core/tests/helpers/tenant';
import { moduleGuard } from '../src/middleware/modules';

/**
 * Production mode end to end through the service layer and the route guard
 * (docs/production-mode.md, "Tests"). The process runs with PRODUCTION_MODE on.
 */
const available = await databaseReachable();
const redisUp = await getRedis()
  .ping()
  .then(
    () => true,
    () => false,
  );

function guard(path: string, tenant: TenantContext): Promise<unknown> {
  return new Promise((resolve) => {
    moduleGuard()({ path, tenant } as unknown as Request, {} as never, (err?: unknown) =>
      resolve(err),
    );
  });
}

describe.skipIf(!available || !redisUp)('production mode', () => {
  const previous = process.env.PRODUCTION_MODE;
  let a: TestTenant;
  let b: TestTenant;
  const host = (t: TestTenant) => `${t.tenant.slug}.${loadEnv().ROOT_DOMAIN}`;
  const resolve = (t: TestTenant) => resolveTenantByHost(host(t));
  const storedModules = async (t: TestTenant) =>
    (await systemClient().tenant.findUniqueOrThrow({ where: { id: t.tenant.id } }))
      .modules as Record<string, boolean> | null;

  beforeAll(async () => {
    process.env.PRODUCTION_MODE = 'true';
    resetEnvCache();
    expect(loadEnv().productionMode).toBe(true);
    registerTestPorts();
    a = await createTestTenant('prodmode-a');
    b = await createTestTenant('prodmode-b');
  });

  afterAll(async () => {
    await a?.cleanup();
    await b?.cleanup();
    if (previous === undefined) delete process.env.PRODUCTION_MODE;
    else process.env.PRODUCTION_MODE = previous;
    resetEnvCache();
  });

  it("answers 404 on a hidden module's routes even when it is stored as on", async () => {
    // Never configured: everything is stored as on.
    expect(await storedModules(a)).toBeNull();
    const ctx = await resolve(a);
    expect(ctx.modules?.teams).toBe(false);
    expect(await guard('/teams/abc/roster', ctx)).toBeInstanceOf(ModuleDisabledError);
    expect(await guard('/expenses/claims', ctx)).toMatchObject({
      status: 404,
      code: 'module_disabled',
    });
    expect(await guard('/v1/people', ctx)).toBeInstanceOf(ModuleDisabledError);
    expect(await guard('/activities', ctx)).toBeUndefined();
    expect(await guard('/members/me', ctx)).toBeUndefined();
    // Feature routes: an experimental feature is never served.
    expect(await guard('/demo/start', ctx)).toBeInstanceOf(FeatureDisabledError);
    expect(await guard('/settings/privacy', ctx)).toMatchObject({
      status: 404,
      code: 'feature_disabled',
    });
  });

  it('leaves hidden modules and features out of the bootstrap', async () => {
    const boot = await getTenantBootstrap(await resolve(a));
    expect(boot.modules).toHaveProperty('activities', true);
    expect(boot.modules).toHaveProperty('sepa');
    for (const hidden of ['teams', 'checkin', 'ticketing', 'expenses', 'publicApi']) {
      expect(boot.modules, hidden).not.toHaveProperty(hidden);
    }
    expect(boot.features).toMatchObject({ passwordLogin: true });
    for (const hidden of [
      'publicDemo',
      'pwaInstall',
      'privacyMode',
      'receiptReader',
      'importCongressus',
    ]) {
      expect(boot.features, hidden).not.toHaveProperty(hidden);
    }
    // The settings page lists only available modules.
    const view = await getModulesView({ ...a.boardCtx, tenant: await resolve(a) });
    expect(Object.keys(view.modules)).not.toContain('teams');
    expect(view.modules.activities).toBe(true);
  });

  it('cannot switch a hidden module on, and keeps its stored value when saving others', async () => {
    // Never configured = all on, so sending true for hidden `sponsors` is not a switch: nothing to store.
    await expect(updateModules(a.boardCtx, { modules: { sponsors: true } })).resolves.toBeDefined();
    expect(await storedModules(a)).toBeNull();

    await systemClient().tenant.update({
      where: { id: a.tenant.id },
      data: { modules: { teams: false, tab: true } },
    });
    const err = await updateModules(a.boardCtx, { modules: { teams: true } }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err).toMatchObject({ status: 409, code: 'module_unavailable' });

    // Saving the visible ones (or even sending false for a hidden one) leaves hidden values alone.
    const view = await updateModules(a.boardCtx, {
      modules: { campaigns: false, tab: false },
    });
    expect(view.modules.campaigns).toBe(false);
    expect(view.modules).not.toHaveProperty('tab');
    const stored = await storedModules(a);
    expect(stored).toMatchObject({ campaigns: false, tab: true, teams: false });
  });

  it('shows a beta module only to the association opted in, at once', async () => {
    // Warm the cache first: the change must not wait for it to expire.
    expect((await resolve(a)).modules?.expenses).toBe(false);
    expect((await resolve(b)).modules?.expenses).toBe(false);

    await systemClient().tenant.update({
      where: { id: a.tenant.id },
      data: { modules: { expenses: true } },
    });
    const { after } = await changeTenantBetaKeys(a.tenant.slug, 'add', [
      'expenses',
      'receiptReader',
    ]);
    expect(after).toEqual(['expenses', 'receiptReader']);

    const ctxA = await resolve(a);
    expect(ctxA.modules?.expenses).toBe(true);
    expect(ctxA.features?.receiptReader).toBe(true);
    expect(await guard('/expenses/claims', ctxA)).toBeUndefined();
    expect((await getTenantBootstrap(ctxA)).features.receiptReader).toBe(true);

    const ctxB = await resolve(b);
    expect(ctxB.modules?.expenses).toBe(false);
    expect(await guard('/expenses/claims', ctxB)).toBeInstanceOf(ModuleDisabledError);

    const audit = await systemClient().auditLog.findFirst({
      where: { tenantId: a.tenant.id, action: 'tenant.beta_changed' },
    });
    expect(audit?.after).toEqual({ betaKeys: ['expenses', 'receiptReader'] });

    await changeTenantBetaKeys(a.tenant.slug, 'remove', ['expenses']);
    expect((await resolve(a)).modules?.expenses).toBe(false);
    // Hidden again, but what the association stored is kept.
    expect((await storedModules(a))?.expenses).toBe(true);
    const release = await describeTenantRelease(a.tenant.slug);
    expect(release.ineffective).toEqual(['receiptReader']);
  });

  it('refuses unknown keys in the CLI service', async () => {
    await expect(changeTenantBetaKeys(a.tenant.slug, 'add', ['bogus'])).rejects.toThrow(
      /Unknown key/,
    );
  });

  it('offers only available import presets and refuses a hidden one', async () => {
    const ctx = { ...a.boardCtx, tenant: await resolve(a) };
    const catalog = await getImportCatalog(ctx);
    expect(catalog.presets.map((p) => p.preset)).toEqual(['GENERIC']);
    await expect(
      createImport(ctx, {
        filename: 'x.csv',
        preset: 'CONGRESSUS',
        body: Buffer.from('a,b\n1,2\n'),
      }),
    ).rejects.toBeInstanceOf(FeatureDisabledError);
  });

  it('leaves templates of hidden modules out of the editor', async () => {
    const keys = (await listEmailTemplates(a.boardCtx)).items.map((t) => t.key);
    expect(keys).toContain('invoice.new');
    expect(keys).not.toContain('ticket.confirmed');
    expect(keys).not.toContain('expense.paid');
    expect(keys).not.toContain('team.training-moved');
  });

  it('does not deliver webhook events of a hidden module', async () => {
    // Webhooks belong to the public API, which is beta: opt b in.
    await changeTenantBetaKeys(b.tenant.slug, 'add', ['publicApi']);
    const ctx = { ...b.boardCtx, tenant: await resolve(b) };
    const endpoint = await createWebhookEndpoint(ctx, {
      url: 'http://127.0.0.1:9/never',
      eventTypes: ['committee.created', 'member.created'],
    });
    // No event of a beta module exists yet, so pretend committees were one (restored below).
    const original = EVENT_MODULES['committee.created' as EventType];
    EVENT_MODULES['committee.created' as EventType] = 'teams';
    try {
      await systemClient().outboxEvent.createMany({
        data: [
          { tenantId: b.tenant.id, type: 'committee.created', payload: {} },
          { tenantId: b.tenant.id, type: 'member.created', payload: {} },
        ],
      });
      const relayed = await relayOutboxEvents(b.tenant.id);
      expect(relayed).toEqual({ published: 2, deliveries: 1 });
      const types = (
        await systemClient().webhookDelivery.findMany({ where: { endpointId: endpoint.id } })
      ).map((d) => d.eventType);
      expect(types).toEqual(['member.created']);
    } finally {
      EVENT_MODULES['committee.created' as EventType] = original;
    }

    // Without the public API opted in, nothing is delivered at all.
    await systemClient().outboxEvent.create({
      data: { tenantId: a.tenant.id, type: 'member.created', payload: {} },
    });
    await systemClient().webhookEndpoint.create({
      data: {
        tenantId: a.tenant.id,
        url: 'http://127.0.0.1:9/never',
        eventTypes: ['member.created'],
        secretEncrypted: new Uint8Array(1),
      },
    });
    expect(await relayOutboxEvents(a.tenant.id)).toEqual({ published: 1, deliveries: 0 });
  });

  it('still purges ticket buyer data of an association whose ticketing is hidden', async () => {
    expect((await resolve(a)).modules?.ticketing).toBe(false);
    const db = systemClient();
    const ended = new Date(Date.now() - 40 * 86_400_000);
    const activity = await db.activity.create({
      data: {
        tenantId: a.tenant.id,
        title: 'Long ago',
        slug: `long-ago-${Date.now().toString(36)}`,
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        startsAt: new Date(ended.getTime() - 3_600_000),
        endsAt: ended,
        timezone: 'Europe/Amsterdam',
      },
      select: { id: true },
    });
    const type = await db.ticketType.create({
      data: { tenantId: a.tenant.id, activityId: activity.id, name: 'Entry', priceCents: 0 },
      select: { id: true },
    });
    const order = await db.ticketOrder.create({
      data: {
        tenantId: a.tenant.id,
        activityId: activity.id,
        ticketTypeId: type.id,
        quantity: 1,
        unitPriceCents: 0,
        totalCents: 0,
        status: 'PAID',
        paidAt: ended,
        buyerName: 'Old Buyer',
        buyerEmail: 'old@tickets.test',
        holdExpiresAt: ended,
      },
      select: { id: true },
    });

    expect(await purgeTicketBuyerData()).toBeGreaterThanOrEqual(1);
    const purged = await db.ticketOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(purged).toMatchObject({ buyerName: null, buyerEmail: null });
    expect(purged.purgedAt).toBeInstanceOf(Date);
  });
});
