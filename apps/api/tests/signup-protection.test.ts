import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { issueSignupChallenge, type ServiceContext } from '@memberadmin/core';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';
import { memberRoutes } from '../src/modules/members.routes';
import { signupFormRoutes } from '../src/modules/signup-forms.routes';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from '../../../packages/core/tests/helpers/tenant';

const available = await databaseReachable();

describe.skipIf(!available)('POST /members/signup protection (HTTP)', () => {
  let t: TestTenant;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('spamhttp');
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.tenant = t.tenant;
      req.ctx = {
        tenant: t.tenant,
        actor: { type: 'ANONYMOUS', label: 'anonymous' },
        requestId: 'r',
      } as ServiceContext;
      next();
    });
    app.use('/members', memberRoutes());
    app.use('/signup-forms', signupFormRoutes());
    app.use(errorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server?.close();
    await t?.cleanup();
  });

  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('issues a challenge the browser can solve', async () => {
    const res = await post('/signup-forms/protection', {});
    expect(res.status).toBe(200);
    const c = (await res.json()) as {
      token: string;
      salt: string;
      challenge: string;
      maxNumber: number;
      minFillMs: number;
    };
    expect(c.maxNumber).toBeGreaterThan(1000);
    expect(c.minFillMs).toBeGreaterThanOrEqual(3000);
    expect(issueSignupChallenge(t.boardCtx, '-').token).not.toBe(c.token);
  });

  it('rate limits submissions per IP and form, honeypot hits included', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await post('/members/signup', {
        firstName: 'Bot',
        lastName: 'Net',
        email: `bot${i}@example.test`,
        acceptTerms: true,
        protection: { token: 'x'.repeat(20), number: 1, website: 'http://spam.example' },
      });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 6)).toEqual(Array(6).fill(201));
    expect(statuses.slice(6)).toEqual([429, 429]);
  });
});
