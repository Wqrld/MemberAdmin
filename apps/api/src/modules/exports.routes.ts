import { createExportSchema, exportListQuerySchema, idParamSchema } from '@memberadmin/contracts';
import { createExport, getExport, listExports } from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

export function exportRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    validateQuery(exportListQuerySchema),
    handler(async (req, res) => {
      res.json(await listExports(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    validateBody(createExportSchema),
    handler(async (req, res) => {
      res.status(201).json(await createExport(requireContext(req).ctx, req.body));
    }),
  );

  router.get(
    '/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getExport(requireContext(req).ctx, req.params.id!));
    }),
  );

  return router;
}
