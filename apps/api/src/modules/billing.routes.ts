import {
  PERMISSIONS,
  chargeListQuerySchema,
  createChargeSchema,
  idParamSchema,
  paymentListQuerySchema,
  recordManualPaymentSchema,
  refundPaymentSchema,
  startCheckoutSchema,
} from '@memberadmin/contracts';
import {
  createCharge,
  getPayment,
  handlePaymentNotification,
  listCharges,
  listPayments,
  listOpenCharges,
  logger,
  recordManualPayment,
  refundPayment,
  startCheckout,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { idempotent } from '../middleware/idempotency';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

export function billingRoutes(): Router {
  const router = Router();
  // Money-creating POSTs honour Idempotency-Key (mandatory for API-key callers).
  const idem = idempotent({ requireForApiKey: true });

  router.get(
    '/charges/me',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json({ items: await listOpenCharges(ctx, session.memberId) });
    }),
  );

  // Tenant-wide for `payments:read`; a member may filter on their own id.
  router.get(
    '/charges',
    requireAuth(),
    validateQuery(chargeListQuerySchema),
    handler(async (req, res) => {
      res.json(await listCharges(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/charges',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(createChargeSchema),
    handler(async (req, res) => {
      res.status(201).json(await createCharge(requireContext(req).ctx, req.body));
    }),
  );

  router.get(
    '/payments',
    requireAuth(),
    validateQuery(paymentListQuerySchema),
    handler(async (req, res) => {
      res.json(await listPayments(requireContext(req).ctx, query(req)));
    }),
  );

  router.get(
    '/payments/me',
    requireAuth(),
    validateQuery(paymentListQuerySchema.omit({ memberId: true })),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(
        await listPayments(ctx, { ...query<{ limit: number }>(req), memberId: session.memberId }),
      );
    }),
  );

  router.get(
    '/payments/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getPayment(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/checkout',
    requireAuth(),
    idem,
    validateBody(startCheckoutSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.status(201).json(await startCheckout(ctx, session.memberId, req.body));
    }),
  );

  router.post(
    '/payments/manual',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateBody(recordManualPaymentSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await recordManualPayment(ctx, req.body));
    }),
  );

  router.post(
    '/payments/:id/refund',
    requireAuth(),
    requirePermission(PERMISSIONS.PAYMENTS_MANAGE),
    idem,
    validateParams(idParamSchema),
    validateBody(refundPaymentSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await refundPayment(ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  return router;
}

const mollieWebhookSchema = z.object({ id: z.string().min(1).max(64) });

/**
 * Inbound provider webhook.
 *
 * Mounted outside the tenant-scoped router: Mollie posts to one global URL and
 * only sends a payment id, so the tenant is derived from the payment itself.
 * We answer 200 as long as the notification was understood — Mollie retries on
 * anything else, and a retry storm for a payment we cannot place helps nobody.
 */
export function providerWebhookRoutes(): Router {
  const router = Router();

  router.post(
    '/mollie',
    handler(async (req, res) => {
      const parsed = mollieWebhookSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: { code: 'invalid_payload', message: 'Missing payment id' } });
        return;
      }

      try {
        await handlePaymentNotification(parsed.data.id);
      } catch (error) {
        // Surface a 500 so Mollie retries when our side is at fault.
        logger.error({ err: error, paymentId: parsed.data.id }, 'mollie webhook failed');
        throw error;
      }
      res.status(200).end();
    }),
  );

  return router;
}
