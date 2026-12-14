import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRedis, resetEnvCache } from '@memberadmin/core';
import { systemClient } from '@memberadmin/database';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';
import { internalRoutes } from '../src/modules/internal.routes';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from '../../../packages/core/tests/helpers/tenant';

const available =
  (await databaseReachable()) &&
  (await getRedis()
    .ping()
    .then(
      () => true,
      () => false,
    ));
const SECRET = 'test-secret-for-the-tls-hook-0123456789';

describe.skipIf(!available)('GET /internal/domain-allowed (on-demand TLS hook)', () => {
  let t: TestTenant;
  let server: Server;
  let base: string;
  const hostname = `tls-${Date.now().toString(36)}.club.nl`;
  const previous = process.env.CADDY_ASK_SECRET;

  const ask = (domain: string, key: string | null = SECRET) =>
    fetch(
      `${base}/internal/domain-allowed?domain=${encodeURIComponent(domain)}${key === null ? '' : `&key=${key}`}`,
    );

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('tls');
    await systemClient().tenantDomain.createMany({
      data: [
        { tenantId: t.tenant.id, hostname, verificationStatus: 'VERIFIED', verifiedAt: new Date() },
        { tenantId: t.tenant.id, hostname: `pending-${hostname}`, verificationStatus: 'PENDING' },
      ],
    });
    // Clear any rate-limit state left by earlier runs from this IP.
    const redis = getRedis();
    const keys = await redis.keys('ratelimit:domain-allowed:*');
    if (keys.length > 0) await redis.del(...keys);

    const app = express();
    app.use('/internal', internalRoutes());
    app.use(errorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server?.close();
    if (previous === undefined) delete process.env.CADDY_ASK_SECRET;
    else process.env.CADDY_ASK_SECRET = previous;
    resetEnvCache();
    await t?.cleanup();
  });

  it('is disabled until a secret is configured', async () => {
    delete process.env.CADDY_ASK_SECRET;
    resetEnvCache();
    expect((await ask(hostname)).status).toBe(404);
  });

  it('refuses a missing or wrong secret, even for a verified domain', async () => {
    process.env.CADDY_ASK_SECRET = SECRET;
    resetEnvCache();
    expect((await ask(hostname, null)).status).toBe(403);
    expect((await ask(hostname, 'wrong-secret-wrong-secret-0000')).status).toBe(403);
  });

  it('allows verified domains only', async () => {
    process.env.CADDY_ASK_SECRET = SECRET;
    resetEnvCache();
    expect((await ask(hostname)).status).toBe(200);
    expect((await ask(`pending-${hostname}`)).status).toBe(404);
    expect((await ask('not-registered.example.org')).status).toBe(404);
    expect((await ask('')).status).toBe(404);
  });
});
