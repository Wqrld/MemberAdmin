import {
  PERMISSIONS,
  bankLineListQuerySchema,
  bankUploadQuerySchema,
  billingRunListQuerySchema,
  billingRunParamsSchema,
  collectionListQuerySchema,
  createCollectionSchema,
  createDuesRuleSchema,
  createInvoiceSchema,
  createMandateSchema,
  debtorListQuerySchema,
  duesExampleSchema,
  financeOverviewQuerySchema,
  idParamSchema,
  ignoreBankLineSchema,
  creditInvoiceSchema,
  invoiceListQuerySchema,
  mandateListQuerySchema,
  markInvoicePaidSchema,
  matchBankLineSchema,
  payQuerySchema,
  payTokenParamSchema,
  paginationSchema,
  reverseCollectionItemSchema,
  reversePaymentSchema,
  revokeMandateSchema,
  signMandateSchema,
  updateBillingSettingsSchema,
  updateDuesRuleSchema,
  voidInvoiceSchema,
} from '@memberadmin/contracts';
import {
  archiveDuesRule,
  cancelCollection,
  createBillingRun,
  createCollection,
  createDuesRule,
  createInvoice,
  createMandate,
  creditInvoice,
  downloadCollection,
  exampleDues,
  getBillingRun,
  listBillingRunItems,
  getBillingSettings,
  getCollection,
  getFinanceOverview,
  getInvoice,
  getInvoicePdf,
  getOwnMandate,
  getPayLinkInfo,
  ignoreBankLine,
  listBankLines,
  listBankStatements,
  listBillingRuns,
  listCollections,
  listDebtors,
  listDuesRules,
  listInvoices,
  listMandates,
  listUnmatchedLines,
  markCollectionProcessed,
  markInvoicePaid,
  matchBankLineManually,
  previewBillingRun,
  previewCollection,
  resendInvoice,
  reverseCollectionItem,
  reversePayment,
  revokeMandate,
  revokeOwnMandate,
  signOwnMandate,
  startPayLinkCheckout,
  submitCollection,
  updateBillingSettings,
  updateDuesRule,
  uploadBankStatement,
  voidInvoice,
} from '@memberadmin/core';
import { Router, raw } from 'express';
import { z } from 'zod';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAnyPermission, requireAuth, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const idem = idempotent({ requireForApiKey: true });
const itemParams = z.object({ id: z.string().uuid(), itemId: z.string().uuid() });

/** Dues rules, billing runs, invoices; mounted at `/api/billing` next to the charge routes. */
export function billingFinanceRoutes(): Router {
  const router = Router();

  // --- dues rules ---
  router.get(
    '/dues-rules',
    requireAuth(),
    handler(async (req, res) => {
      res.json({ items: await listDuesRules(requireContext(req).ctx) });
    }),
  );
  router.post(
    '/dues-rules/example',
    requireAuth(),
    validateBody(duesExampleSchema),
    handler(async (req, res) => {
      res.json(exampleDues(req.body));
    }),
  );
  router.post(
    '/dues-rules',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateBody(createDuesRuleSchema),
    handler(async (req, res) => {
      res.status(201).json(await createDuesRule(requireContext(req).ctx, req.body));
    }),
  );
  router.patch(
    '/dues-rules/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateDuesRuleSchema),
    handler(async (req, res) => {
      res.json(await updateDuesRule(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );
  router.delete(
    '/dues-rules/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await archiveDuesRule(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  // --- billing runs ---
  router.post(
    '/runs/preview',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateBody(billingRunParamsSchema),
    handler(async (req, res) => {
      res.json(await previewBillingRun(requireContext(req).ctx, req.body));
    }),
  );
  router.post(
    '/runs',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(billingRunParamsSchema),
    handler(async (req, res) => {
      res.status(202).json(await createBillingRun(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/runs',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(billingRunListQuerySchema),
    handler(async (req, res) => {
      res.json(await listBillingRuns(requireContext(req).ctx, query(req)));
    }),
  );
  router.get(
    '/runs/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getBillingRun(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.get(
    '/runs/:id/items',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateParams(idParamSchema),
    validateQuery(billingRunListQuerySchema),
    handler(async (req, res) => {
      res.json(await listBillingRunItems(requireContext(req).ctx, req.params.id!, query(req)));
    }),
  );

  // --- invoices ---
  router.get(
    '/invoices/me',
    requireAuth(),
    validateQuery(invoiceListQuerySchema.omit({ memberId: true, runId: true })),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(
        await listInvoices(ctx, {
          ...query<z.infer<typeof invoiceListQuerySchema>>(req),
          memberId: session.memberId,
        }),
      );
    }),
  );
  router.get(
    '/invoices',
    requireAuth(),
    validateQuery(invoiceListQuerySchema),
    handler(async (req, res) => {
      res.json(await listInvoices(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/invoices',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(createInvoiceSchema),
    handler(async (req, res) => {
      res.status(201).json(await createInvoice(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/invoices/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getInvoice(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.get(
    '/invoices/:id/pdf',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const pdf = await getInvoicePdf(requireContext(req).ctx, req.params.id!);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${pdf.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf.body);
    }),
  );
  router.post(
    '/invoices/:id/void',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(voidInvoiceSchema),
    handler(async (req, res) => {
      await voidInvoice(requireContext(req).ctx, req.params.id!, req.body.reason);
      res.status(204).end();
    }),
  );
  router.post(
    '/invoices/:id/credit',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(creditInvoiceSchema),
    handler(async (req, res) => {
      res.status(201).json(await creditInvoice(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );
  router.post(
    '/invoices/:id/mark-paid',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(markInvoicePaidSchema),
    handler(async (req, res) => {
      res.json(await markInvoicePaid(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );
  router.post(
    '/invoices/:id/resend',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await resendInvoice(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  // --- storno ---
  router.post(
    '/payments/:id/reverse',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(reversePaymentSchema),
    handler(async (req, res) => {
      await reversePayment(requireContext(req).ctx, req.params.id!, req.body.reason);
      res.status(204).end();
    }),
  );

  return router;
}

/** Mandates, collections, bank statements, debtors; mounted at `/api/finance`. */
export function financeRoutes(): Router {
  const router = Router();
  router.use(requireAuth());

  // --- overview & debtors ---
  router.get(
    '/overview',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(financeOverviewQuerySchema),
    handler(async (req, res) => {
      res.json(await getFinanceOverview(requireContext(req).ctx, query(req)));
    }),
  );
  router.get(
    '/debtors',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(debtorListQuerySchema),
    handler(async (req, res) => {
      res.json(await listDebtors(requireContext(req).ctx, query(req)));
    }),
  );

  // --- mandates ---
  router.get(
    '/mandates',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(mandateListQuerySchema),
    handler(async (req, res) => {
      res.json(await listMandates(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/mandates',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(createMandateSchema),
    handler(async (req, res) => {
      res.status(201).json(await createMandate(requireContext(req).ctx, req.body));
    }),
  );
  router.post(
    '/mandates/:id/revoke',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    validateBody(revokeMandateSchema),
    handler(async (req, res) => {
      await revokeMandate(requireContext(req).ctx, req.params.id!, req.body.reason);
      res.status(204).end();
    }),
  );

  // --- collections (pain.008) ---
  router.get(
    '/collections',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(collectionListQuerySchema),
    handler(async (req, res) => {
      res.json(await listCollections(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/collections/preview',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateBody(createCollectionSchema),
    handler(async (req, res) => {
      res.json(await previewCollection(requireContext(req).ctx, req.body));
    }),
  );
  router.post(
    '/collections',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(createCollectionSchema),
    handler(async (req, res) => {
      res.status(201).json(await createCollection(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/collections/:id',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getCollection(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.get(
    '/collections/:id/download',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const file = await downloadCollection(requireContext(req).ctx, req.params.id!);
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(file.xml);
    }),
  );
  router.post(
    '/collections/:id/submit',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await submitCollection(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/collections/:id/processed',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await markCollectionProcessed(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/collections/:id/cancel',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await cancelCollection(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );
  router.post(
    '/collections/:id/items/:itemId/reverse',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(itemParams),
    validateBody(reverseCollectionItemSchema),
    handler(async (req, res) => {
      await reverseCollectionItem(requireContext(req).ctx, req.params.itemId!, req.body);
      res.status(204).end();
    }),
  );

  // --- bank statements (CAMT.053) ---
  router.post(
    '/bank/statements',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    raw({ type: () => true, limit: '10mb' }),
    validateQuery(bankUploadQuerySchema),
    handler(async (req, res) => {
      const { filename } = query<z.infer<typeof bankUploadQuerySchema>>(req);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res.status(201).json(await uploadBankStatement(requireContext(req).ctx, { filename, body }));
    }),
  );
  router.get(
    '/bank/statements',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(paginationSchema),
    handler(async (req, res) => {
      res.json(await listBankStatements(requireContext(req).ctx, query(req)));
    }),
  );
  router.get(
    '/bank/lines',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(bankLineListQuerySchema),
    handler(async (req, res) => {
      res.json(await listBankLines(requireContext(req).ctx, query(req)));
    }),
  );
  router.get(
    '/bank/unmatched',
    requirePermission(PERMISSIONS.PAYMENTS_READ),
    validateQuery(paginationSchema),
    handler(async (req, res) => {
      res.json(await listUnmatchedLines(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/bank/unmatched/:id/match',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(matchBankLineSchema),
    handler(async (req, res) => {
      res.json(
        await matchBankLineManually(requireContext(req).ctx, req.params.id!, req.body.invoiceId),
      );
    }),
  );
  router.post(
    '/bank/unmatched/:id/ignore',
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    validateParams(idParamSchema),
    validateBody(ignoreBankLineSchema),
    handler(async (req, res) => {
      await ignoreBankLine(
        requireContext(req).ctx,
        req.params.id!,
        req.body.note,
        req.body.inJournal,
      );
      res.status(204).end();
    }),
  );

  return router;
}

/** `/api/members/me/mandate`: the member's own SEPA mandate. */
export function memberMandateRoutes(): Router {
  const router = Router();
  router.use(requireAuth());
  router.get(
    '/',
    handler(async (req, res) => {
      res.json(await getOwnMandate(requireContext(req).ctx));
    }),
  );
  router.post(
    '/',
    rateLimit({ name: 'mandate-sign', limit: 10, windowSeconds: 3600 }),
    idem,
    validateBody(signMandateSchema),
    handler(async (req, res) => {
      res.status(201).json(await signOwnMandate(requireContext(req).ctx, req.body));
    }),
  );
  router.delete(
    '/',
    handler(async (req, res) => {
      await revokeOwnMandate(requireContext(req).ctx);
      res.status(204).end();
    }),
  );
  return router;
}

/** `/api/settings/billing`: creditor identity and invoice details. */
export function billingSettingsRoutes(): Router {
  const router = Router();
  router.use(requireAuth());
  router.get(
    '/',
    handler(async (req, res) => {
      res.json(await getBillingSettings(requireContext(req).ctx));
    }),
  );
  router.put(
    '/',
    requireAnyPermission([PERMISSIONS.PAYMENTS_MANAGE, PERMISSIONS.SETTINGS_MANAGE]),
    validateBody(updateBillingSettingsSchema),
    handler(async (req, res) => {
      res.json(await updateBillingSettings(requireContext(req).ctx, req.body));
    }),
  );
  return router;
}

/**
 * `/api/pay/:token`: public pay link (no session). The token is the
 * capability. `?format=json` returns `{ checkoutUrl }`, otherwise it redirects.
 */
export function payLinkRoutes(): Router {
  const router = Router();
  router.use(rateLimit({ name: 'pay-link', limit: 60, windowSeconds: 60 }));

  router.get(
    '/:token/info',
    validateParams(payTokenParamSchema),
    handler(async (req, res) => {
      res.json(await getPayLinkInfo(tenantOf(req), req.params.token!));
    }),
  );
  router.get(
    '/:token',
    validateParams(payTokenParamSchema),
    validateQuery(payQuerySchema),
    handler(async (req, res) => {
      const tenant = tenantOf(req);
      const { format } = query<z.infer<typeof payQuerySchema>>(req);
      const result = await startPayLinkCheckout(tenant, req.params.token!);
      res.setHeader('Cache-Control', 'no-store');
      if (format === 'json') {
        res.json(result);
      } else if (result.status === 'checkout') {
        res.redirect(302, result.checkoutUrl);
      } else {
        res.json(result);
      }
    }),
  );
  return router;
}
