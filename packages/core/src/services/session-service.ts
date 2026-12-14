import type { SessionView } from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import type { ServiceContext } from '../context';
import { ForbiddenError, NotFoundError } from '../errors';
import { getRedis } from '../redis';
import { recordAudit } from './audit-service';
import { cacheKey } from './auth-service';

function ownMemberId(ctx: ServiceContext): string {
  if (ctx.actor.type !== 'MEMBER') throw new ForbiddenError('Sign in to manage your sessions');
  return ctx.actor.memberId;
}

/** Own sessions only: active, not revoked, newest activity first. */
export async function listOwnSessions(
  ctx: ServiceContext,
  currentSessionId: string,
): Promise<{ items: SessionView[] }> {
  const memberId = ownMemberId(ctx);
  const rows = await forTenant(ctx.tenant.id).session.findMany({
    where: { memberId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ lastActiveAt: 'desc' }, { id: 'asc' }],
  });
  return {
    items: rows.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      ipAddress: s.ipAddress,
      userAgent: s.userAgent,
      current: s.id === currentSessionId,
      mfaSatisfied: s.mfaSatisfiedAt !== null,
    })),
  };
}

async function revokeRows(
  ctx: ServiceContext,
  where: { memberId: string; id?: string | { not: string } },
  action: string,
): Promise<number> {
  const rows = await forTenant(ctx.tenant.id).session.findMany({
    where: { ...where, revokedAt: null },
    select: { id: true, tokenHash: true },
  });
  if (rows.length === 0) return 0;
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.session.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { revokedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action,
      entityType: 'Member',
      entityId: where.memberId,
      after: { sessions: rows.length },
    });
  });
  await getRedis().del(...rows.map((r) => cacheKey(ctx.tenant.id, r.tokenHash)));
  return rows.length;
}

export async function revokeOwnSession(ctx: ServiceContext, sessionId: string): Promise<void> {
  const memberId = ownMemberId(ctx);
  const count = await revokeRows(ctx, { memberId, id: sessionId }, 'auth.session_revoked');
  if (count === 0) throw new NotFoundError('Session');
}

/** "Sign out other devices": everything but the session making the call. */
export async function revokeOtherSessions(
  ctx: ServiceContext,
  currentSessionId: string,
): Promise<number> {
  const memberId = ownMemberId(ctx);
  return revokeRows(
    ctx,
    { memberId, id: { not: currentSessionId } },
    'auth.other_sessions_revoked',
  );
}
