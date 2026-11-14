import { createTenantSchema, slugSchema } from '@memberadmin/contracts';
import { isSlugAvailable, provisionTenant } from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler } from '../http/types';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateQuery } from '../middleware/validate';

const slugAvailabilityQuerySchema = z.object({ slug: slugSchema });

/**
 * Self-service association creation. Mounted outside the tenant-scoped `/api`
 * router (there is no tenant yet, and none of this should go through
 * `resolveTenant`). Rate limited by IP since there is no tenant to key on.
 */
export function provisioningRoutes(): Router {
  const router = Router();

  router.get(
    '/slug-availability',
    rateLimit({
      name: 'slug-availability',
      limit: 60,
      windowSeconds: 60,
      key: (req) => req.ip ?? 'unknown',
    }),
    validateQuery(slugAvailabilityQuerySchema),
    handler(async (req, res) => {
      const { slug } = query<z.infer<typeof slugAvailabilityQuerySchema>>(req);
      res.json({ available: await isSlugAvailable(slug) });
    }),
  );

  router.post(
    '/',
    rateLimit({
      name: 'provision-tenant',
      limit: 5,
      windowSeconds: 3600,
      key: (req) => req.ip ?? 'unknown',
    }),
    validateBody(createTenantSchema),
    handler(async (req, res) => {
      const result = await provisionTenant(req.body, 'self-service-signup');
      res.status(201).json(result);
    }),
  );

  return router;
}
