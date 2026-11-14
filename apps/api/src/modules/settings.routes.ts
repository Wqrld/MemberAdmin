import {
  PERMISSIONS,
  apiKeyListQuerySchema,
  createApiKeySchema,
  createWebhookEndpointSchema,
  idParamSchema,
  updateBrandingSchema,
  updateFieldPolicySchema,
  updateModulesSchema,
  updatePrivacyModeSchema,
  updateTenantSettingsSchema,
  updateWebhookEndpointSchema,
  webhookDeliveryListQuerySchema,
  webhookDeliveryParamsSchema,
} from '@memberadmin/contracts';
import {
  createApiKey,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  listApiKeys,
  listWebhookDeliveries,
  listWebhookEndpoints,
  redeliverWebhook,
  revokeApiKey,
  getFieldPolicyView,
  getModulesView,
  updateModules,
  getPrivacyModeView,
  updatePrivacyMode,
  getSettings,
  updateBranding,
  updateFieldPolicy,
  updateSettings,
  updateWebhookEndpoint,
} from '@memberadmin/core';
import { Router } from 'express';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

export function settingsRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    handler(async (req, res) => {
      res.json(await getSettings(requireContext(req).ctx));
    }),
  );

  router.patch(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(updateTenantSettingsSchema),
    handler(async (req, res) => {
      await updateSettings(requireContext(req).ctx, req.body);
      res.status(204).end();
    }),
  );

  router.patch(
    '/branding',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(updateBrandingSchema),
    handler(async (req, res) => {
      await updateBranding(requireContext(req).ctx, req.body);
      res.status(204).end();
    }),
  );

  // Which personal details the association asks for (docs/signup-forms.md, "Field policy").
  router.get(
    '/member-fields',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    handler(async (req, res) => {
      res.json(await getFieldPolicyView(requireContext(req).ctx));
    }),
  );

  router.put(
    '/member-fields',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(updateFieldPolicySchema),
    handler(async (req, res) => {
      const ctx = requireContext(req).ctx;
      await updateFieldPolicy(ctx, req.body);
      res.json(await getFieldPolicyView(ctx));
    }),
  );

  // Optional modules (contracts `modules.ts`); a module that is off is refused by `moduleGuard`.
  router.get(
    '/modules',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    handler(async (req, res) => {
      res.json(await getModulesView(requireContext(req).ctx));
    }),
  );

  router.put(
    '/modules',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(updateModulesSchema),
    handler(async (req, res) => {
      res.json(await updateModules(requireContext(req).ctx, req.body));
    }),
  );

  // Privacy mode (docs/privacy-mode.md); the change is audited and needs `confirm: true`.
  router.get(
    '/privacy',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    handler(async (req, res) => {
      res.json(await getPrivacyModeView(requireContext(req).ctx));
    }),
  );

  router.put(
    '/privacy',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(updatePrivacyModeSchema),
    handler(async (req, res) => {
      res.json(await updatePrivacyMode(requireContext(req).ctx, req.body));
    }),
  );

  return router;
}

export function apiKeyRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.API_KEYS_MANAGE),
    validateQuery(apiKeyListQuerySchema),
    handler(async (req, res) => {
      res.json(await listApiKeys(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.API_KEYS_MANAGE),
    validateBody(createApiKeySchema),
    handler(async (req, res) => {
      res.status(201).json(await createApiKey(requireContext(req).ctx, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.API_KEYS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await revokeApiKey(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

export function webhookEndpointRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    handler(async (req, res) => {
      res.json(await listWebhookEndpoints(requireContext(req).ctx));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    validateBody(createWebhookEndpointSchema),
    handler(async (req, res) => {
      res.status(201).json(await createWebhookEndpoint(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateWebhookEndpointSchema),
    handler(async (req, res) => {
      res.json(await updateWebhookEndpoint(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.get(
    '/:id/deliveries',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    validateParams(idParamSchema),
    validateQuery(webhookDeliveryListQuerySchema),
    handler(async (req, res) => {
      res.json(await listWebhookDeliveries(requireContext(req).ctx, req.params.id!, query(req)));
    }),
  );

  router.post(
    '/:id/deliveries/:deliveryId/redeliver',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    validateParams(webhookDeliveryParamsSchema),
    handler(async (req, res) => {
      res
        .status(202)
        .json(
          await redeliverWebhook(requireContext(req).ctx, req.params.id!, req.params.deliveryId!),
        );
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.WEBHOOKS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteWebhookEndpoint(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}
