import { isHostnameServed, loadEnv, safeEqual } from '@memberadmin/core';
import { Router } from 'express';
import { handler } from '../http/types';
import { rateLimit } from '../middleware/rate-limit';

/**
 * Endpoints for our own infrastructure, never for browsers. They are mounted
 * outside `/api`, so the SPA's nginx does not proxy them; the reverse proxy
 * reaches the API over the internal network.
 */
export function internalRoutes(): Router {
  const router = Router();

  /**
   * On-demand TLS "ask" hook (Caddy `on_demand_tls { ask ... }`). Caddy calls
   * it before requesting a certificate for a hostname it has never seen:
   * 200 = go ahead, anything else = refuse.
   *
   * Guarded three ways, because without it anyone could make the proxy request
   * certificates for arbitrary names: a shared secret (Caddy cannot send
   * headers on `ask`, so it travels in the query string, never logged by us),
   * a rate limit, and the answer itself, which is true only for VERIFIED
   * domains of live associations. Disabled (404) when `CADDY_ASK_SECRET` is unset.
   */
  router.get(
    '/domain-allowed',
    rateLimit({
      name: 'domain-allowed',
      limit: 120,
      windowSeconds: 60,
      key: (req) => req.ip ?? 'unknown',
    }),
    handler(async (req, res) => {
      const secret = loadEnv().CADDY_ASK_SECRET;
      if (!secret) {
        res.status(404).end();
        return;
      }
      const given = typeof req.query.key === 'string' ? req.query.key : '';
      if (!given || !safeEqual(given, secret)) {
        res.status(403).end();
        return;
      }
      const domain = typeof req.query.domain === 'string' ? req.query.domain : '';
      res.status((await isHostnameServed(domain)) ? 200 : 404).end();
    }),
  );

  return router;
}
