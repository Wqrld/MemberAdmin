import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { getBaseClient } from '@memberadmin/database';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handler } from '../src/http/types';
import { errorHandler } from '../src/middleware/error-handler';
import { idempotent } from '../src/middleware/idempotency';

async function databaseReachable(): Promise<boolean> {
  try {
    await getBaseClient().$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
const available = await databaseReachable();

describe.skipIf(!available)('Idempotency-Key middleware', () => {
  const tenantId = randomUUID();
  let server: Server;
  let base: string;
  let executions = 0;
  let actor: 'MEMBER' | 'API_KEY' = 'MEMBER';
  let actorId = 'member-1';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.ctx = {
        tenant: {
          id: tenantId,
          slug: 't',
          name: 't',
          timezone: 'UTC',
          locale: 'en',
          currency: 'EUR',
          requiresApproval: false,
        },
        actor:
          actor === 'MEMBER'
            ? {
                type: 'MEMBER',
                memberId: actorId,
                label: 'x',
                roles: [],
                permissions: [],
                sessionId: 's',
              }
            : { type: 'API_KEY', apiKeyId: actorId, label: 'key', permissions: [] },
        requestId: 'r',
      };
      next();
    });
    app.post(
      '/pay',
      idempotent({ requireForApiKey: true }),
      handler(async (req, res) => {
        executions += 1;
        if (req.body.fail) {
          res.status(500).json({ error: 'boom' });
          return;
        }
        if (req.body.reject) {
          res.status(409).json({ error: 'nope' });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, req.body.slow ? 300 : 0));
        res.status(201).json({ n: executions, echo: req.body.v ?? null });
      }),
    );
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    await getBaseClient()
      .$executeRaw`DELETE FROM idempotency_keys WHERE tenant_id = ${tenantId}::uuid`;
  });

  const post = (body: unknown, key?: string) =>
    fetch(`${base}/pay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: JSON.stringify(body),
    });

  it('runs requests without a key every time (session calls)', async () => {
    const before = executions;
    await post({ v: 1 });
    await post({ v: 1 });
    expect(executions - before).toBe(2);
  });

  it('replays the stored response for the same key and body', async () => {
    const key = `key-${randomUUID()}`;
    const first = await post({ v: 'a', extra: { y: 1, x: 2 } }, key);
    const before = executions;
    const second = await post({ extra: { x: 2, y: 1 }, v: 'a' }, key); // key order is irrelevant
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get('idempotent-replayed')).toBe('true');
    expect(await second.json()).toEqual(await first.json());
    expect(executions).toBe(before);
  });

  it('rejects the same key with a different body', async () => {
    const key = `key-${randomUUID()}`;
    await post({ v: 1 }, key);
    const res = await post({ v: 2 }, key);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'idempotency_key_reuse',
    );
  });

  it('answers 409 while the first request is still running, and executes once', async () => {
    const key = `key-${randomUUID()}`;
    const before = executions;
    const [a, b] = await Promise.all([post({ slow: true }, key), post({ slow: true }, key)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(executions - before).toBe(1);
    const retry = await post({ slow: true }, key);
    expect(retry.status).toBe(201);
    expect(retry.headers.get('idempotent-replayed')).toBe('true');
  });

  it('does not remember failures: the client can retry', async () => {
    const key = `key-${randomUUID()}`;
    expect((await post({ fail: true }, key)).status).toBe(500);
    const before = executions;
    expect((await post({ fail: true }, key)).status).toBe(500);
    expect(executions - before).toBe(1); // ran again rather than replaying
    const key2 = `key-${randomUUID()}`;
    expect((await post({ reject: true }, key2)).status).toBe(409);
    expect((await post({ reject: true }, key2)).headers.get('idempotent-replayed')).toBeNull();
  });

  it('scopes keys to the caller', async () => {
    const key = `key-${randomUUID()}`;
    actorId = 'member-A';
    await post({ v: 'A' }, key);
    actorId = 'member-B';
    const res = await post({ v: 'B' }, key);
    expect(res.status).toBe(201);
    expect(res.headers.get('idempotent-replayed')).toBeNull();
    expect(((await res.json()) as { echo: string }).echo).toBe('B');
    actorId = 'member-1';
  });

  it('is mandatory for API keys and validates the key format', async () => {
    actor = 'API_KEY';
    actorId = 'key-1';
    const missing = await post({ v: 1 });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe(
      'idempotency_key_required',
    );
    expect((await post({ v: 1 }, 'x')).status).toBe(400);
    expect((await post({ v: 1 }, `key-${randomUUID()}`)).status).toBe(201);
    actor = 'MEMBER';
    actorId = 'member-1';
  });
});
