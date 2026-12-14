import {
  getAppIcon,
  getManifest,
  isIconVariant,
  renderShell,
  loadEnv,
  type ShellRoute,
} from '@memberadmin/core';
import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { handler, tenantOf } from '../http/types';
import { rateLimit } from '../middleware/rate-limit';
import { getSpaIndex } from './spa-index';

/**
 * Browser-facing, session-free endpoints: the web app manifest, app icons and
 * the SPA shell with per-page link-preview tags. Mounted before the session
 * middleware on purpose, so nothing here can depend on who is asking.
 */
export function pwaRoutes(): Router {
  const router = Router();

  router.get(
    '/manifest.webmanifest',
    handler(async (req, res) => {
      const manifest = await getManifest(tenantOf(req));
      sendCacheable(
        req,
        res,
        'application/manifest+json; charset=utf-8',
        JSON.stringify(manifest),
        300,
      );
    }),
  );

  router.get(
    '/icon/:file.png',
    handler(async (req, res) => {
      const variant = req.params.file ?? '';
      if (!isIconVariant(variant)) {
        res.status(404).json({ error: { code: 'not_found', message: 'Unknown icon' } });
        return;
      }
      const { png, etag } = await getAppIcon(tenantOf(req), variant);
      res.setHeader('ETag', etag);
      // `?v=` in the manifest changes with the branding, so the bytes may be cached hard;
      // a bare URL (apple-touch-icon) revalidates after an hour.
      res.setHeader(
        'Cache-Control',
        req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      );
      if (req.header('if-none-match') === etag) {
        res.status(304).end();
        return;
      }
      res.type('png').send(png);
    }),
  );

  // Crawlers and every first page view of a shared link land here (see nginx).
  router.get(
    '/shell/*',
    rateLimit({ name: 'pwa-shell', limit: 240, windowSeconds: 60 }),
    handler(async (req, res) => {
      const route = parseShellRoute(req.params[0] ?? '');
      const index = route ? await getSpaIndex(loadEnv().SPA_INDEX_URL) : null;
      if (!route || !index) {
        // nginx turns any non-2xx into the plain SPA, so a missing index.html never breaks the site.
        res
          .status(route ? 503 : 404)
          .type('text/plain')
          .send('shell unavailable');
        return;
      }
      sendCacheable(
        req,
        res,
        'text/html; charset=utf-8',
        await renderShell(tenantOf(req), route, index),
        0,
      );
    }),
  );

  return router;
}

/** `home`, `activities` or `activities/<id>`; everything else is not a shell route. */
export function parseShellRoute(path: string): ShellRoute | null {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 1 && parts[0] === 'home') return { kind: 'home' };
  if (parts.length === 1 && parts[0] === 'activities') return { kind: 'activities' };
  if (parts.length === 2 && parts[0] === 'activities') return { kind: 'activity', id: parts[1]! };
  return null;
}

/** Revalidating cache with a body hash as ETag, so unchanged pages cost a 304. */
function sendCacheable(
  req: Request,
  res: Response,
  contentType: string,
  body: string,
  maxAge: number,
): void {
  const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', maxAge > 0 ? `public, max-age=${maxAge}` : 'public, no-cache');
  if (req.header('if-none-match') === etag) {
    res.status(304).end();
    return;
  }
  res.type(contentType).send(body);
}
