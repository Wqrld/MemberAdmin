import {
  PERMISSIONS,
  committeeListQuerySchema,
  committeeMembershipSchema,
  updateCommitteeMembershipSchema,
  createCommitteeSchema,
  createCustomFieldSchema,
  createMemberGroupSchema,
  groupMemberListQuerySchema,
  groupMembershipSchema,
  updateGroupMembershipSchema,
  createMembershipTierSchema,
  createRoleSchema,
  customFieldListQuerySchema,
  idParamSchema,
  memberGroupListQuerySchema,
  membershipTierListQuerySchema,
  roleListQuerySchema,
  sponsorListQuerySchema,
  sponsorSchema,
  sponsorUpdateSchema,
  updateCommitteeSchema,
  updateCustomFieldSchema,
  updateMemberGroupSchema,
  updateMembershipTierSchema,
  updateRoleSchema,
} from '@memberadmin/contracts';
import {
  addCommitteeMember,
  archiveCommittee,
  archiveCustomField,
  archiveTier,
  createCommittee,
  createCustomField,
  addGroupMember,
  createGroup,
  listGroupMembers,
  removeGroupMember,
  updateGroupMembership,
  createRole,
  createSponsor,
  createTier,
  deleteGroup,
  deleteRole,
  deleteSponsor,
  getCommittee,
  listCommittees,
  listCustomFields,
  getGroup,
  listGroups,
  listRoleMembers,
  listRoles,
  listSponsors,
  listTiers,
  removeCommitteeMember,
  updateCommittee,
  updateCommitteeMember,
  updateCustomField,
  updateGroup,
  updateRole,
  updateSponsor,
  updateTier,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const memberIdParamSchema = idParamSchema.extend({ memberId: z.string().uuid() });

export function committeeRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_READ),
    validateQuery(committeeListQuerySchema),
    handler(async (req, res) => {
      res.json(await listCommittees(requireContext(req).ctx, query(req)));
    }),
  );

  router.get(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getCommittee(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateBody(createCommitteeSchema),
    handler(async (req, res) => {
      res.status(201).json(await createCommittee(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateParams(idParamSchema),
    validateBody(updateCommitteeSchema),
    handler(async (req, res) => {
      res.json(await updateCommittee(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await archiveCommittee(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/members',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateParams(idParamSchema),
    validateBody(committeeMembershipSchema),
    handler(async (req, res) => {
      await addCommitteeMember(requireContext(req).ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  router.patch(
    '/:id/members/:memberId',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateParams(memberIdParamSchema),
    validateBody(updateCommitteeMembershipSchema),
    handler(async (req, res) => {
      await updateCommitteeMember(
        requireContext(req).ctx,
        req.params.id!,
        req.params.memberId!,
        req.body,
      );
      res.status(204).end();
    }),
  );

  router.delete(
    '/:id/members/:memberId',
    requireAuth(),
    requirePermission(PERMISSIONS.COMMITTEES_WRITE),
    validateParams(memberIdParamSchema),
    handler(async (req, res) => {
      await removeCommitteeMember(requireContext(req).ctx, req.params.id!, req.params.memberId!);
      res.status(204).end();
    }),
  );

  return router;
}

export function groupRoutes(): Router {
  const router = Router();

  router.get(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getGroup(requireContext(req).ctx, req.params.id!));
    }),
  );

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateQuery(memberGroupListQuerySchema),
    handler(async (req, res) => {
      res.json(await listGroups(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateBody(createMemberGroupSchema),
    handler(async (req, res) => {
      res.status(201).json(await createGroup(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateParams(idParamSchema),
    validateBody(updateMemberGroupSchema),
    handler(async (req, res) => {
      res.json(await updateGroup(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteGroup(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  router.get(
    '/:id/members',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateParams(idParamSchema),
    validateQuery(groupMemberListQuerySchema),
    handler(async (req, res) => {
      res.json(await listGroupMembers(requireContext(req).ctx, req.params.id!, query(req)));
    }),
  );

  router.post(
    '/:id/members',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateParams(idParamSchema),
    validateBody(groupMembershipSchema),
    handler(async (req, res) => {
      await addGroupMember(requireContext(req).ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  // Set `endedAt` here to end a membership while keeping its history.
  router.patch(
    '/:id/members/:memberId',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateParams(memberIdParamSchema),
    validateBody(updateGroupMembershipSchema),
    handler(async (req, res) => {
      await updateGroupMembership(
        requireContext(req).ctx,
        req.params.id!,
        req.params.memberId!,
        req.body,
      );
      res.status(204).end();
    }),
  );

  router.delete(
    '/:id/members/:memberId',
    requireAuth(),
    requirePermission(PERMISSIONS.GROUPS_WRITE),
    validateParams(memberIdParamSchema),
    handler(async (req, res) => {
      await removeGroupMember(requireContext(req).ctx, req.params.id!, req.params.memberId!);
      res.status(204).end();
    }),
  );

  return router;
}

export function tierRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    validateQuery(membershipTierListQuerySchema),
    handler(async (req, res) => {
      res.json(await listTiers(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateBody(createMembershipTierSchema),
    handler(async (req, res) => {
      res.status(201).json(await createTier(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateMembershipTierSchema),
    handler(async (req, res) => {
      res.json(await updateTier(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await archiveTier(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

export function roleRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.ROLES_MANAGE),
    validateQuery(roleListQuerySchema),
    handler(async (req, res) => {
      res.json(await listRoles(requireContext(req).ctx, query(req)));
    }),
  );

  router.get(
    '/:id/members',
    requireAuth(),
    validateParams(idParamSchema),
    validateQuery(roleListQuerySchema),
    handler(async (req, res) => {
      res.json(await listRoleMembers(requireContext(req).ctx, req.params.id!, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.ROLES_MANAGE),
    validateBody(createRoleSchema),
    handler(async (req, res) => {
      res.status(201).json(await createRole(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.ROLES_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateRoleSchema),
    handler(async (req, res) => {
      res.json(await updateRole(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.ROLES_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteRole(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

export function customFieldRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateQuery(customFieldListQuerySchema),
    handler(async (req, res) => {
      res.json(await listCustomFields(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(createCustomFieldSchema),
    handler(async (req, res) => {
      res.status(201).json(await createCustomField(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    validateBody(updateCustomFieldSchema),
    handler(async (req, res) => {
      res.json(await updateCustomField(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await archiveCustomField(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

export function sponsorRoutes(): Router {
  const router = Router();

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateQuery(sponsorListQuerySchema),
    handler(async (req, res) => {
      res.json(await listSponsors(requireContext(req).ctx, query(req)));
    }),
  );

  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateBody(sponsorSchema),
    handler(async (req, res) => {
      res.status(201).json(await createSponsor(requireContext(req).ctx, req.body));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    validateBody(sponsorUpdateSchema),
    handler(async (req, res) => {
      res.json(await updateSponsor(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.SETTINGS_MANAGE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteSponsor(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}
