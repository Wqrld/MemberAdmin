import {
  PERMISSIONS,
  campaignListQuerySchema,
  campaignMessagesQuerySchema,
  campaignTestSendSchema,
  campaignPreviewSchema,
  createCampaignSchema,
  idParamSchema,
  updateCampaignSchema,
} from '@memberadmin/contracts';
import {
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  getCampaign,
  getComposerInfo,
  listCampaignMessages,
  sendCampaignTest,
  unscheduleCampaign,
  listCampaigns,
  previewCampaign,
  scheduleCampaign,
  sendCampaign,
  updateCampaign,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

export function campaignRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateQuery(campaignListQuerySchema),
    handler(async (req, res) => {
      res.json(await listCampaigns(requireContext(req).ctx, query(req)));
    }),
  );

  router.get(
    '/variables',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    handler(async (req, res) => {
      res.json(await getComposerInfo(requireContext(req).ctx));
    }),
  );

  router.post(
    '/preview',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateBody(campaignPreviewSchema),
    handler(async (req, res) => {
      res.json(await previewCampaign(requireContext(req).ctx, req.body));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateBody(createCampaignSchema),
    handler(async (req, res) => {
      res.status(201).json(await createCampaign(requireContext(req).ctx, req.body));
    }),
  );

  router.get(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getCampaign(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    validateBody(updateCampaignSchema),
    handler(async (req, res) => {
      res.json(await updateCampaign(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/:id/send',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await sendCampaign(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/:id/schedule',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    validateBody(z.object({ scheduledAt: z.coerce.date() })),
    handler(async (req, res) => {
      res.json(
        await scheduleCampaign(requireContext(req).ctx, req.params.id!, req.body.scheduledAt),
      );
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteCampaign(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/duplicate',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.status(201).json(await duplicateCampaign(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/:id/unschedule',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await unscheduleCampaign(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/:id/test',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    validateBody(campaignTestSendSchema),
    handler(async (req, res) => {
      res.json(await sendCampaignTest(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.get(
    '/:id/messages',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMUNICATIONS_SEND),
    validateParams(idParamSchema),
    validateQuery(campaignMessagesQuerySchema),
    handler(async (req, res) => {
      res.json(await listCampaignMessages(requireContext(req).ctx, req.params.id!, query(req)));
    }),
  );

  return router;
}
