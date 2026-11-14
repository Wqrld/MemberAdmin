import { ForbiddenError } from '@memberadmin/core';
import type { RequestHandler } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for the cookie-authenticated API.
 *
 * Every association lives on a subdomain of the same registrable domain, and
 * `SameSite=Lax` is a *site* rule, so a page on one association's subdomain
 * can still make credentialed cross-origin POSTs to another's. Browsers always
 * send `Origin` on such requests, so a state-changing request whose Origin
 * hostname differs from the hostname it was addressed to is refused. Requests
 * without `Origin` (curl, server-to-server, mail-client one-click unsubscribe)
 * are not browser cross-site requests and pass.
 */
export function sameOriginGuard(): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    // Authenticated by the signed token in the URL, never by the session cookie, so there is
    // nothing to forge. Its confirmation form must work: pages sent with `Referrer-Policy:
    // no-referrer` make browsers post `Origin: null`, which would otherwise be refused.
    if (/^\/email\/unsubscribe\/[^/]+$/.test(req.path)) return next();
    const origin = req.header('origin');
    if (!origin) return next();
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).hostname;
    } catch {
      originHost = null;
    }
    if (originHost !== req.hostname) {
      return next(new ForbiddenError('Cross-origin request refused', 'cross_origin'));
    }
    next();
  };
}
