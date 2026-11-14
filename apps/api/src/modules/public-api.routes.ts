import { Router, type RequestHandler } from 'express';
import { buildOpenApiDocument } from '../openapi/build';
import { handler } from '../http/types';
import { apiVersion } from '../middleware/api-version';
import { requireApiKey, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { apiKeyRateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams, validateQuery } from '../middleware/validate';
import { PUBLIC_OPERATIONS, type PublicOperation } from './public-api.operations';

/** The machine-readable description is public: it contains no tenant data (mounted before tenant resolution). */
let cached: unknown;
export const openApiHandler: RequestHandler = (_req, res) => {
  cached ??= buildOpenApiDocument();
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(cached);
};

/**
 * Versioned public API for third-party integrations.
 *
 * Deliberately a thin, separate surface over the same services rather than the
 * internal routes with a different auth guard: the internal API is free to
 * change with the SPA, while `/api/v1` is a contract. Authentication is an API
 * key scoped to one association, and the same permission vocabulary gates it.
 * Routes are generated from `PUBLIC_OPERATIONS`, which also feeds the OpenAPI
 * document, so documentation cannot drift from behaviour.
 */
export function publicApiRoutes(): Router {
  const router = Router();

  router.use(requireApiKey(), apiVersion(), apiKeyRateLimit());

  for (const op of PUBLIC_OPERATIONS) {
    router[op.method](
      op.path,
      requirePermission(op.permission),
      ...(op.params ? [validateParams(op.params)] : []),
      ...(op.query ? [validateQuery(op.query)] : []),
      ...(op.body ? [validateBody(op.body)] : []),
      ...idempotencyFor(op),
      handler(async (req, res) => {
        const result = await op.run(req);
        res.status(op.status).json(result);
      }),
    );
  }

  return router;
}

function idempotencyFor(op: PublicOperation): RequestHandler[] {
  switch (op.idempotency) {
    case 'none':
      return [];
    case 'optional':
      return [idempotent()];
    case 'required':
      return [idempotent({ requireForApiKey: true })];
    case 'required-if-tier': {
      const optional = idempotent();
      const required = idempotent({ requireForApiKey: true });
      return [
        (req, res, next) =>
          ((req.body as { tierId?: unknown })?.tierId ? required : optional)(req, res, next),
      ];
    }
  }
}
