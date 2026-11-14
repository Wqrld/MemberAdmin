import {
  PERMISSIONS,
  idParamSchema,
  journalExportQuerySchema,
  tabRunParamsSchema,
} from '@memberadmin/contracts';
import {
  createTabRun,
  exportJournalCsv,
  getActivityTab,
  getMemberTab,
  getTabOverview,
  previewTabRun,
  writeOffTab,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { validateBody, validateParams, validateQuery, query } from '../middleware/validate';

const idem = idempotent({ requireForApiKey: true });
const writeOffSchema = z.object({ reason: z.string().trim().max(300).optional() });

/** The activity tab; mounted at `/api/billing/tab`. */
export function tabRoutes(): Router {
  const router = Router();

  router.get(
    '/me',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await getMemberTab(ctx, session.memberId));
    }),
  );
  router.get(
    '/overview',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    handler(async (req, res) => {
      res.json(await getTabOverview(requireContext(req).ctx));
    }),
  );
  router.get(
    '/members/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getMemberTab(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.get(
    '/activities/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getActivityTab(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/preview',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateBody(tabRunParamsSchema),
    handler(async (req, res) => {
      res.json(await previewTabRun(requireContext(req).ctx, req.body));
    }),
  );
  router.post(
    '/runs',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(tabRunParamsSchema),
    handler(async (req, res) => {
      res.status(202).json(await createTabRun(requireContext(req).ctx, req.body));
    }),
  );
  router.post(
    '/members/:id/write-off',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    validateBody(writeOffSchema),
    handler(async (req, res) => {
      res.json(await writeOffTab(requireContext(req).ctx, req.params.id!, req.body.reason));
    }),
  );

  return router;
}

/** Bookkeeping journal as CSV; mounted at `/api/billing/journal`. */
export function journalRoutes(): Router {
  const router = Router();
  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(journalExportQuerySchema),
    handler(async (req, res) => {
      const file = await exportJournalCsv(requireContext(req).ctx, query(req));
      res
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="${file.filename}"`)
        .set('Cache-Control', 'private, no-store')
        .send(file.body);
    }),
  );
  return router;
}
