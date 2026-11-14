import {
  isModuleEnabled,
  logger,
  materialiseSeries,
  seriesNeedingMaterialisation,
  systemContext,
  type TenantContext,
} from '@memberadmin/core';
import { systemClient, withBypass } from '@memberadmin/database';

const tenantSelect = {
  id: true,
  slug: true,
  name: true,
  timezone: true,
  locale: true,
  currency: true,
  requiresApproval: true,
} as const;

async function activeTenants(): Promise<TenantContext[]> {
  return systemClient().tenant.findMany({
    where: { deletedAt: null, status: { in: ['TRIAL', 'ACTIVE'] } },
    select: tenantSelect,
  });
}

/**
 * Keeps every recurring series materialised out to the horizon. Runs across all
 * tenants because a series is a background concern with no request behind it.
 */
export async function materialiseAllSeries(): Promise<void> {
  for (const tenant of await activeTenants()) {
    if (!(await isModuleEnabled(tenant, 'activities'))) continue;
    const seriesIds = await seriesNeedingMaterialisation(tenant.id);
    const ctx = systemContext(tenant, 'scheduler:series');
    for (const seriesId of seriesIds) {
      try {
        await materialiseSeries(ctx, seriesId);
      } catch (error) {
        logger.error(
          { err: error, tenantId: tenant.id, seriesId },
          'series materialisation failed',
        );
      }
    }
  }
}

/**
 * Removes expired sessions and consumed tokens.
 *
 * Runs as raw SQL against all tenants at once: it is pure housekeeping with no
 * business rules, and doing it tenant by tenant would be thousands of
 * statements for no benefit.
 */
export async function purgeExpiredAuthState(): Promise<void> {
  const { sessions, tokens, idempotency } = await withBypass(async (tx) => {
    const sessions = await tx.$executeRaw`
      DELETE FROM sessions
      WHERE (expires_at < now() - interval '30 days')
         OR (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days')
    `;
    const tokens = await tx.$executeRaw`
      DELETE FROM auth_tokens
      WHERE expires_at < now() - interval '7 days'
    `;
    const idempotency = await tx.$executeRaw`
      DELETE FROM idempotency_keys WHERE expires_at < now()
    `;
    return { sessions, tokens, idempotency };
  });

  if (sessions + tokens + idempotency > 0) {
    logger.info({ sessions, tokens, idempotency }, 'purged expired auth state');
  }
}

/** Exports contain personal data; they expire on a short clock. */
export async function purgeExpiredExports(): Promise<void> {
  const removed = await withBypass(
    (tx) => tx.$executeRaw`
      UPDATE export_jobs SET status = 'FAILED', error = 'expired', file_id = NULL
      WHERE expires_at < now() AND status = 'COMPLETED'
    `,
  );
  if (removed > 0) logger.info({ removed }, 'expired export jobs cleared');
}
