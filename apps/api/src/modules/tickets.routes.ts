import {
  createTicketTypeSchema,
  idParamSchema,
  refundTicketOrderSchema,
  ticketCheckoutSchema,
  ticketOrderTokenParamSchema,
  updateTicketTypeSchema,
} from '@memberadmin/contracts';
import {
  createTicketCheckout,
  createTicketType,
  deleteTicketType,
  exportTicketSalesCsv,
  getTicketOffer,
  getTicketOrderPublic,
  getTicketSales,
  issueTicketChallenge,
  listTicketTypes,
  refundTicketOrder,
  retryTicketOrderPayment,
  updateTicketType,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';

/**
 * `/api/tickets`: public ticket sales for non-members (docs/public-ticketing.md).
 * Module `ticketing`. The public part needs no session (a session only unlocks
 * members-only types); permissions for the board part are checked in the service.
 */
export function ticketRoutes(): Router {
  const router = Router();

  router.get(
    '/activities/:id/offer',
    rateLimit({ name: 'ticket-offer', limit: 240, windowSeconds: 60 }),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getTicketOffer(req.ctx!, req.params.id!));
    }),
  );

  router.post(
    '/activities/:id/protection',
    rateLimit({ name: 'ticket-protection', limit: 60, windowSeconds: 3600 }),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await issueTicketChallenge(req.ctx!, req.params.id!));
    }),
  );

  router.post(
    '/activities/:id/checkout',
    // Per IP and activity, like the sign-up form's per IP and form limit.
    rateLimit({
      name: 'ticket-checkout',
      limit: 10,
      windowSeconds: 600,
      key: (req) => `${req.tenant?.id ?? 'unknown'}:${req.ip}:${req.params.id ?? ''}`,
    }),
    validateParams(idParamSchema),
    validateBody(ticketCheckoutSchema),
    handler(async (req, res) => {
      res.status(201).json(await createTicketCheckout(req.ctx!, req.params.id!, req.body));
    }),
  );

  router.get(
    '/orders/:token',
    rateLimit({ name: 'ticket-order', limit: 120, windowSeconds: 60 }),
    validateParams(ticketOrderTokenParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getTicketOrderPublic(tenantOf(req), req.params.token!));
    }),
  );

  router.post(
    '/orders/:token/pay',
    rateLimit({ name: 'ticket-order-pay', limit: 10, windowSeconds: 600 }),
    validateParams(ticketOrderTokenParamSchema),
    handler(async (req, res) => {
      res.json(await retryTicketOrderPayment(tenantOf(req), req.params.token!));
    }),
  );

  // --- board ---------------------------------------------------------------------

  const admin = Router();
  admin.use(requireAuth());

  admin.get(
    '/activities/:id/types',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json({ items: await listTicketTypes(requireContext(req).ctx, req.params.id!) });
    }),
  );

  admin.post(
    '/activities/:id/types',
    validateParams(idParamSchema),
    validateBody(createTicketTypeSchema),
    handler(async (req, res) => {
      res
        .status(201)
        .json(await createTicketType(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  admin.patch(
    '/types/:id',
    validateParams(idParamSchema),
    validateBody(updateTicketTypeSchema),
    handler(async (req, res) => {
      res.json(await updateTicketType(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  admin.delete(
    '/types/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await deleteTicketType(requireContext(req).ctx, req.params.id!));
    }),
  );

  admin.get(
    '/activities/:id/sales',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getTicketSales(requireContext(req).ctx, req.params.id!));
    }),
  );

  admin.get(
    '/activities/:id/sales.csv',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const file = await exportTicketSalesCsv(requireContext(req).ctx, req.params.id!);
      res
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="${file.filename}"`)
        .set('Cache-Control', 'no-store')
        .send(file.body);
    }),
  );

  admin.post(
    '/orders/:id/refund',
    validateParams(idParamSchema),
    validateBody(refundTicketOrderSchema),
    handler(async (req, res) => {
      await refundTicketOrder(requireContext(req).ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  router.use('/admin', admin);
  return router;
}
