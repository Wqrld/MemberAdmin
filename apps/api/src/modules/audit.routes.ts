import { PERMISSIONS, auditListQuerySchema } from '@memberadmin/contracts';
import { listAudit } from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateQuery } from '../middleware/validate';

export function auditRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.AUDIT_READ),
    validateQuery(auditListQuerySchema),
    handler(async (req, res) => {
      res.json(await listAudit(requireContext(req).ctx, query(req)));
    }),
  );

  return router;
}
