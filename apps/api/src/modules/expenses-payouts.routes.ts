import {
  PERMISSIONS,
  createPayoutSchema,
  idParamSchema,
  payoutListQuerySchema,
} from '@memberadmin/contracts';
import {
  cancelPayout,
  createPayout,
  downloadPayout,
  getPayout,
  listPayouts,
  markPayoutProcessed,
  previewPayout,
  submitPayout,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const idem = idempotent({ requireForApiKey: true });

/**
 * Expense-claim payout batches (pain.001); mounted at `/api/expenses/payouts`. The whole
 * `/expenses` prefix is guarded by the `expenses` module (MODULE_ROUTES).
 */
export function expensePayoutRoutes(): Router {
  const router = Router();
  router.use(requireAuth(), requirePermission(PERMISSIONS.EXPENSES_MANAGE));

  router.post(
    '/preview',
    validateBody(createPayoutSchema),
    handler(async (req, res) => {
      res.json(await previewPayout(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/',
    validateQuery(payoutListQuerySchema),
    handler(async (req, res) => {
      res.json(await listPayouts(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/',
    idem,
    validateBody(createPayoutSchema),
    handler(async (req, res) => {
      res.status(201).json(await createPayout(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getPayout(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.get(
    '/:id/xml',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const file = await downloadPayout(requireContext(req).ctx, req.params.id!);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(file.xml);
    }),
  );
  router.post(
    '/:id/submit',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await submitPayout(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/:id/processed',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await markPayoutProcessed(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/:id/cancel',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await cancelPayout(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );
  return router;
}
