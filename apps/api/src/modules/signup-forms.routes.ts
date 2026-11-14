import {
  PERMISSIONS,
  createSignupFormSchema,
  idParamSchema,
  signupChallengeRequestSchema,
  slugSchema,
  updateSignupFormSchema,
} from '@memberadmin/contracts';
import {
  createSignupForm,
  deleteSignupForm,
  getPublicSignupForm,
  getSignupFormFramePolicy,
  issueSignupChallenge,
  listPublicSignupForms,
  listSignupForms,
  signupCreditorReady,
  updateSignupForm,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';

/**
 * Sign-up forms. `GET /:slug` is anonymous (it renders `/join/<slug>`); every
 * other route is board configuration behind `settings:manage`.
 */
export function signupFormRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    handler(async (req, res) => {
      const items = await listSignupForms(requireContext(req).ctx);
      res.json({ items, creditorReady: await signupCreditorReady(requireContext(req).ctx) });
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(createSignupFormSchema),
    handler(async (req, res) => {
      res.status(201).json(await createSignupForm(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateSignupFormSchema),
    handler(async (req, res) => {
      res.json(await updateSignupForm(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteSignupForm(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  // Called when the form is shown: the signed token and proof-of-work challenge the submit must carry.
  router.post(
    '/protection',
    rateLimit({ name: 'signup-protection', limit: 60, windowSeconds: 3600 }),
    validateBody(signupChallengeRequestSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(issueSignupChallenge(req.ctx!, req.body.formSlug ?? '-'));
    }),
  );

  // Declared before '/:slug' so "public" is not taken for a slug.
  router.get(
    '/public',
    rateLimit({ name: 'signup-form-list', limit: 120, windowSeconds: 60 }),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.json({ items: await listPublicSignupForms(req.ctx!) });
    }),
  );

  // Consulted by the SPA host's nginx `auth_request` for `/join/<slug>`. Always
  // 204 (non-2xx would make nginx deny the page); the policy is in a header.
  router.get(
    '/:slug/frame-policy',
    rateLimit({ name: 'signup-form-frame', limit: 600, windowSeconds: 60 }),
    validateParams(z.object({ slug: slugSchema })),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader(
        'X-Frame-Ancestors',
        await getSignupFormFramePolicy(req.ctx!, req.params.slug!),
      );
      res.status(204).end();
    }),
  );

  router.get(
    '/:slug',
    rateLimit({ name: 'signup-form', limit: 120, windowSeconds: 60 }),
    validateParams(z.object({ slug: slugSchema })),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getPublicSignupForm(req.ctx!, req.params.slug!));
    }),
  );

  return router;
}
