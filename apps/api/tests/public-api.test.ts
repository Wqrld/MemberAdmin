import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import {
  createApiKey,
  createTier,
  createMemberAsBoard,
  getRedis,
  type ServiceContext,
} from '@memberadmin/core';
import { getBaseClient, purgeTenant, systemClient } from '@memberadmin/database';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';
import { openApiHandler, publicApiRoutes } from '../src/modules/public-api.routes';

async function infraReachable(): Promise<boolean> {
  try {
    await getBaseClient().$queryRaw`SELECT 1`;
    await Promise.race([
      getRedis().ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('redis')), 1500)),
    ]);
    return true;
  } catch {
    return false;
  }
}
const available = await infraReachable();

describe.skipIf(!available)('/api/v1 over HTTP', () => {
  let server: Server;
  let base: string;
  let tenantCtx: ServiceContext;
  let tierA: string;
  let tierB: string;
  const keys: Record<string, string> = {};
  const people: Record<string, string> = {};
  const stamp = Date.now();

  const call = (
    key: string | null,
    path: string,
    init: RequestInit & { headers?: Record<string, string> } = {},
  ) =>
    fetch(`${base}/api/v1${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: `Bearer ${keys[key]}` } : {}),
        ...init.headers,
      },
    });

  beforeAll(async () => {
    const created = await systemClient().tenant.create({
      data: {
        slug: `v1http-${stamp.toString(36)}`,
        name: 'V1 http',
        contactEmail: `x@v1http-${stamp}.test`,
        status: 'ACTIVE',
        requiresApproval: false,
        roles: {
          create: [
            {
              key: 'treasurer',
              name: 'Treasurer',
              permissions: [
                PERMISSIONS.MEMBERS_READ,
                PERMISSIONS.PAYMENTS_READ,
                PERMISSIONS.SETTINGS_MANAGE,
              ],
              isSystem: true,
            },
          ],
        },
      },
      select: {
        id: true,
        slug: true,
        name: true,
        timezone: true,
        locale: true,
        currency: true,
        requiresApproval: true,
      },
    });
    const board = await systemClient().member.create({
      data: {
        tenantId: created.id,
        email: `board-${stamp}@v1http.test`,
        firstName: 'B',
        lastName: 'Board',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    const all = Object.values(PERMISSIONS) as Permission[];
    tenantCtx = {
      tenant: created,
      requestId: 't',
      actor: {
        type: 'MEMBER',
        memberId: board.id,
        label: 'b',
        roles: ['board'],
        permissions: all,
        sessionId: 's',
      },
    };
    const mkTier = async (name: string) =>
      (
        await createTier(tenantCtx, {
          name,
          priceCents: 500,
          currency: 'EUR',
          billingInterval: 'YEARLY',
          selfServe: true,
          requiresApproval: true,
          requiresStudentVerification: false,
          position: 0,
        })
      ).id;
    tierA = await mkTier('A');
    tierB = await mkTier('B');
    const role = await systemClient().role.findFirstOrThrow({
      where: { tenantId: created.id, key: 'treasurer' },
    });

    const mkKey = async (name: string, input: Record<string, unknown>) => {
      const k = await createApiKey(tenantCtx, {
        name,
        scopes: [],
        membershipTierIds: [],
        ...input,
      } as never);
      keys[name] = k.key;
      return k;
    };
    await mkKey('rw', {
      scopes: [
        PERMISSIONS.MEMBERS_READ,
        PERMISSIONS.MEMBERS_WRITE,
        PERMISSIONS.MEMBERSHIPS_MANAGE,
        PERMISSIONS.MEMBERS_APPROVE,
      ],
    });
    await mkKey('ro', { scopes: [PERMISSIONS.MEMBERS_READ] });
    await mkKey('role', { roleId: role.id });
    await mkKey('tier', {
      scopes: [PERMISSIONS.MEMBERS_READ, PERMISSIONS.MEMBERS_WRITE],
      membershipTierIds: [tierA],
    });
    const pinned = await mkKey('pinned', {
      scopes: [PERMISSIONS.MEMBERS_READ],
      apiVersion: '2026-11-02',
    });
    expect(pinned.apiVersion).toBe('2026-11-02');

    for (const [name, tierId] of [
      ['a', tierA],
      ['b', tierB],
    ] as const) {
      const p = await createMemberAsBoard(tenantCtx, {
        email: `p${name}-${stamp}@v1http.test`,
        firstName: name,
        lastName: 'Lid',
        status: 'ACTIVE',
        sendInvite: false,
        tierId,
      });
      people[name] = p.id;
    }

    const app = express();
    app.use(express.json());
    app.get('/api/v1/openapi.json', openApiHandler);
    app.use((req, _res, next) => {
      req.tenant = created;
      req.requestId = 'r';
      next();
    });
    app.use('/api/v1', publicApiRoutes());
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    await purgeTenant(tenantCtx.tenant.id);
  });

  it('serves the OpenAPI document without credentials', async () => {
    const res = await fetch(`${base}/api/v1/openapi.json`);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toContain('/persons/{id}');
  });

  it('requires a valid key', async () => {
    expect((await call(null, '/persons')).status).toBe(401);
    const res = await fetch(`${base}/api/v1/persons`, {
      headers: { authorization: 'Bearer ma_nope' },
    });
    expect(res.status).toBe(401);
  });

  it('resolves and echoes the API version (header > key pin > oldest)', async () => {
    const plain = await call('ro', '/persons?limit=1');
    expect(plain.headers.get('api-version')).toBe('2026-11-02');
    const pinned = await call('pinned', '/persons?limit=1');
    expect(pinned.headers.get('api-version')).toBe('2026-11-02');
    const explicit = await call('ro', '/persons?limit=1', {
      headers: { 'Api-Version': '2026-11-02' },
    });
    expect(explicit.headers.get('api-version')).toBe('2026-11-02');
    const bad = await call('ro', '/persons', { headers: { 'Api-Version': '1999-01-01' } });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe(
      'api_version_unsupported',
    );
  });

  it('role keys act with the role permissions, minus configuration permissions', async () => {
    expect((await call('role', '/persons?limit=1')).status).toBe(200);
    expect((await call('role', '/invoices?limit=1')).status).toBe(200);
    const write = await call('role', '/persons', {
      method: 'POST',
      body: JSON.stringify({ email: 'z@z.test', firstName: 'Z', lastName: 'Z' }),
    });
    expect(write.status).toBe(403);
    // scope-only key without payments:read cannot read invoices
    expect((await call('ro', '/invoices')).status).toBe(403);
  });

  it('tier-limited keys only see persons of their tiers (404, not 403, for others)', async () => {
    const list = (await (await call('tier', '/persons?limit=100&fields=email')).json()) as {
      items: Array<{ email: string }>;
    };
    const emails = list.items.map((p) => p.email);
    expect(emails).toContain(`pa-${stamp}@v1http.test`);
    expect(emails).not.toContain(`pb-${stamp}@v1http.test`);
    expect((await call('tier', `/persons/${people.b}`)).status).toBe(404);
    expect((await call('tier', `/persons/${people.a}`)).status).toBe(200);
    expect((await call('rw', `/persons/${people.b}`)).status).toBe(200);
    const legacy = (await (await call('tier', '/members?limit=100')).json()) as {
      items: Array<{ email: string }>;
    };
    expect(legacy.items.map((m) => m.email)).not.toContain(`pb-${stamp}@v1http.test`);
  });

  it('supports fields and expand, and rejects unknown names with 400', async () => {
    const res = await call(
      'rw',
      `/persons/${people.a}?fields=email,memberships&expand=memberships`,
    );
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['email', 'id', 'memberships']);
    expect((await call('rw', `/persons/${people.a}?expand=nope`)).status).toBe(400);
    expect((await call('rw', `/persons/${people.a}?fields=passwordHash`)).status).toBe(400);
  });

  it('applies filter= and as_of= on the persons list', async () => {
    const filter = encodeURIComponent(
      JSON.stringify({ field: 'email', op: 'startsWith', value: `pb-${stamp}` }),
    );
    const one = (await (await call('rw', `/persons?filter=${filter}&fields=email`)).json()) as {
      items: Array<{ email: string }>;
    };
    expect(one.items.map((p) => p.email)).toEqual([`pb-${stamp}@v1http.test`]);
    const bad = await call('rw', `/persons?filter=${encodeURIComponent('{"field":"nope"}')}`);
    expect(bad.status).toBe(400);
    const past = (await (await call('rw', '/persons?as_of=2001-01-01')).json()) as {
      items: unknown[];
    };
    expect(past.items).toHaveLength(0);
  });

  it('idempotency: mandatory where money is created, replayed on repeat, optional elsewhere', async () => {
    const body = { tierId: tierB, openCharge: false };
    const missing = await call('rw', `/persons/${people.a}/memberships`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      'idempotency_key_required',
    );

    const first = await call('rw', `/persons/${people.a}/memberships`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': `mship-${stamp}-1` },
    });
    expect(first.status).toBe(201);
    const created = (await first.json()) as { id: string };
    const replay = await call('rw', `/persons/${people.a}/memberships`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': `mship-${stamp}-1` },
    });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotent-replayed')).toBe('true');
    expect(((await replay.json()) as { id: string }).id).toBe(created.id);
    const reuse = await call('rw', `/persons/${people.a}/memberships`, {
      method: 'POST',
      body: JSON.stringify({ tierId: tierA, openCharge: false }),
      headers: { 'Idempotency-Key': `mship-${stamp}-1` },
    });
    expect(reuse.status).toBe(422);

    // creating a person: optional without a tier, mandatory with one
    const plain = await call('rw', '/persons', {
      method: 'POST',
      body: JSON.stringify({ email: `n1-${stamp}@v1http.test`, firstName: 'N', lastName: 'One' }),
    });
    expect(plain.status).toBe(201);
    const withTier = await call('rw', '/persons', {
      method: 'POST',
      body: JSON.stringify({
        email: `n2-${stamp}@v1http.test`,
        firstName: 'N',
        lastName: 'Two',
        tierId: tierA,
      }),
    });
    expect(withTier.status).toBe(400);
    const dup = await call('rw', '/persons', {
      method: 'POST',
      body: JSON.stringify({ email: `n3-${stamp}@v1http.test`, firstName: 'N', lastName: 'Three' }),
      headers: { 'Idempotency-Key': `person-${stamp}-3` },
    });
    const dup2 = await call('rw', '/persons', {
      method: 'POST',
      body: JSON.stringify({ email: `n3-${stamp}@v1http.test`, firstName: 'N', lastName: 'Three' }),
      headers: { 'Idempotency-Key': `person-${stamp}-3` },
    });
    expect(dup.status).toBe(201);
    expect(dup2.status).toBe(201);
    expect(dup2.headers.get('idempotent-replayed')).toBe('true');
    expect(((await dup.json()) as { id: string }).id).toBe(
      ((await dup2.json()) as { id: string }).id,
    );
  });

  it('keeps pagination cursors consistent', async () => {
    const page1 = (await (await call('rw', '/persons?limit=2&fields=email')).json()) as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(page1.items).toHaveLength(2);
    expect(page1.nextCursor).toBeTruthy();
    const page2 = (await (
      await call('rw', `/persons?limit=2&fields=email&cursor=${page1.nextCursor}`)
    ).json()) as { items: Array<{ id: string }> };
    expect(page2.items.map((i) => i.id)).not.toContain(page1.items[0]!.id);
  });
});
