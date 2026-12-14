import { API_KEY_ROLE_EXCLUDED, type Permission } from '@memberadmin/contracts';
import {
  ANONYMOUS_ACTOR,
  ForbiddenError,
  UnauthorizedError,
  authenticateSession,
  can,
  hashToken,
  loadEnv,
  touchSession,
  type Actor,
  type ServiceContext,
} from '@memberadmin/core';
import { forTenant } from '@memberadmin/database';
import type { RequestHandler } from 'express';
import { handler, tenantOf } from '../http/types';

/**
 * Attaches the session, if there is one, and builds the ServiceContext.
 *
 * Optional by design: many endpoints (public activities, the signup form, the
 * bootstrap payload) serve both anonymous and signed-in callers, and the
 * service layer decides what each may see.
 */
export function loadSession(): RequestHandler {
  return handler(async (req, _res, next) => {
    const tenant = tenantOf(req);
    const token = req.cookies?.[loadEnv().SESSION_COOKIE_NAME];

    if (typeof token === 'string' && token.length > 0) {
      const session = await authenticateSession(tenant, token);
      if (session) {
        req.session = session;
        // Keep "last active" roughly current without blocking the response.
        void touchSession(tenant.id, session.sessionId);
      }
    }

    req.ctx = {
      tenant,
      actor: toActor(req),
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    } satisfies ServiceContext;

    next();
  });
}

function toActor(req: Express.Request): Actor {
  if (req.session) {
    return {
      type: 'MEMBER',
      memberId: req.session.memberId,
      label: req.session.displayName,
      roles: req.session.roles,
      permissions: req.session.permissions,
      sessionId: req.session.sessionId,
    };
  }
  return ANONYMOUS_ACTOR;
}

export function requireAuth(): RequestHandler {
  return (req, _res, next) => {
    if (!req.session) {
      next(new UnauthorizedError('Please sign in to continue'));
      return;
    }
    if (req.session.mfaEnabled && !req.session.mfaSatisfied) {
      next(new ForbiddenError('Two-factor authentication required', 'mfa_required'));
      return;
    }
    next();
  };
}

/**
 * Like `requireAuth`, but admits a half-open session. The only routes behind
 * this are the ones that close that gate: verifying a TOTP code or a recovery
 * code, and signing out.
 */
export function requireSession(): RequestHandler {
  return (req, _res, next) => {
    if (!req.session) {
      next(new UnauthorizedError('Please sign in to continue'));
      return;
    }
    next();
  };
}

/**
 * Fast fail for the common case. The authoritative check still happens in the
 * service, so a route that forgets this middleware is a performance bug, not a
 * security hole.
 */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.ctx || !can(req.ctx.actor, permission)) {
      next(new ForbiddenError(`Missing permission: ${permission}`, 'missing_permission'));
      return;
    }
    next();
  };
}

/** Like `requirePermission`, but any one of the permissions is enough. */
export function requireAnyPermission(permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.ctx || !permissions.some((permission) => can(req.ctx!.actor, permission))) {
      next(
        new ForbiddenError(`Missing permission: ${permissions.join(' or ')}`, 'missing_permission'),
      );
      return;
    }
    next();
  };
}

/**
 * Authentication for the public `/api/v1` surface. API keys are per
 * association, so the key must belong to the tenant the hostname resolved to.
 */
export function requireApiKey(): RequestHandler {
  return handler(async (req, _res, next) => {
    const tenant = tenantOf(req);
    const header = req.header('authorization') ?? '';
    const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!presented) throw new UnauthorizedError('API key required', 'api_key_required');

    const key = await forTenant(tenant.id).apiKey.findFirst({
      where: { keyHash: hashToken(presented), revokedAt: null },
      select: {
        id: true,
        name: true,
        scopes: true,
        expiresAt: true,
        rateLimitPerHour: true,
        roleId: true,
        membershipTierIds: true,
        apiVersion: true,
      },
    });
    if (!key || (key.expiresAt && key.expiresAt < new Date())) {
      throw new UnauthorizedError('Invalid API key', 'invalid_api_key');
    }

    // A role-bound key acts with the role's permissions on top of its scopes.
    // A role that has since been deleted contributes nothing (fail closed).
    const permissions = new Set<Permission>(key.scopes as Permission[]);
    if (key.roleId) {
      const role = await forTenant(tenant.id).role.findFirst({
        where: { id: key.roleId },
        select: { permissions: true },
      });
      for (const permission of (role?.permissions ?? []) as Permission[]) {
        if (!API_KEY_ROLE_EXCLUDED.includes(permission)) permissions.add(permission);
      }
    }

    req.apiKeyId = key.id;
    req.apiKeyRateLimit = key.rateLimitPerHour;
    req.apiKeyPinnedVersion = key.apiVersion;
    req.ctx = {
      tenant,
      actor: {
        type: 'API_KEY',
        apiKeyId: key.id,
        label: `api-key: ${key.name}`,
        permissions: [...permissions],
        membershipTierIds: key.membershipTierIds,
      },
      requestId: req.requestId,
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    };

    // Best effort; a failed bookkeeping write must not reject a valid request.
    void forTenant(tenant.id)
      .apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);

    next();
  });
}
