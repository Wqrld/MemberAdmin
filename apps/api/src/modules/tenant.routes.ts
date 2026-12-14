import {
  addCustomDomainSchema,
  idParamSchema,
  PERMISSIONS,
  updateCustomDomainSchema,
} from '@memberadmin/contracts';
import {
  addDomain,
  getOwnCalendarLinks,
  listDomains,
  removeDomain,
  setPrimaryDomain,
  verifyDomain,
  getTenantBootstrap,
  resetOwnCalendarLink,
  renderCalendarFeed,
} from '@memberadmin/core';
import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';

export function tenantRoutes(): Router {
  const router = Router();

  /**
   * Unauthenticated bootstrap. The SPA calls this first: it needs the theme
   * before it can render, and an unknown hostname must fail here rather than
   * halfway through a login.
   */
  router.get(
    '/bootstrap',
    handler(async (req, res) => {
      // Always revalidate (branding edits show up at once) but cheaply: the
      // ETag turns an unchanged payload into a 304 with no body.
      const body = JSON.stringify(await getTenantBootstrap(tenantOf(req)));
      const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
      res.setHeader('Cache-Control', 'public, no-cache');
      res.setHeader('ETag', etag);
      if (req.header('if-none-match') === etag) {
        res.status(304).end();
        return;
      }
      res.type('json').send(body);
    }),
  );

  router.use('/domains', domainRoutes());

  return router;
}

/** Custom domains: the board points its own address at the platform. */
function domainRoutes(): Router {
  const router = Router();
  router.use(requireAuth(), requirePermission(PERMISSIONS.SETTINGS_MANAGE));

  router.get(
    '/',
    handler(async (req, res) => {
      res.json(await listDomains(requireContext(req).ctx));
    }),
  );

  router.post(
    '/',
    rateLimit({ name: 'domain-add', limit: 20, windowSeconds: 3600 }),
    validateBody(addCustomDomainSchema),
    handler(async (req, res) => {
      res.status(201).json(await addDomain(requireContext(req).ctx, req.body));
    }),
  );

  // Each check is several DNS lookups, so keep it modest per association.
  router.post(
    '/:id/verify',
    rateLimit({ name: 'domain-verify', limit: 30, windowSeconds: 600 }),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await verifyDomain(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.patch(
    '/:id',
    validateParams(idParamSchema),
    validateBody(updateCustomDomainSchema),
    handler(async (req, res) => {
      res.json(await setPrimaryDomain(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.delete(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await removeDomain(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

export function calendarRoutes(): Router {
  const router = Router();

  /**
   * ICS feed. Authenticated by the token in the path, because calendar clients
   * cannot carry a session cookie.
   */
  router.get(
    '/:token.ics',
    rateLimit({ name: 'calendar-feed', limit: 300, windowSeconds: 900 }),
    validateParams(z.object({ token: z.string().min(20).max(200) })),
    handler(async (req, res) => {
      const body = await renderCalendarFeed(tenantOf(req), req.params.token!);
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Cache-Control', 'private, max-age=900');
      res.send(body);
    }),
  );

  router.get(
    '/links',
    requireAuth(),
    handler(async (req, res) => {
      res.json(await getOwnCalendarLinks(requireContext(req).ctx));
    }),
  );

  router.post(
    '/links/:scope/reset',
    requireAuth(),
    validateParams(z.object({ scope: z.enum(['mine', 'all']) })),
    handler(async (req, res) => {
      res.json(
        await resetOwnCalendarLink(requireContext(req).ctx, req.params.scope as 'mine' | 'all'),
      );
    }),
  );

  return router;
}
