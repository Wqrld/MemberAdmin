import type { RequestPasswordResetInput, ResetPasswordInput } from '@memberadmin/contracts';
import { withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import type { ServiceContext } from '../context';
import { UnauthorizedError } from '../errors';
import { logger } from '../observability/logger';
import { generateToken, hashToken } from '../security/crypto';
import { assertPasswordLoginEnabled, revokeAllSessions, setPassword } from './auth-service';
import { queueEmail } from './mailer';

const RESET_TOKEN_TTL_MINUTES = 30;

/**
 * Always resolves successfully, whether or not the address belongs to a
 * member — same non-enumeration rule as `requestLoginLink`.
 */
export async function requestPasswordReset(
  ctx: ServiceContext,
  input: RequestPasswordResetInput,
): Promise<void> {
  await assertPasswordLoginEnabled(ctx.tenant.id);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: input.email } },
      select: { id: true, firstName: true, email: true, status: true, deletedAt: true },
    });

    if (!member || member.deletedAt || member.status === 'BLOCKED') {
      logger.info(
        { tenantId: ctx.tenant.id },
        'password reset requested for unknown or blocked member',
      );
      return;
    }

    const token = generateToken();
    await uow.tx.authToken.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId: member.id,
        purpose: 'PASSWORD_RESET',
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60_000),
        redirectTo: input.redirectTo ?? null,
      },
    });

    await queueEmail(uow, ctx, {
      template: 'auth.password-reset',
      toEmail: member.email,
      memberId: member.id,
      vars: {
        firstName: member.firstName,
        url: tenantUrl(loadEnv(), ctx.tenant, `/auth/reset-password?token=${token}`),
      },
    });
  });
}

/** Redeems the reset token, sets the new password, and revokes every other session. */
export async function resetPassword(ctx: ServiceContext, input: ResetPasswordInput): Promise<void> {
  await assertPasswordLoginEnabled(ctx.tenant.id);
  const memberId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const record = await uow.tx.authToken.findUnique({
      where: { tokenHash: hashToken(input.token) },
      select: {
        id: true,
        memberId: true,
        purpose: true,
        expiresAt: true,
        consumedAt: true,
        member: { select: { status: true, deletedAt: true } },
      },
    });
    if (
      !record ||
      record.purpose !== 'PASSWORD_RESET' ||
      record.consumedAt ||
      record.expiresAt < new Date() ||
      record.member.deletedAt ||
      record.member.status === 'BLOCKED'
    ) {
      throw new UnauthorizedError('This reset link is no longer valid', 'invalid_token');
    }

    await uow.tx.authToken.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
    return record.memberId;
  });

  await setPassword(ctx, memberId, input.newPassword);
  await revokeAllSessions(ctx, memberId);
}
