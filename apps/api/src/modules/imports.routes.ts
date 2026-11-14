import {
  PERMISSIONS,
  idParamSchema,
  importListQuerySchema,
  importUploadQuerySchema,
  saveImportMappingSchema,
} from '@memberadmin/contracts';
import {
  commitImport,
  createImport,
  dryRunImport,
  getImport,
  getImportCatalog,
  listImports,
  saveImportMapping,
} from '@memberadmin/core';
import { Router, raw } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

/**
 * Member import: upload -> map columns -> dry run -> commit (async job).
 * Gated by `members:write`; tier and group columns additionally need
 * `memberships:manage` / `groups:write`.
 */
export function importRoutes(): Router {
  const router = Router();
  router.use(requireAuth(), requirePermission(PERMISSIONS.MEMBERS_WRITE));

  router.get(
    '/catalog',
    handler(async (req, res) => {
      res.json(await getImportCatalog(requireContext(req).ctx));
    }),
  );

  router.get(
    '/',
    validateQuery(importListQuerySchema),
    handler(async (req, res) => {
      res.json(await listImports(requireContext(req).ctx, query(req)));
    }),
  );

  // Raw bytes (CSV or XLSX); metadata on the query string, like `/files`.
  router.post(
    '/',
    raw({ type: () => true, limit: '10mb' }),
    validateQuery(importUploadQuerySchema),
    handler(async (req, res) => {
      const { filename, preset, sheet } = query<z.infer<typeof importUploadQuerySchema>>(req);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res
        .status(201)
        .json(await createImport(requireContext(req).ctx, { filename, preset, sheet, body }));
    }),
  );

  router.get(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getImport(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.put(
    '/:id/mapping',
    validateParams(idParamSchema),
    validateBody(saveImportMappingSchema),
    handler(async (req, res) => {
      res.json(await saveImportMapping(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/:id/dry-run',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await dryRunImport(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/:id/commit',
    validateParams(idParamSchema),
    validateBody(z.object({ skipInvalidRows: z.boolean().default(false) })),
    handler(async (req, res) => {
      res
        .status(202)
        .json(await commitImport(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  return router;
}
