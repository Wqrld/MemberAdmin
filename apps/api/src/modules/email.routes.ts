import {
  CAMPAIGN_VARIABLES,
  PERMISSIONS,
  addSuppressionSchema,
  deleteEmailTemplateQuerySchema,
  emailEventsSchema,
  emailTemplateKeyParamSchema,
  idParamSchema,
  unsubscribeTokenParamSchema,
  previewEmailTemplateSchema,
  putEmailTemplateSchema,
  suppressionListQuerySchema,
} from '@memberadmin/contracts';
import {
  UnauthorizedError,
  addManualSuppression,
  applyEmailEvents,
  deleteEmailTemplate,
  getEmailTemplate,
  getUnsubscribeInfo,
  listEmailTemplates,
  listSuppressions,
  loadEnv,
  previewEmailTemplate,
  putEmailTemplate,
  removeSuppression,
  safeEqual,
  unsubscribeByToken,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** `/api/settings/email-templates`: editable system emails (en/nl). */
export function emailTemplateRoutes(): Router {
  const router = Router();
  const guard = [requireAuth(), requirePermission(PERMISSIONS.SETTINGS_MANAGE)];

  router.get(
    '/',
    ...guard,
    handler(async (req, res) => {
      res.json(await listEmailTemplates(requireContext(req).ctx));
    }),
  );
  router.get(
    '/:key',
    ...guard,
    validateParams(emailTemplateKeyParamSchema),
    handler(async (req, res) => {
      res.json(await getEmailTemplate(requireContext(req).ctx, req.params.key!));
    }),
  );
  router.put(
    '/:key',
    ...guard,
    validateParams(emailTemplateKeyParamSchema),
    validateBody(putEmailTemplateSchema),
    handler(async (req, res) => {
      res.json(await putEmailTemplate(requireContext(req).ctx, req.params.key!, req.body));
    }),
  );
  router.delete(
    '/:key',
    ...guard,
    validateParams(emailTemplateKeyParamSchema),
    validateQuery(deleteEmailTemplateQuerySchema),
    handler(async (req, res) => {
      await deleteEmailTemplate(
        requireContext(req).ctx,
        req.params.key!,
        query<{ locale?: 'en' | 'nl' }>(req).locale,
      );
      res.status(204).end();
    }),
  );
  router.post(
    '/:key/preview',
    ...guard,
    validateParams(emailTemplateKeyParamSchema),
    validateBody(previewEmailTemplateSchema),
    handler(async (req, res) => {
      res.json(await previewEmailTemplate(requireContext(req).ctx, req.params.key!, req.body));
    }),
  );
  return router;
}

/** `/api/email`: suppression list (board) and the public unsubscribe endpoints. */
export function emailRoutes(): Router {
  const router = Router();
  const guard = [requireAuth(), requirePermission(PERMISSIONS.COMMUNICATIONS_SEND)];

  router.get('/variables', ...guard, (_req, res) => {
    res.json({ items: CAMPAIGN_VARIABLES });
  });
  router.get(
    '/suppressions',
    ...guard,
    validateQuery(suppressionListQuerySchema),
    handler(async (req, res) => {
      res.json(await listSuppressions(requireContext(req).ctx, query(req)));
    }),
  );
  router.post(
    '/suppressions',
    ...guard,
    validateBody(addSuppressionSchema),
    handler(async (req, res) => {
      await addManualSuppression(requireContext(req).ctx, req.body);
      res.status(204).end();
    }),
  );
  router.delete(
    '/suppressions/:id',
    ...guard,
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await removeSuppression(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  // --- public, signed token ------------------------------------------------------
  const limit = rateLimit({ name: 'unsubscribe', limit: 60, windowSeconds: 900 });

  /** Landing page for the link in the footer: a confirmation button, no state change on GET. */
  router.get(
    '/unsubscribe/:token',
    limit,
    validateParams(unsubscribeTokenParamSchema),
    handler(async (req, res) => {
      const info = await getUnsubscribeInfo(tenantOf(req), req.params.token!);
      if (req.accepts(['html', 'json']) === 'json') {
        res.json(info);
        return;
      }
      res.type('html')
        .send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribe</title>
<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1>${escape(info.associationName)}</h1>
<p>${info.alreadyUnsubscribed ? 'This address is already unsubscribed from newsletters.' : `Stop sending newsletters to ${escape(info.email)}?`}</p>
<form method="post"><button type="submit" style="padding:.6rem 1rem">Unsubscribe</button></form></body>`);
    }),
  );

  /** RFC 8058 one-click (mail clients POST `List-Unsubscribe=One-Click`) and the confirmation form. */
  router.post(
    '/unsubscribe/:token',
    limit,
    validateParams(unsubscribeTokenParamSchema),
    handler(async (req, res) => {
      await unsubscribeByToken(req.ctx!, req.params.token!);
      if (req.accepts(['html', 'json']) === 'json') {
        res.json({ status: 'unsubscribed' });
        return;
      }
      res
        .type('html')
        .send(
          '<!doctype html><meta charset="utf-8"><title>Unsubscribed</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><p>You have been unsubscribed.</p></body>',
        );
    }),
  );

  return router;
}

/**
 * Provider webhook, mounted outside `/api` like Mollie's (one URL for all
 * associations). Authenticated by a shared secret in `X-Webhook-Secret` (or
 * `Authorization: Bearer`); disabled (404) when `EMAIL_WEBHOOK_SECRET` is unset.
 * Payload: see `emailEventsSchema` / docs/email-board-trust.md.
 */
export function emailEventsWebhookRoutes(): Router {
  const router = Router();
  router.post(
    '/',
    rateLimit({ name: 'email-events', limit: 600, windowSeconds: 60 }),
    handler(async (req, res) => {
      const secret = loadEnv().EMAIL_WEBHOOK_SECRET;
      if (!secret) {
        res.status(404).json({
          error: { code: 'webhook_disabled', message: 'Email events webhook is not configured' },
        });
        return;
      }
      const given =
        req.header('x-webhook-secret') ??
        (req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
      if (!given || !safeEqual(given, secret))
        throw new UnauthorizedError('Invalid webhook secret', 'invalid_secret');
      const parsed = emailEventsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'validation_failed',
            message: 'Invalid payload',
            details: parsed.error.issues.map((i) => ({
              path: i.path.join('.'),
              message: i.message,
            })),
          },
        });
        return;
      }
      res.json(await applyEmailEvents(parsed.data));
    }),
  );
  return router;
}
