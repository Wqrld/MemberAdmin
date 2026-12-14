import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error-handler';
import { sameOriginGuard } from '../src/middleware/same-origin';

describe('same-origin guard (CSRF)', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(sameOriginGuard());
    app.all('/x', (_req, res) => res.json({ ok: true }));
    app.all('/email/unsubscribe/:token', (_req, res) => res.json({ ok: true }));
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const post = (origin?: string) =>
    fetch(`${base}/x`, { method: 'POST', headers: origin ? { origin, host: '127.0.0.1' } : {} });

  it('allows requests without Origin (curl, mail-client one-click)', async () => {
    expect((await post()).status).toBe(200);
  });
  it('allows the same host (any port/scheme)', async () => {
    expect((await post('http://127.0.0.1:5173')).status).toBe(200);
  });
  it('refuses a state change from another association subdomain or site', async () => {
    const res = await post('https://other.example.com');
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('cross_origin');
  });
  it('lets the token-authenticated unsubscribe form post (browsers send Origin: null there)', async () => {
    const res = await fetch(`${base}/email/unsubscribe/abc`, {
      method: 'POST',
      headers: { origin: 'null', host: '127.0.0.1' },
    });
    expect(res.status).toBe(200);
    expect((await post('null')).status).toBe(403);
  });
  it('never blocks safe methods', async () => {
    const res = await fetch(`${base}/x`, { headers: { origin: 'https://other.example.com' } });
    expect(res.status).toBe(200);
  });
});
