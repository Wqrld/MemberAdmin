import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { getRedis, loadEnv } from '@memberadmin/core';
import express, { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';
import { resolveTenant } from '../src/middleware/tenant';
import { platformBootstrap, tenantRoutes } from '../src/modules/tenant.routes';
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

type Reply = { status: number; etag?: string; body: unknown };

/** fetch() will not send a custom Host header, so this goes through node:http. */
function get(base: string, host: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      `${base}/api/tenant/bootstrap`,
      { headers: { host, ...headers } },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => (raw += chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            etag: res.headers.etag,
            body: raw ? (JSON.parse(raw) as unknown) : undefined,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe.skipIf(!available)('GET /api/tenant/bootstrap per host', () => {
  let t: TestTenant;
  let server: Server;
  let base: string;
  const root = () => loadEnv().ROOT_DOMAIN;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('hostboot');
    // The same mounting order as createApp(): platform first, then tenant resolution.
    const api = Router();
    api.get('/tenant/bootstrap', platformBootstrap());
    api.use(resolveTenant());
    api.use('/tenant', tenantRoutes());
    const app = express();
    app.use('/api', api);
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await t?.cleanup();
  });

  it('answers "platform" with the root domain on the bare root and on www.', async () => {
    for (const host of [root(), `www.${root()}`, `${root().toUpperCase()}:5173`]) {
      const reply = await get(base, host);
      expect(reply.status, host).toBe(200);
      expect(reply.body).toEqual({ kind: 'platform', rootDomain: root() });
    }
  });

  it('revalidates the platform answer with an ETag', async () => {
    const first = await get(base, root());
    expect(first.etag).toBeTruthy();
    const again = await get(base, root(), { 'if-none-match': first.etag! });
    expect(again.status).toBe(304);
  });

  it('sends the root domain with an association bootstrap', async () => {
    const reply = await get(base, `${t.tenant.slug}.${root()}`);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      kind: 'association',
      rootDomain: root(),
      tenantId: t.tenant.id,
      slug: t.tenant.slug,
    });
  });

  it('still refuses a host that is neither the platform nor an association', async () => {
    const reply = await get(base, `no-such-club-${Date.now().toString(36)}.${root()}`);
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ error: { code: 'unknown_host' } });
  });
});
