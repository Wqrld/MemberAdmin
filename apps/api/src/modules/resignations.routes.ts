import {
  PERMISSIONS,
  idParamSchema,
  resignationDecisionSchema,
  resignationListQuerySchema,
} from '@memberadmin/contracts';
import { decideResignation, listResignations } from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

/** Board side of resignation requests. Members submit via `/api/members/me/resignation`. */
export function resignationRoutes(): Router {
  const router = Router();
  router.use(requireAuth(), requirePermission(PERMISSIONS.MEMBERS_APPROVE));

  router.get(
    '/',
    validateQuery(resignationListQuerySchema),
    handler(async (req, res) => {
      res.json(await listResignations(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/:id/decision',
    validateParams(idParamSchema),
    validateBody(resignationDecisionSchema),
    handler(async (req, res) => {
      res.json(await decideResignation(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  return router;
}
