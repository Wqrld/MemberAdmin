import {
  PERMISSIONS,
  createSavedFilterSchema,
  idParamSchema,
  previewFilterSchema,
  updateSavedFilterSchema,
} from '@memberadmin/contracts';
import {
  createSavedFilter,
  deleteSavedFilter,
  getSavedFilter,
  listSavedFilters,
  previewFilter,
  updateSavedFilter,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { validateBody, validateParams } from '../middleware/validate';

/** Saved member filters (`docs/filter-language.md`). Personal ones need `members:read`, shared ones `members:write` to create. */
export function savedFilterRoutes(): Router {
  const router = Router();
  router.use(requireAuth(), requirePermission(PERMISSIONS.MEMBERS_READ));

  router.get(
    '/',
    handler(async (req, res) => {
      res.json({ items: await listSavedFilters(requireContext(req).ctx) });
    }),
  );

  router.post(
    '/preview',
    validateBody(previewFilterSchema),
    handler(async (req, res) => {
      res.json(await previewFilter(requireContext(req).ctx, req.body));
    }),
  );

  router.post(
    '/',
    validateBody(createSavedFilterSchema),
    handler(async (req, res) => {
      res.status(201).json(await createSavedFilter(requireContext(req).ctx, req.body));
    }),
  );

  router.get(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getSavedFilter(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.patch(
    '/:id',
    validateParams(idParamSchema),
    validateBody(updateSavedFilterSchema),
    handler(async (req, res) => {
      res.json(await updateSavedFilter(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteSavedFilter(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}
