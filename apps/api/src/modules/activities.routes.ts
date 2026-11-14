import {
  PERMISSIONS,
  activityListQuerySchema,
  cancelActivitySchema,
  cancelSignupSchema,
  createActivitySchema,
  createActivitySeriesSchema,
  createSignupSchema,
  idParamSchema,
  setAvailabilitySchema,
  updateActivitySchema,
} from '@memberadmin/contracts';
import {
  cancelActivity,
  cancelSignup,
  createActivity,
  createSeries,
  createSignup,
  getActivity,
  listActivities,
  listAvailability,
  listSignups,
  markAttendance,
  publishActivity,
  renderActivityIcs,
  setAvailability,
  updateActivity,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const attendanceSchema = z.object({
  entries: z
    .array(z.object({ memberId: z.string().uuid(), attended: z.boolean() }))
    .min(1)
    .max(500),
});

export function activityRoutes(): Router {
  const router = Router();

  // Readable without a session: anonymous callers see published public
  // activities only, which the service enforces through its visibility filter.
  router.get(
    '/',
    validateQuery(activityListQuerySchema),
    handler(async (req, res) => {
      res.json(await listActivities(req.ctx!, query(req)));
    }),
  );

  router.get(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getActivity(req.ctx!, req.params.id!));
    }),
  );

  // One activity as a calendar file ("Add to calendar"). Same visibility as the
  // activity page: anonymous callers get public activities only.
  router.get(
    '/:id/calendar.ics',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { filename, body } = await renderActivityIcs(req.ctx!, req.params.id!);
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-cache');
      res.send(body);
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.ACTIVITIES_WRITE),
    validateBody(createActivitySchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await createActivity(ctx, req.body));
    }),
  );

  router.post(
    '/series',
    requireAuth(),
    requirePermission(PERMISSIONS.ACTIVITIES_WRITE),
    validateBody(createActivitySeriesSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await createSeries(ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.ACTIVITIES_WRITE),
    validateParams(idParamSchema),
    validateBody(updateActivitySchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json(await updateActivity(ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/:id/publish',
    requireAuth(),
    requirePermission(PERMISSIONS.ACTIVITIES_PUBLISH),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await publishActivity(ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/cancel',
    requireAuth(),
    requirePermission(PERMISSIONS.ACTIVITIES_WRITE),
    validateParams(idParamSchema),
    validateBody(cancelActivitySchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await cancelActivity(ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  // --- signups --------------------------------------------------------------

  router.post(
    '/:id/signups',
    requireAuth(),
    validateParams(idParamSchema),
    validateBody(createSignupSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      const result = await createSignup(ctx, req.params.id!, req.body);
      res.status(201).json(result);
    }),
  );

  router.get(
    '/:id/signups',
    requireAuth(),
    requirePermission(PERMISSIONS.SIGNUPS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json({ items: await listSignups(ctx, req.params.id!) });
    }),
  );

  router.delete(
    '/:id/signups/me',
    requireAuth(),
    validateParams(idParamSchema),
    validateBody(cancelSignupSchema.partial()),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await cancelSignup(ctx, req.params.id!, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  router.delete(
    '/:id/signups/:memberId',
    requireAuth(),
    requirePermission(PERMISSIONS.SIGNUPS_MANAGE),
    validateParams(idParamSchema.extend({ memberId: z.string().uuid() })),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await cancelSignup(ctx, req.params.id!, req.params.memberId!, {});
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/attendance',
    requireAuth(),
    requirePermission(PERMISSIONS.SIGNUPS_MANAGE),
    validateParams(idParamSchema),
    validateBody(attendanceSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await markAttendance(ctx, req.params.id!, req.body.entries);
      res.status(204).end();
    }),
  );

  router.get(
    '/:id/availability',
    requireAuth(),
    requirePermission(PERMISSIONS.SIGNUPS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await listAvailability(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.put(
    '/:id/availability',
    requireAuth(),
    validateParams(idParamSchema),
    validateBody(setAvailabilitySchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await setAvailability(ctx, req.params.id!, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  return router;
}
