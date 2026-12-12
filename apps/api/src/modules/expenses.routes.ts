import {
  PERMISSIONS,
  approveExpenseClaimSchema,
  createExpenseCategorySchema,
  createExpenseClaimSchema,
  expenseCategoryListQuerySchema,
  expenseClaimListQuerySchema,
  expenseClaimReasonSchema,
  idParamSchema,
  markExpenseClaimPaidSchema,
  ownExpenseClaimListQuerySchema,
  updateExpenseCategorySchema,
  updateExpenseClaimSchema,
} from '@memberadmin/contracts';
import {
  approveExpenseClaim,
  createExpenseCategory,
  createExpenseClaim,
  getExpenseClaim,
  listExpenseCategories,
  listExpenseClaims,
  listOwnExpenseClaims,
  markExpenseClaimPaid,
  rejectExpenseClaim,
  resubmitExpenseClaim,
  returnExpenseClaim,
  updateExpenseCategory,
  updateExpenseClaim,
  withdrawExpenseClaim,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const idem = idempotent({ requireForApiKey: true });

/**
 * `/api/expenses`: expense claims (declaraties), module `expenses`. Members work
 * on their own claims under `/claims/me` and `/claims/:id`; expense managers
 * list and decide. Payout batches live in `expenses-payouts.routes.ts`.
 * Ownership and the four-eyes rule are enforced in the service.
 */
export function expenseRoutes(): Router {
  const router = Router();
  router.use(requireAuth());

  // --- member -----------------------------------------------------------------------

  router.get(
    '/claims/me',
    validateQuery(ownExpenseClaimListQuerySchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await listOwnExpenseClaims(ctx, session.memberId, query(req)));
    }),
  );

  router.post(
    '/claims/me',
    requirePermission(PERMISSIONS.EXPENSES_SUBMIT),
    idem,
    validateBody(createExpenseClaimSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.status(201).json(await createExpenseClaim(ctx, session.memberId, req.body));
    }),
  );

  // --- manager ----------------------------------------------------------------------

  router.get(
    '/claims',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateQuery(expenseClaimListQuerySchema),
    handler(async (req, res) => {
      res.json(await listExpenseClaims(requireContext(req).ctx, query(req)));
    }),
  );

  // --- one claim (member or manager) ---------------------------------------------------

  router.get(
    '/claims/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getExpenseClaim(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.patch(
    '/claims/:id',
    requirePermission(PERMISSIONS.EXPENSES_SUBMIT),
    validateParams(idParamSchema),
    validateBody(updateExpenseClaimSchema),
    handler(async (req, res) => {
      res.json(await updateExpenseClaim(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/claims/:id/withdraw',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await withdrawExpenseClaim(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/claims/:id/resubmit',
    requirePermission(PERMISSIONS.EXPENSES_SUBMIT),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await resubmitExpenseClaim(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/claims/:id/approve',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateParams(idParamSchema),
    validateBody(approveExpenseClaimSchema),
    handler(async (req, res) => {
      res.json(await approveExpenseClaim(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/claims/:id/reject',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateParams(idParamSchema),
    validateBody(expenseClaimReasonSchema),
    handler(async (req, res) => {
      res.json(await rejectExpenseClaim(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/claims/:id/return',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateParams(idParamSchema),
    validateBody(expenseClaimReasonSchema),
    handler(async (req, res) => {
      res.json(await returnExpenseClaim(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/claims/:id/mark-paid',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(markExpenseClaimPaidSchema),
    handler(async (req, res) => {
      res.json(await markExpenseClaimPaid(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  // --- categories --------------------------------------------------------------------

  router.get(
    '/categories',
    validateQuery(expenseCategoryListQuerySchema),
    handler(async (req, res) => {
      res.json({ items: await listExpenseCategories(requireContext(req).ctx, query(req)) });
    }),
  );

  router.post(
    '/categories',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateBody(createExpenseCategorySchema),
    handler(async (req, res) => {
      res.status(201).json(await createExpenseCategory(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/categories/:id',
    requirePermission(PERMISSIONS.EXPENSES_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateExpenseCategorySchema),
    handler(async (req, res) => {
      res.json(await updateExpenseCategory(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  return router;
}
