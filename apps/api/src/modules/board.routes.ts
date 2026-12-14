import {
  PERMISSIONS,
  acceptInviteSchema,
  createHandoverSchema,
  createInviteSchema,
  dpaQuerySchema,
  idParamSchema,
  inviteListQuerySchema,
  inviteTokenParamSchema,
  patchSetupSchema,
  setupStepParamSchema,
  signDpaSchema,
  type SetupStepKey,
} from '@memberadmin/contracts';
import {
  acceptInvite,
  cancelHandover,
  completeHandoverNow,
  createHandover,
  createInvite,
  getAttentionCounts,
  getDpaPdf,
  getDpaStatus,
  getHandover,
  getInvitePreview,
  listHandovers,
  listInvites,
  loadEnv,
  revokeInvite,
  sendSetupTestEmail,
  setSetupHidden,
  setStepDismissed,
  getSetupStatus,
  signDpa,
} from '@memberadmin/core';
import { Router, type CookieOptions } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const manage = [requireAuth(), requirePermission(PERMISSIONS.ROLES_MANAGE)];

/** `/api/invites`: role invitations. Preview and accept are public (the token is the credential). */
export function inviteRoutes(): Router {
  const router = Router();

  router.get(
    '/accept/:token',
    rateLimit({ name: 'invite-preview', limit: 30, windowSeconds: 900 }),
    validateParams(inviteTokenParamSchema),
    handler(async (req, res) => {
      res.json(await getInvitePreview(req.ctx!, req.params.token!));
    }),
  );

  router.post(
    '/accept',
    rateLimit({ name: 'invite-accept', limit: 20, windowSeconds: 900 }),
    validateBody(acceptInviteSchema),
    handler(async (req, res) => {
      const env = loadEnv();
      const result = await acceptInvite(req.ctx!, req.body, {
        ipAddress: req.ip,
        userAgent: req.header('user-agent'),
      });
      const options: CookieOptions = {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.isProduction,
        path: '/',
        maxAge: env.SESSION_TTL_HOURS * 3_600_000,
      };
      res.cookie(env.SESSION_COOKIE_NAME, result.sessionToken, options);
      res.json({ memberId: result.memberId });
    }),
  );

  router.get(
    '/',
    ...manage,
    validateQuery(inviteListQuerySchema),
    handler(async (req, res) => {
      res.json(await listInvites(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/',
    ...manage,
    validateBody(createInviteSchema),
    handler(async (req, res) => {
      res.status(201).json(await createInvite(requireContext(req).ctx, req.body));
    }),
  );
  router.delete(
    '/:id',
    ...manage,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await revokeInvite(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

/** `/api/handovers`: swap the board in one call. */
export function handoverRoutes(): Router {
  const router = Router();
  router.get(
    '/',
    ...manage,
    handler(async (req, res) => {
      res.json(await listHandovers(requireContext(req).ctx));
    }),
  );
  router.post(
    '/',
    ...manage,
    validateBody(createHandoverSchema),
    handler(async (req, res) => {
      res.status(201).json(await createHandover(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/:id',
    ...manage,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getHandover(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/:id/complete',
    ...manage,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await completeHandoverNow(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.post(
    '/:id/cancel',
    ...manage,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await cancelHandover(requireContext(req).ctx, req.params.id!));
    }),
  );
  return router;
}

/** `/api/settings/dpa`: processing agreement. */
export function dpaRoutes(): Router {
  const router = Router();
  const guard = [requireAuth(), requirePermission(PERMISSIONS.SETTINGS_MANAGE)];
  router.get(
    '/',
    ...guard,
    validateQuery(dpaQuerySchema),
    handler(async (req, res) => {
      res.json(
        await getDpaStatus(requireContext(req).ctx, query<{ locale?: 'en' | 'nl' }>(req).locale),
      );
    }),
  );
  router.post(
    '/sign',
    ...guard,
    validateBody(signDpaSchema),
    handler(async (req, res) => {
      res.status(201).json(await signDpa(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/signatures/:id/pdf',
    ...guard,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const pdf = await getDpaPdf(requireContext(req).ctx, req.params.id!);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${pdf.filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdf.body);
    }),
  );
  return router;
}

/** `/api/admin`: dashboard helpers. */
export function adminRoutes(): Router {
  const router = Router();
  router.get(
    '/attention',
    requireAuth(),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(await getAttentionCounts(requireContext(req).ctx));
    }),
  );
  // First-run checklist: completion is derived from data, only skip/hide is stored.
  router.get(
    '/setup-status',
    requireAuth(),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(await getSetupStatus(requireContext(req).ctx));
    }),
  );
  router.patch(
    '/setup',
    requireAuth(),
    validateBody(patchSetupSchema),
    handler(async (req, res) => {
      res.json(await setSetupHidden(requireContext(req).ctx, req.body.hidden));
    }),
  );
  router.put(
    '/setup/steps/:key/dismissed',
    requireAuth(),
    validateParams(setupStepParamSchema),
    handler(async (req, res) => {
      res.json(
        await setStepDismissed(requireContext(req).ctx, req.params.key as SetupStepKey, true),
      );
    }),
  );
  router.delete(
    '/setup/steps/:key/dismissed',
    requireAuth(),
    validateParams(setupStepParamSchema),
    handler(async (req, res) => {
      res.json(
        await setStepDismissed(requireContext(req).ctx, req.params.key as SetupStepKey, false),
      );
    }),
  );
  router.post(
    '/setup/test-email',
    requireAuth(),
    rateLimit({ name: 'setup-test-email', limit: 10, windowSeconds: 3600 }),
    handler(async (req, res) => {
      res.json(await sendSetupTestEmail(requireContext(req).ctx));
    }),
  );
  return router;
}
