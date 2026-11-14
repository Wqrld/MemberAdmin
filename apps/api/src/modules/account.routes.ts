import { notificationPreferencesSchema } from '@memberadmin/contracts';
import { getPreferences, updatePreferences } from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { validateBody } from '../middleware/validate';

export function notificationRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await getPreferences(ctx, session.memberId));
    }),
  );

  router.put(
    '/',
    requireAuth(),
    validateBody(notificationPreferencesSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await updatePreferences(ctx, session.memberId, req.body));
    }),
  );

  return router;
}
