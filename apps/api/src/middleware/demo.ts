import { ForbiddenError } from '@memberadmin/core';
import type { RequestHandler } from 'express';
import { rateLimit } from './rate-limit';

const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const sandboxWrites = rateLimit({
  name: 'demo-sandbox-writes',
  limit: 600,
  windowSeconds: 3600,
  key: (req) => req.tenant?.id ?? 'unknown',
});

/**
 * Public-demo guard, mounted right after tenant resolution.
 *
 *  - The TEMPLATE is never modified by visitors: every write is refused except
 *    `/demo/*` (which only creates a separate sandbox).
 *  - A SANDBOX gets a write budget, so one visitor cannot fill the database.
 */
export function demoGuard(): RequestHandler {
  return (req, res, next) => {
    const demo = req.tenant?.demo;
    if (!demo || READ_ONLY_METHODS.has(req.method)) return next();
    if (demo.kind === 'TEMPLATE') {
      if (req.path.startsWith('/demo/')) return next();
      return next(
        new ForbiddenError(
          'The demo template is read-only; start a demo first',
          'demo_template_readonly',
        ),
      );
    }
    return sandboxWrites(req, res, next);
  };
}
