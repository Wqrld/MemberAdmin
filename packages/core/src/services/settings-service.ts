import {
  PERMISSIONS,
  type TenantSettingsView,
  type UpdateBrandingInput,
  type UpdateTenantSettingsInput,
} from '@memberadmin/contracts';
import { systemClient, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { diffFields, recordAudit } from './audit-service';
import { updateTenantSettings } from './tenant-service';

/** Thin authorised wrapper: `updateTenantSettings` itself runs system-scoped for provisioning too. */
export async function updateSettings(
  ctx: ServiceContext,
  input: UpdateTenantSettingsInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await updateTenantSettings(ctx.tenant, ctx.actor.label, input);
}

export async function updateBranding(
  ctx: ServiceContext,
  input: UpdateBrandingInput,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    for (const fileId of [input.logoFileId, input.bannerFileId, input.faviconFileId]) {
      if (!fileId) continue;
      const file = await uow.tx.fileObject.findUnique({
        where: { tenantId_id: { tenantId: ctx.tenant.id, id: fileId } },
        select: { id: true },
      });
      if (!file)
        throw new ValidationError('Unknown file', [{ path: 'fileId', message: 'Unknown file' }]);
    }

    const before = await uow.tx.tenantBranding.findUnique({
      where: { tenantId: ctx.tenant.id },
      select: {
        primaryColor: true,
        secondaryColor: true,
        accentColor: true,
        logoFileId: true,
        bannerFileId: true,
        faviconFileId: true,
        welcomeText: true,
      },
    });

    await uow.tx.tenantBranding.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, ...input },
      update: input,
    });

    const changes = before ? diffFields(before, input) : { before: {}, after: input };
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'tenant.branding_updated',
        entityType: 'Tenant',
        entityId: ctx.tenant.id,
        before: changes.before,
        after: changes.after,
      });
    }
  });
}

/** Full settings for prefilling the settings form; `bootstrap` stays public and slim. */
export async function getSettings(ctx: ServiceContext): Promise<TenantSettingsView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  // `tenants` is the tenant boundary itself, not a tenant-owned table.
  const tenant = await systemClient().tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: {
      slug: true,
      name: true,
      legalName: true,
      contactEmail: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
      passwordLoginEnabled: true,
    },
  });
  if (!tenant) throw new NotFoundError('Association');
  return tenant;
}
