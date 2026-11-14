import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const policies: Record<string, string> = {
  club: "'self' https://a.example",
};
vi.mock('@memberadmin/core', async (orig) => ({
  ...(await orig<object>()),
  getSignupFormFramePolicy: async (_ctx: unknown, slug: string) => policies[slug] ?? "'none'",
}));
vi.mock('../src/middleware/rate-limit', () => ({
  rateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { errorHandler } from '../src/middleware/error-handler';
import { signupFormRoutes } from '../src/modules/signup-forms.routes';

describe('GET /signup-forms/:slug/frame-policy', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use((req, _res, next) => {
      req.ctx = { tenant: { id: 't' } } as never;
      next();
    });
    app.use('/signup-forms', signupFormRoutes());
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it('returns 204 with the form policy in a header', async () => {
    const res = await fetch(`${base}/signup-forms/club/frame-policy`);
    expect(res.status).toBe(204);
    expect(res.headers.get('x-frame-ancestors')).toBe("'self' https://a.example");
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it("returns 204 with 'none' for unknown forms", async () => {
    const res = await fetch(`${base}/signup-forms/nope/frame-policy`);
    expect(res.status).toBe(204);
    expect(res.headers.get('x-frame-ancestors')).toBe("'none'");
  });
});
