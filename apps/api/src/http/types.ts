import type { AuthenticatedSession, ServiceContext, TenantContext } from '@memberadmin/core';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      tenant?: TenantContext;
      session?: AuthenticatedSession;
      /** Present once tenant and actor are known; what services are called with. */
      ctx?: ServiceContext;
      /** Set by the API-key middleware on the public `/api/v1` surface. */
      apiKeyId?: string;
      apiKeyRateLimit?: number;
      /** Version the key is pinned to (null = oldest). */
      apiKeyPinnedVersion?: string | null;
      /** Version in effect for this `/api/v1` request. */
      apiVersion?: string;
    }
  }
}

/**
 * Express 4 does not forward rejected promises to the error middleware. Every
 * async handler goes through this so a failed await becomes a 500 with a
 * request id instead of a hung connection.
 */
export function handler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

/** Narrowing helper: routes behind `requireAuth` always have these. */
export function requireContext(req: Request): {
  ctx: ServiceContext;
  session: AuthenticatedSession;
} {
  if (!req.ctx || !req.session) {
    throw new Error('requireContext used on a route that is not behind requireAuth');
  }
  return { ctx: req.ctx, session: req.session };
}

export function tenantOf(req: Request): TenantContext {
  if (!req.tenant) throw new Error('tenantOf used before the tenant middleware');
  return req.tenant;
}
