import {
  checkInSearchQuerySchema,
  idParamSchema,
  manualCheckInSchema,
  scanCheckInSchema,
  ticketTokenParamSchema,
  updateCheckInSchema,
  walkInGuestsSchema,
} from '@memberadmin/contracts';
import {
  adjustWalkInGuests,
  getCheckInSummary,
  getPublicTicket,
  listCheckInActivities,
  listMyTickets,
  manualCheckIn,
  scanCheckIn,
  searchForCheckIn,
  undoCheckIn,
  undoTicketOrderCheckIn,
  updateTicketOrderCheckIn,
  updateCheckIn,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const signupParamsSchema = idParamSchema.extend({ signupId: z.string().uuid() });
const orderParamsSchema = idParamSchema.extend({ orderId: z.string().uuid() });
const myTicketsQuerySchema = z.object({ activityId: z.string().uuid().optional() });

/**
 * `/api/checkin`: entry tickets (members) and the door (staff).
 *
 * Who may check people in is decided in the service, per activity: the board,
 * trainers, and the committee running the activity. The routes only need a
 * session, so a committee member without admin permissions can use them.
 */
export function checkInRoutes(): Router {
  const router = Router();

  // Public ticket page (linked from the confirmation email); the token is the capability.
  router.get(
    '/tickets/public/:token',
    rateLimit({ name: 'ticket-public', limit: 60, windowSeconds: 60 }),
    validateParams(ticketTokenParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getPublicTicket(tenantOf(req), req.params.token!));
    }),
  );

  router.use(requireAuth());

  router.get(
    '/tickets/me',
    validateQuery(myTicketsQuerySchema),
    handler(async (req, res) => {
      const { activityId } = query<z.infer<typeof myTicketsQuerySchema>>(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ items: await listMyTickets(requireContext(req).ctx, { activityId }) });
    }),
  );

  router.get(
    '/activities',
    handler(async (req, res) => {
      res.json({ items: await listCheckInActivities(requireContext(req).ctx) });
    }),
  );

  router.get(
    '/activities/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getCheckInSummary(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.get(
    '/activities/:id/search',
    validateParams(idParamSchema),
    validateQuery(checkInSearchQuerySchema),
    handler(async (req, res) => {
      const { q } = query<z.infer<typeof checkInSearchQuerySchema>>(req);
      res.json({ items: await searchForCheckIn(requireContext(req).ctx, req.params.id!, q) });
    }),
  );

  router.post(
    '/activities/:id/scan',
    rateLimit({ name: 'checkin-scan', limit: 300, windowSeconds: 60 }),
    validateParams(idParamSchema),
    validateBody(scanCheckInSchema),
    handler(async (req, res) => {
      res.json(await scanCheckIn(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/activities/:id/manual',
    validateParams(idParamSchema),
    validateBody(manualCheckInSchema),
    handler(async (req, res) => {
      res.json(await manualCheckIn(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.patch(
    '/activities/:id/signups/:signupId',
    validateParams(signupParamsSchema),
    validateBody(updateCheckInSchema),
    handler(async (req, res) => {
      const { id, signupId } = req.params as z.infer<typeof signupParamsSchema>;
      res.json(await updateCheckIn(requireContext(req).ctx, id, signupId, req.body.arrivedCount));
    }),
  );

  router.delete(
    '/activities/:id/signups/:signupId',
    validateParams(signupParamsSchema),
    handler(async (req, res) => {
      const { id, signupId } = req.params as z.infer<typeof signupParamsSchema>;
      res.json(await undoCheckIn(requireContext(req).ctx, id, signupId));
    }),
  );

  // Public ticket orders (docs/public-ticketing.md): headcount correction and undo.
  router.patch(
    '/activities/:id/ticket-orders/:orderId',
    validateParams(orderParamsSchema),
    validateBody(updateCheckInSchema),
    handler(async (req, res) => {
      const { id, orderId } = req.params as z.infer<typeof orderParamsSchema>;
      res.json(
        await updateTicketOrderCheckIn(requireContext(req).ctx, id, orderId, req.body.arrivedCount),
      );
    }),
  );

  router.delete(
    '/activities/:id/ticket-orders/:orderId',
    validateParams(orderParamsSchema),
    handler(async (req, res) => {
      const { id, orderId } = req.params as z.infer<typeof orderParamsSchema>;
      res.json(await undoTicketOrderCheckIn(requireContext(req).ctx, id, orderId));
    }),
  );

  router.post(
    '/activities/:id/walk-in-guests',
    validateParams(idParamSchema),
    validateBody(walkInGuestsSchema),
    handler(async (req, res) => {
      res.json(await adjustWalkInGuests(requireContext(req).ctx, req.params.id!, req.body.delta));
    }),
  );

  return router;
}
