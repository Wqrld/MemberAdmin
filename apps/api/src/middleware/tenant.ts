import { resolveTenantByHost } from '@memberadmin/core';
import type { RequestHandler } from 'express';
import { handler } from '../http/types';

/**
 * Resolves the association from the request hostname and pins it to the
 * request. Every downstream query is scoped to it — there is no endpoint that
 * takes a tenant id from the client, because that would make tenant isolation a
 * matter of remembering to check.
 */
export function resolveTenant(): RequestHandler {
  return handler(async (req, _res, next) => {
    // `trust proxy` is enabled, so `req.hostname` already reflects the
    // X-Forwarded-Host set by the ingress.
    req.tenant = await resolveTenantByHost(req.hostname);
    next();
  });
}
