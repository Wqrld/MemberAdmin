import type { CurrentUser, Permission } from '@memberadmin/contracts';
import {
  forTenant,
  systemClient,
  withTenantTransaction,
  type UnitOfWork,
} from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext, TenantContext } from '../context';
import { ForbiddenError, UnauthorizedError } from '../errors';
import { logger } from '../observability/logger';
import { getRedis } from '../redis';
import { generateToken, hashToken, hashPassword, verifyPassword } from '../security/crypto';
import { recordAudit } from './audit-service';
import { queueEmail } from './mailer';
import { revokeOtherSessions } from './session-service';

const LOGIN_TOKEN_TTL_MINUTES = 15;
const MAX_PASSWORD_ATTEMPTS = 10;
const LOCKOUT_MINUTES = 15;
/**
 * Session lookups hit Redis first. The short TTL bounds how long a revoked
 * session or a changed role can linger: a minute, not a fortnight.
 */
const SESSION_CACHE_SECONDS = 60;

export interface RequestMeta {
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

export interface AuthenticatedSession {
  sessionId: string;
  memberId: string;
  tenantId: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  status: string;
  roles: string[];
  permissions: Permission[];
  mfaEnabled: boolean;
  mfaSatisfied: boolean;
  /** Member's preferred locale; null means follow the association. */
  locale?: string | null;
  expiresAt: Date;
}

// --- Passwordless -----------------------------------------------------------

/**
 * Issues a magic link.
 *
 * Always resolves successfully, whether or not the address belongs to a
 * member: the response must not tell an anonymous caller who is a member of
 * which association. Abuse is handled by the rate limiter in front of it.
 */
export async function requestLoginLink(
  ctx: ServiceContext,
  input: { email: string; redirectTo?: string | undefined },
  meta: RequestMeta = {},
): Promise<void> {
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: input.email } },
      select: { id: true, firstName: true, email: true, status: true, deletedAt: true },
    });

    if (!member || member.deletedAt || member.status === 'BLOCKED') {
      logger.info(
        { tenantId: ctx.tenant.id },
        'login link requested for unknown or blocked member',
      );
      return;
    }

    const token = generateToken();
    await uow.tx.authToken.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId: member.id,
        purpose: 'LOGIN',
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + LOGIN_TOKEN_TTL_MINUTES * 60_000),
        redirectTo: input.redirectTo ?? null,
        requestIp: meta.ipAddress ?? null,
      },
    });

    await queueEmail(uow, ctx, {
      template: 'auth.login-link',
      toEmail: member.email,
      memberId: member.id,
      vars: {
        firstName: member.firstName,
        expiresInMinutes: LOGIN_TOKEN_TTL_MINUTES,
        url: tenantUrl(loadEnv(), ctx.tenant, `/auth/callback?token=${token}`),
      },
    });
  });
}

/** Redeems a magic link and starts a session. Tokens are strictly single use. */
export async function redeemLoginToken(
  ctx: ServiceContext,
  token: string,
  meta: RequestMeta = {},
): Promise<{ sessionToken: string; redirectTo: string | null; memberId: string }> {
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const record = await uow.tx.authToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        memberId: true,
        purpose: true,
        expiresAt: true,
        consumedAt: true,
        redirectTo: true,
        member: { select: { status: true, deletedAt: true, emailVerifiedAt: true } },
      },
    });

    if (
      !record ||
      record.purpose !== 'LOGIN' ||
      record.consumedAt ||
      record.expiresAt < new Date()
    ) {
      throw new UnauthorizedError('This sign-in link is no longer valid', 'invalid_token');
    }
    assertCanSignIn(record.member.status, record.member.deletedAt);

    // Consuming and creating the session in one transaction is what makes the
    // link single-use even under a double click.
    await uow.tx.authToken.update({
      where: { id: record.id },
      data: { consumedAt: new Date() },
    });

    if (!record.member.emailVerifiedAt) {
      await uow.tx.member.update({
        where: { id: record.memberId },
        data: { emailVerifiedAt: new Date() },
      });
    }

    const sessionToken = await createSession(uow, ctx, record.memberId, meta);
    return { sessionToken, redirectTo: record.redirectTo, memberId: record.memberId };
  });
}

// --- Password ---------------------------------------------------------------

/**
 * Whether the association allows password sign-in. `tenants` is the tenant
 * boundary itself (no RLS), so this reads through the system client.
 */
export async function isPasswordLoginEnabled(tenantId: string): Promise<boolean> {
  const tenant = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { passwordLoginEnabled: true },
  });
  return tenant?.passwordLoginEnabled ?? true;
}

/**
 * Refuses every password flow (sign-in, reset, change) while the association
 * has passwords switched off. Not member-specific, so it reveals nothing about
 * which addresses exist.
 */
export async function assertPasswordLoginEnabled(tenantId: string): Promise<void> {
  if (!(await isPasswordLoginEnabled(tenantId))) {
    throw new ForbiddenError(
      'Signing in with a password is turned off; use a sign-in link',
      'password_login_disabled',
    );
  }
}

export async function loginWithPassword(
  ctx: ServiceContext,
  input: { email: string; password: string },
  meta: RequestMeta = {},
): Promise<{ sessionToken: string; memberId: string }> {
  await assertPasswordLoginEnabled(ctx.tenant.id);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: input.email } },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        credential: {
          select: { passwordHash: true, failedAttempts: true, lockedUntil: true },
        },
      },
    });

    const invalid = new UnauthorizedError('Email or password is incorrect', 'invalid_credentials');
    if (!member?.credential) {
      // Spend comparable time on the miss so the response cannot be used to
      // discover which addresses have a password set.
      await verifyPassword(input.password, await hashPassword('placeholder'));
      throw invalid;
    }

    const { credential } = member;
    if (credential.lockedUntil && credential.lockedUntil > new Date()) {
      throw new ForbiddenError('Too many attempts. Try again later.', 'account_locked');
    }

    if (!(await verifyPassword(input.password, credential.passwordHash))) {
      const attempts = credential.failedAttempts + 1;
      await uow.tx.memberCredential.update({
        where: { memberId: member.id },
        data: {
          failedAttempts: attempts,
          lockedUntil:
            attempts >= MAX_PASSWORD_ATTEMPTS
              ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
              : null,
        },
      });
      throw invalid;
    }

    assertCanSignIn(member.status, member.deletedAt);

    if (credential.failedAttempts > 0) {
      await uow.tx.memberCredential.update({
        where: { memberId: member.id },
        data: { failedAttempts: 0, lockedUntil: null },
      });
    }

    const sessionToken = await createSession(uow, ctx, member.id, meta);
    return { sessionToken, memberId: member.id };
  });
}

export async function setPassword(
  ctx: ServiceContext,
  memberId: string,
  newPassword: string,
): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.memberCredential.upsert({
      where: { memberId },
      create: { memberId, tenantId: ctx.tenant.id, passwordHash },
      update: { passwordHash, passwordUpdatedAt: new Date(), failedAttempts: 0, lockedUntil: null },
    });
    await recordAudit(uow, ctx, {
      action: 'auth.password_set',
      entityType: 'Member',
      entityId: memberId,
    });
  });
}

/**
 * Rule for a first password (member has none yet): the session must have been
 * authenticated within this window (session creation, or the MFA step if later).
 */
export const FRESH_AUTH_MINUTES = 15;

/**
 * Self-service password change (signed in).
 *
 * - Member already has a password: `currentPassword` is required and verified;
 *   failures count towards the same lockout as sign-in.
 * - Member never had one (magic-link only): no current password exists, so the
 *   session must be recently authenticated (see FRESH_AUTH_MINUTES); otherwise
 *   403 `recent_login_required` (sign in again, or use the email reset flow).
 * Afterwards every OTHER session of the member is revoked; this one stays.
 */
export async function changeOwnPassword(
  ctx: ServiceContext,
  input: { currentPassword?: string | undefined; newPassword: string },
): Promise<void> {
  if (ctx.actor.type !== 'MEMBER') throw new ForbiddenError('Sign in to change your password');
  await assertPasswordLoginEnabled(ctx.tenant.id);
  const { memberId, sessionId } = ctx.actor;

  let failure: Error | undefined;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const credential = await uow.tx.memberCredential.findUnique({
      where: { memberId },
      select: { passwordHash: true, failedAttempts: true, lockedUntil: true },
    });

    if (credential) {
      if (credential.lockedUntil && credential.lockedUntil > new Date()) {
        throw new ForbiddenError('Too many attempts. Try again later.', 'account_locked');
      }
      const ok =
        input.currentPassword !== undefined &&
        (await verifyPassword(input.currentPassword, credential.passwordHash));
      if (!ok) {
        const attempts = credential.failedAttempts + 1;
        // Commit the counter even though the request fails.
        await uow.tx.memberCredential.update({
          where: { memberId },
          data: {
            failedAttempts: attempts,
            lockedUntil:
              attempts >= MAX_PASSWORD_ATTEMPTS
                ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
                : null,
          },
        });
        failure = new UnauthorizedError(
          'Current password is incorrect',
          'invalid_current_password',
        );
        return;
      }
    } else {
      const session = await uow.tx.session.findFirst({
        where: { id: sessionId, memberId, revokedAt: null },
        select: { createdAt: true, mfaSatisfiedAt: true },
      });
      const authenticatedAt = Math.max(
        session?.createdAt.getTime() ?? 0,
        session?.mfaSatisfiedAt?.getTime() ?? 0,
      );
      if (Date.now() - authenticatedAt > FRESH_AUTH_MINUTES * 60_000) {
        throw new ForbiddenError(
          'Sign in again before setting a password',
          'recent_login_required',
        );
      }
    }

    await uow.tx.memberCredential.upsert({
      where: { memberId },
      create: {
        memberId,
        tenantId: ctx.tenant.id,
        passwordHash: await hashPassword(input.newPassword),
      },
      update: {
        passwordHash: await hashPassword(input.newPassword),
        passwordUpdatedAt: new Date(),
        failedAttempts: 0,
        lockedUntil: null,
      },
    });
    await recordAudit(uow, ctx, {
      action: credential ? 'auth.password_changed' : 'auth.password_set',
      entityType: 'Member',
      entityId: memberId,
    });
  });
  if (failure) throw failure;

  await revokeOtherSessions(ctx, sessionId);
}

// --- Sessions ---------------------------------------------------------------

export async function createSession(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  meta: RequestMeta = {},
): Promise<string> {
  const env = loadEnv();
  const token = generateToken();
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3_600_000);

  const mfa = await uow.tx.mfaCredential.count({
    where: { memberId, confirmedAt: { not: null } },
  });

  const session = await uow.tx.session.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId,
      tokenHash: hashToken(token),
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      expiresAt,
      // Without a second factor configured the session is fully authenticated
      // straight away; with one it stays half-open until the code is entered.
      mfaSatisfiedAt: mfa === 0 ? new Date() : null,
    },
    select: { id: true },
  });

  await uow.tx.member.update({ where: { id: memberId }, data: { lastSeenAt: new Date() } });

  await recordAudit(uow, ctx, {
    action: 'auth.session_created',
    entityType: 'Session',
    entityId: session.id,
    after: { memberId, ipAddress: meta.ipAddress ?? null },
  });

  return token;
}

export const cacheKey = (tenantId: string, tokenHash: string) => `session:${tenantId}:${tokenHash}`;

/**
 * Resolves a session cookie to an authenticated principal, including the
 * permissions its roles grant. Cached in Redis for a minute; the database stays
 * the source of truth.
 */
export async function authenticateSession(
  tenant: TenantContext,
  token: string,
): Promise<AuthenticatedSession | null> {
  const tokenHash = hashToken(token);
  const redis = getRedis();
  const key = cacheKey(tenant.id, tokenHash);

  const cached = await redis.get(key);
  if (cached) {
    const parsed = JSON.parse(cached) as AuthenticatedSession;
    const session = { ...parsed, expiresAt: new Date(parsed.expiresAt) };
    return session.expiresAt > new Date() ? session : null;
  }

  const db = forTenant(tenant.id);
  const record = await db.session.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      memberId: true,
      expiresAt: true,
      revokedAt: true,
      mfaSatisfiedAt: true,
      member: {
        select: {
          email: true,
          firstName: true,
          namePrefix: true,
          lastName: true,
          preferredName: true,
          status: true,
          locale: true,
          deletedAt: true,
          mfaCredentials: { where: { confirmedAt: { not: null } }, select: { id: true } },
          roles: {
            where: { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
            select: { role: { select: { key: true, permissions: true } } },
          },
        },
      },
    },
  });

  if (!record || record.revokedAt || record.expiresAt < new Date()) return null;
  const { member } = record;
  if (member.deletedAt || member.status === 'BLOCKED') return null;

  const permissions = [
    ...new Set(member.roles.flatMap((assignment) => assignment.role.permissions)),
  ] as Permission[];

  const session: AuthenticatedSession = {
    sessionId: record.id,
    memberId: record.memberId,
    tenantId: tenant.id,
    email: member.email,
    firstName: member.firstName,
    lastName: member.lastName,
    displayName: displayName(member),
    status: member.status,
    roles: member.roles.map((assignment) => assignment.role.key),
    permissions,
    mfaEnabled: member.mfaCredentials.length > 0,
    mfaSatisfied: record.mfaSatisfiedAt !== null,
    locale: member.locale,
    expiresAt: record.expiresAt,
  };

  await redis.set(key, JSON.stringify(session), 'EX', SESSION_CACHE_SECONDS);
  return session;
}

export async function touchSession(tenantId: string, sessionId: string): Promise<void> {
  // Fire and forget: a stale `lastActiveAt` is not worth failing a request for.
  await forTenant(tenantId)
    .session.update({ where: { id: sessionId }, data: { lastActiveAt: new Date() } })
    .catch((error: unknown) => logger.debug({ error }, 'failed to touch session'));
}

export async function revokeSession(
  ctx: ServiceContext,
  sessionId: string,
  token?: string,
): Promise<void> {
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.session.updateMany({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'auth.session_revoked',
      entityType: 'Session',
      entityId: sessionId,
    });
  });
  if (token) await getRedis().del(cacheKey(ctx.tenant.id, hashToken(token)));
}

/** Drops the cached session snapshots of a member so profile changes (locale) show up at once. */
export async function refreshSessionCache(ctx: ServiceContext, memberId: string): Promise<void> {
  const sessions = await forTenant(ctx.tenant.id).session.findMany({
    where: { memberId, revokedAt: null },
    select: { tokenHash: true },
  });
  if (sessions.length > 0) {
    await getRedis().del(...sessions.map((s) => cacheKey(ctx.tenant.id, s.tokenHash)));
  }
}

/** Used after a password change or when the board blocks a member. */
export async function revokeAllSessions(ctx: ServiceContext, memberId: string): Promise<void> {
  const sessions = await forTenant(ctx.tenant.id).session.findMany({
    where: { memberId, revokedAt: null },
    select: { tokenHash: true },
  });
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.session.updateMany({
      where: { memberId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'auth.all_sessions_revoked',
      entityType: 'Member',
      entityId: memberId,
    });
  });
  if (sessions.length > 0) {
    await getRedis().del(...sessions.map((s) => cacheKey(ctx.tenant.id, s.tokenHash)));
  }
}

export function toCurrentUser(session: AuthenticatedSession, tenantLocale = 'nl-NL'): CurrentUser {
  // A half-open session (password/link done, second factor pending) is identified
  // but holds no authority: no roles, no permissions until the code is entered.
  const halfOpen = session.mfaEnabled && !session.mfaSatisfied;
  return {
    memberId: session.memberId,
    tenantId: session.tenantId,
    email: session.email,
    firstName: session.firstName,
    lastName: session.lastName,
    displayName: session.displayName,
    status: session.status,
    roles: halfOpen ? [] : session.roles,
    permissions: halfOpen ? [] : session.permissions,
    mfaEnabled: session.mfaEnabled,
    mfaSatisfied: session.mfaSatisfied,
    locale: session.locale || tenantLocale,
  };
}

function assertCanSignIn(status: string, deletedAt: Date | null): void {
  if (deletedAt) throw new UnauthorizedError('This account no longer exists', 'account_removed');
  if (status === 'BLOCKED') {
    throw new ForbiddenError('This account has been blocked', 'account_blocked');
  }
  if (status === 'REJECTED') {
    throw new ForbiddenError('This application was not approved', 'application_rejected');
  }
}

export function displayName(member: {
  firstName: string;
  preferredName?: string | null;
  namePrefix?: string | null;
  lastName: string;
}): string {
  const first = member.preferredName?.trim() || member.firstName;
  return [first, member.namePrefix, member.lastName].filter(Boolean).join(' ');
}
