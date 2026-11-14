import { isDemoTenant } from '../demo/guard';
import { PERMISSIONS } from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv } from '../config/env';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { ports } from '../ports';
import { enqueue } from '../queue/queues';
import { decryptSecret } from '../security/crypto';
import { recordAudit } from './audit-service';

const verificationSelect = {
  id: true,
  provider: true,
  status: true,
  evidence: true,
  failureReason: true,
  checkedAt: true,
  expiresAt: true,
  createdAt: true,
} satisfies Prisma.StudentVerificationSelect;

export type VerificationRecord = Prisma.StudentVerificationGetPayload<{
  select: typeof verificationSelect;
}>;

/** Gates student-rate admission, so the same permission that approves members triggers it. */
export async function triggerVerification(
  ctx: ServiceContext,
  memberId: string,
): Promise<VerificationRecord> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findUnique({
      where: { id: memberId },
      select: { id: true },
    });
    if (!member) throw new NotFoundError('Member');

    const integration = await uow.tx.tenantIntegration.findFirst({
      where: { kind: { in: ['LDAP', 'HTTP'] }, enabled: true },
      select: { id: true, kind: true },
    });
    if (!integration)
      throw new ConflictError(
        'verification.not_configured',
        'No verification integration is enabled',
      );

    const verification = await uow.tx.studentVerification.create({
      data: { tenantId: ctx.tenant.id, memberId, provider: integration.kind, status: 'PENDING' },
      select: verificationSelect,
    });

    uow.afterCommit(() => enqueue('verification', { tenantId: ctx.tenant.id, memberId }));
    await recordAudit(uow, ctx, {
      action: 'verification.triggered',
      entityType: 'Member',
      entityId: memberId,
    });
    return verification;
  });
}

export async function listVerifications(
  ctx: ServiceContext,
  memberId: string,
): Promise<VerificationRecord[]> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  return forTenant(ctx.tenant.id).studentVerification.findMany({
    where: { memberId },
    select: verificationSelect,
    orderBy: { createdAt: 'desc' },
  });
}

/** Runs the actual provider call; invoked by the worker so a slow LDAP/HTTP round trip never blocks a request. */
export async function runVerification(tenantId: string, memberId: string): Promise<void> {
  // Student-status checks call external endpoints configured by the tenant.
  if (await isDemoTenant(tenantId)) return;
  const db = forTenant(tenantId);
  const member = await db.member.findUnique({
    where: { id: memberId },
    select: { email: true, firstName: true, lastName: true, studentNumber: true },
  });
  if (!member) return;

  const integration = await db.tenantIntegration.findFirst({
    where: { kind: { in: ['LDAP', 'HTTP'] }, enabled: true },
  });
  if (!integration) return;

  const env = loadEnv();
  const secretsJson = integration.secretsEncrypted
    ? JSON.parse(decryptSecret(Buffer.from(integration.secretsEncrypted), env.ENCRYPTION_KEY))
    : {};

  const pending = await db.studentVerification.findFirst({
    where: { memberId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!pending) return;

  try {
    const result = await ports.verification().verify({
      studentNumber: member.studentNumber,
      email: member.email,
      firstName: member.firstName,
      lastName: member.lastName,
      config: integration.config as Record<string, unknown>,
      secrets: secretsJson as Record<string, string>,
    });

    await db.studentVerification.update({
      where: { id: pending.id },
      data: {
        status: result.verified ? 'VERIFIED' : 'FAILED',
        evidence: (result.evidence ?? null) as Prisma.InputJsonValue,
        failureReason: result.failureReason ?? null,
        checkedAt: new Date(),
        expiresAt: result.verified
          ? new Date(Date.now() + integration.validityDays * 86_400_000)
          : null,
      },
    });
  } catch (error) {
    await db.studentVerification.update({
      where: { id: pending.id },
      data: {
        status: 'FAILED',
        failureReason: error instanceof Error ? error.message : 'unknown',
        checkedAt: new Date(),
      },
    });
  }
}
