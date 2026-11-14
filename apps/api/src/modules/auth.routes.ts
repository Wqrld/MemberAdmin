import {
  confirmTotpSchema,
  disableTotpSchema,
  idParamSchema,
  enrollTotpSchema,
  passwordLoginSchema,
  redeemLoginTokenSchema,
  requestLoginLinkSchema,
  requestPasswordResetSchema,
  resetPasswordSchema,
  setPasswordSchema,
  useRecoveryCodeSchema,
  verifyTotpSchema,
} from '@memberadmin/contracts';
import {
  confirmTotp,
  disableMfa,
  enrollTotp,
  listOwnSessions,
  loadEnv,
  loginWithPassword,
  revokeOtherSessions,
  revokeOwnSession,
  redeemLoginToken,
  requestLoginLink,
  requestPasswordReset,
  resetPassword,
  changeOwnPassword,
  revokeSession,
  toCurrentUser,
  useRecoveryCode,
  verifyTotp,
} from '@memberadmin/core';
import { Router, type CookieOptions, type Request, type Response } from 'express';
import { handler, requireContext, tenantOf } from '../http/types';
import { requireAuth, requireSession } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';

/**
 * Session cookie.
 *
 * httpOnly so script cannot read it, `sameSite=lax` so it survives the redirect
 * back from a magic link and from Mollie while still blocking cross-site POSTs,
 * and `secure` everywhere except local http development.
 */
function sessionCookieOptions(): CookieOptions {
  const env = loadEnv();
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProduction,
    path: '/',
    maxAge: env.SESSION_TTL_HOURS * 3_600_000,
  };
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(loadEnv().SESSION_COOKIE_NAME, token, sessionCookieOptions());
}

/** Per signed-in member, so one account cannot be brute-forced from many addresses. */
const memberKey = (req: Request) => `${req.tenant?.id}:${req.session?.memberId ?? req.ip}`;

export function authRoutes(): Router {
  const router = Router();

  // Sending mail on an unauthenticated endpoint: rate limited per address as
  // well as per IP, so one address cannot be mail-bombed from many hosts.
  router.post(
    '/login/link',
    rateLimit({ name: 'login-link-ip', limit: 10, windowSeconds: 900 }),
    validateBody(requestLoginLinkSchema),
    rateLimit({
      name: 'login-link-email',
      limit: 5,
      windowSeconds: 900,
      key: (req) => `${req.tenant?.id}:${String((req.body as { email: string }).email)}`,
    }),
    handler(async (req, res) => {
      const { ctx } = { ctx: req.ctx! };
      await requestLoginLink(ctx, req.body, {
        ipAddress: req.ip,
        userAgent: req.header('user-agent'),
      });
      // Always 202: the response must not reveal whether the address is known.
      res.status(202).json({ status: 'sent' });
    }),
  );

  router.post(
    '/login/token',
    rateLimit({ name: 'login-token', limit: 20, windowSeconds: 900 }),
    validateBody(redeemLoginTokenSchema),
    handler(async (req, res) => {
      const result = await redeemLoginToken(req.ctx!, req.body.token, {
        ipAddress: req.ip,
        userAgent: req.header('user-agent'),
      });
      setSessionCookie(res, result.sessionToken);
      res.json({ memberId: result.memberId, redirectTo: result.redirectTo });
    }),
  );

  router.post(
    '/login/password',
    rateLimit({ name: 'login-password', limit: 20, windowSeconds: 900 }),
    validateBody(passwordLoginSchema),
    handler(async (req, res) => {
      const result = await loginWithPassword(req.ctx!, req.body, {
        ipAddress: req.ip,
        userAgent: req.header('user-agent'),
      });
      setSessionCookie(res, result.sessionToken);
      res.json({ memberId: result.memberId });
    }),
  );

  // requireSession, not requireAuth: a half-open MFA session gets `mfaSatisfied: false`
  // and an empty permission list instead of 403, so the SPA can show the code prompt.
  router.get(
    '/me',
    requireSession(),
    handler(async (req, res) => {
      const { session } = requireContext(req);
      res.json({ user: toCurrentUser(session, tenantOf(req).locale), tenant: tenantOf(req) });
    }),
  );

  router.get(
    '/sessions',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json(await listOwnSessions(ctx, session.sessionId));
    }),
  );

  router.post(
    '/sessions/revoke-others',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.json({ revoked: await revokeOtherSessions(ctx, session.sessionId) });
    }),
  );

  router.delete(
    '/sessions/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await revokeOwnSession(ctx, req.params.id!);
      if (req.params.id === session.sessionId) {
        res.clearCookie(loadEnv().SESSION_COOKIE_NAME, {
          ...sessionCookieOptions(),
          maxAge: undefined,
        });
      }
      res.status(204).end();
    }),
  );

  router.post(
    '/password',
    requireAuth(),
    // The current password is verified here, so guess attempts are throttled per member.
    rateLimit({ name: 'password-change', limit: 10, windowSeconds: 900, key: memberKey }),
    validateBody(setPasswordSchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      // Other devices are signed out; this session keeps its cookie.
      await changeOwnPassword(ctx, req.body);
      res.status(204).end();
    }),
  );

  router.post(
    '/password-reset/request',
    rateLimit({ name: 'password-reset-ip', limit: 10, windowSeconds: 900 }),
    validateBody(requestPasswordResetSchema),
    handler(async (req, res) => {
      await requestPasswordReset(req.ctx!, req.body);
      // Always 202: the response must not reveal whether the address is known.
      res.status(202).json({ status: 'sent' });
    }),
  );

  router.post(
    '/password-reset/redeem',
    rateLimit({ name: 'password-reset-redeem', limit: 20, windowSeconds: 900 }),
    validateBody(resetPasswordSchema),
    handler(async (req, res) => {
      await resetPassword(req.ctx!, req.body);
      res.status(204).end();
    }),
  );

  router.post(
    '/mfa/enroll',
    requireAuth(),
    rateLimit({ name: 'mfa-enroll', limit: 10, windowSeconds: 900, key: memberKey }),
    validateBody(enrollTotpSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      res.status(201).json(await enrollTotp(ctx, session.memberId, req.body));
    }),
  );

  router.post(
    '/mfa/confirm',
    requireAuth(),
    validateBody(confirmTotpSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await confirmTotp(ctx, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  router.post(
    '/mfa/verify',
    requireSession(),
    rateLimit({ name: 'mfa-verify', limit: 10, windowSeconds: 900, key: memberKey }),
    validateBody(verifyTotpSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await verifyTotp(ctx, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  router.post(
    '/mfa/recovery',
    requireSession(),
    rateLimit({ name: 'mfa-recovery', limit: 10, windowSeconds: 900, key: memberKey }),
    validateBody(useRecoveryCodeSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await useRecoveryCode(ctx, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  router.delete(
    '/mfa',
    requireAuth(),
    rateLimit({ name: 'mfa-disable', limit: 10, windowSeconds: 900, key: memberKey }),
    validateBody(disableTotpSchema),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await disableMfa(ctx, session.memberId, req.body);
      res.status(204).end();
    }),
  );

  router.post(
    '/logout',
    requireAuth(),
    handler(async (req, res) => {
      const { ctx, session } = requireContext(req);
      await revokeSession(ctx, session.sessionId, req.cookies?.[loadEnv().SESSION_COOKIE_NAME]);
      res.clearCookie(loadEnv().SESSION_COOKIE_NAME, {
        ...sessionCookieOptions(),
        maxAge: undefined,
      });
      res.status(204).end();
    }),
  );

  return router;
}
