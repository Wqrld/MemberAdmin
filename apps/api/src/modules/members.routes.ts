import {
  PERMISSIONS,
  approveMemberSchema,
  bulkRequestSchema,
  createResignationSchema,
  dismissApplicationsSchema,
  consentPurposeSchema,
  giveConsentSchema,
  createMemberNoteSchema,
  idParamSchema,
  memberAdminCreateSchema,
  memberAdminEditableSchema,
  memberListQuerySchema,
  memberSelfEditableSchema,
  memberSignupSchema,
  memberTrashSchema,
  refundApplicationPaymentSchema,
  signupPaymentTokenParamSchema,
  signupProofSchema,
  startMembershipSchema,
} from '@memberadmin/contracts';
import {
  addNote,
  anonymiseMember,
  assignMembership,
  createMemberAsBoard,
  deleteNote,
  decideApplication,
  dismissApplications,
  getConsentOverview,
  getOwnResignation,
  giveOwnConsent,
  requestResignation,
  runBulkAction,
  withdrawOwnConsent,
  withdrawOwnResignation,
  getMember,
  getSignupPaymentInfo,
  listApplicationPayments,
  refundApplicationPayment,
  retrySignupPayment,
  listMembers,
  listNotes,
  listStatusHistory,
  restoreMember,
  trashMember,
  listVerifications,
  protectedSignUp,
  triggerVerification,
  updateMemberAsBoard,
  updateOwnProfile,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

/** The public sign-up body plus the spam-protection proof (`protection.website` is the honeypot). */
const signupBodySchema = memberSignupSchema.extend({ protection: signupProofSchema.optional() });

export function memberRoutes(): Router {
  const router = Router();

  // Public signup form.
  router.post(
    '/signup',
    // Per IP and tenant first (cheap, catches floods), then per IP and form.
    rateLimit({ name: 'signup', limit: 10, windowSeconds: 3600 }),
    validateBody(signupBodySchema),
    rateLimit({
      name: 'signup-form',
      limit: 6,
      windowSeconds: 3600,
      key: (req) => `${req.tenant?.id ?? 'unknown'}:${req.ip}:${req.body?.formSlug ?? '-'}`,
    }),
    handler(async (req, res) => {
      const { protection, ...input } = req.body as z.infer<typeof signupBodySchema>;
      const result = await protectedSignUp(req.ctx!, input, protection);
      res.status(201).json(result);
    }),
  );

  // Approval queue: clear obvious spam in bulk (silent reject or trash, no email).
  router.post(
    '/applications/dismiss',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    validateBody(dismissApplicationsSchema),
    handler(async (req, res) => {
      res.json(await dismissApplications(requireContext(req).ctx, req.body));
    }),
  );

  // Approval queue: what each applicant paid on the form (and who still needs a refund).
  router.get(
    '/application-payments',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    handler(async (req, res) => {
      res.json({ items: await listApplicationPayments(requireContext(req).ctx) });
    }),
  );
  router.post(
    '/:id/application-payment/refund',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    validateParams(idParamSchema),
    validateBody(refundApplicationPaymentSchema),
    handler(async (req, res) => {
      await refundApplicationPayment(requireContext(req).ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  router.get(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateQuery(memberListQuerySchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json(await listMembers(ctx, query(req)));
    }),
  );

  // Board adds a member by hand, skipping the public application flow.
  router.post(
    '/',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_WRITE),
    validateBody(memberAdminCreateSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await createMemberAsBoard(ctx, req.body));
    }),
  );

  router.get(
    '/me',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await getMember(ctx, session.memberId));
    }),
  );

  router.patch(
    '/me',
    requireAuth(),
    validateBody(memberSelfEditableSchema.partial()),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await updateOwnProfile(ctx, session.memberId, req.body));
    }),
  );

  // Bulk actions over ids, a filter or a saved filter. Per-action permissions are
  // enforced in the service; the response reports what was changed and skipped.
  router.post(
    '/bulk',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateBody(bulkRequestSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json(await runBulkAction(ctx, req.body));
    }),
  );

  // --- Own consents and resignation (declared before `/:id`) ---------------------

  router.get(
    '/me/consents',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await getConsentOverview(ctx, session.memberId));
    }),
  );

  router.post(
    '/me/consents',
    requireAuth(),
    validateBody(giveConsentSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.status(201).json(await giveOwnConsent(ctx, session.memberId, req.body));
    }),
  );

  router.post(
    '/me/consents/:purpose/withdraw',
    requireAuth(),
    validateParams(z.object({ purpose: consentPurposeSchema })),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await withdrawOwnConsent(ctx, session.memberId, req.params.purpose!));
    }),
  );

  router.get(
    '/me/resignation',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json({ resignation: await getOwnResignation(ctx, session.memberId) });
    }),
  );

  router.post(
    '/me/resignation',
    requireAuth(),
    validateBody(createResignationSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.status(201).json(await requestResignation(ctx, session.memberId, req.body));
    }),
  );

  router.delete(
    '/me/resignation',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await withdrawOwnResignation(ctx, session.memberId));
    }),
  );

  router.get(
    '/:id/consents',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json(await getConsentOverview(ctx, req.params.id!));
    }),
  );

  router.get(
    '/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      // Authorization lives in the service: a member may read themselves.
      res.json(await getMember(ctx, req.params.id!));
    }),
  );

  router.patch(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_WRITE),
    validateParams(idParamSchema),
    validateBody(memberAdminEditableSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json(await updateMemberAsBoard(ctx, req.params.id!, req.body));
    }),
  );

  router.post(
    '/:id/memberships',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERSHIPS_MANAGE),
    validateParams(idParamSchema),
    validateBody(startMembershipSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await assignMembership(ctx, req.params.id!, req.body));
    }),
  );

  router.get(
    '/:id/status-history',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_READ),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json({ items: await listStatusHistory(ctx, req.params.id!) });
    }),
  );

  router.get(
    '/:id/notes',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_WRITE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json({ items: await listNotes(ctx, req.params.id!) });
    }),
  );

  router.post(
    '/:id/notes',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_WRITE),
    validateParams(idParamSchema),
    validateBody(createMemberNoteSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await addNote(ctx, req.params.id!, req.body));
    }),
  );

  router.delete(
    '/:id/notes/:noteId',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_WRITE),
    validateParams(z.object({ id: idParamSchema.shape.id, noteId: idParamSchema.shape.id })),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await deleteNote(ctx, req.params.id!, req.params.noteId!);
      res.status(204).end();
    }),
  );

  // Soft delete into the trash; reversible. DELETE below is GDPR erasure.
  router.post(
    '/:id/trash',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_DELETE),
    validateParams(idParamSchema),
    validateBody(memberTrashSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await trashMember(ctx, req.params.id!, req.body.reason);
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/restore',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_DELETE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await restoreMember(ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/decision',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    validateParams(idParamSchema),
    validateBody(approveMemberSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await decideApplication(ctx, req.params.id!, req.body);
      res.status(204).end();
    }),
  );

  router.get(
    '/:id/verifications',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.json({ items: await listVerifications(ctx, req.params.id!) });
    }),
  );

  router.post(
    '/:id/verifications',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_APPROVE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      res.status(201).json(await triggerVerification(ctx, req.params.id!));
    }),
  );

  // Erasure, not deletion: financial history has a statutory retention period.
  router.delete(
    '/:id',
    requireAuth(),
    requirePermission(PERMISSIONS.MEMBERS_DELETE),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      await anonymiseMember(ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}

/**
 * `/api/signup-payment/:token`: the applicant's own view of the iDEAL payment
 * made on the sign-up form (no session; the token is the capability).
 */
export function signupPaymentRoutes(): Router {
  const router = Router();
  router.use(rateLimit({ name: 'signup-payment', limit: 60, windowSeconds: 60 }));

  router.get(
    '/:token',
    validateParams(signupPaymentTokenParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getSignupPaymentInfo(tenantOf(req), req.params.token!));
    }),
  );
  router.post(
    '/:token/retry',
    validateParams(signupPaymentTokenParamSchema),
    handler(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(await retrySignupPayment(tenantOf(req), req.params.token!));
    }),
  );
  return router;
}
