import {
  PERMISSIONS,
  PRIVACY_RESTRICTED_CODE,
  resolvePrivacyMode,
  type Permission,
  type PrivacyModeSetting,
  type PrivacyModeView,
  type UpdatePrivacyModeInput,
} from '@memberadmin/contracts';
import { Prisma, systemClient, withSystemTransaction } from '@memberadmin/database';
import { assertPermission, canAny } from '../authz';
import type { ServiceContext } from '../context';
import { ForbiddenError, ValidationError } from '../errors';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';

/**
 * Privacy mode (docs/privacy-mode.md). With it on, a member never learns
 * another member's identity or which committee, group or team someone is in,
 * unless a permission already makes them responsible for that data. Every
 * check lives here and is called from the services next to the data, so the
 * SPA, the public API and the workers behave the same.
 */

/**
 * The association's setting. `tenants` is the tenant boundary itself (no RLS),
 * so this reads through the system client: one primary-key lookup, not cached,
 * so a change is in force on the next request in every process.
 */
export async function loadPrivacyMode(tenantId: string): Promise<PrivacyModeSetting> {
  const row = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { privacyMode: true },
  });
  return resolvePrivacyMode(row?.privacyMode);
}

export async function isPrivacyModeOn(tenantId: string): Promise<boolean> {
  return (await loadPrivacyMode(tenantId)).enabled;
}

/** Permissions that make someone responsible for the member register. */
const SEE_MEMBERS: Permission[] = [PERMISSIONS.MEMBERS_READ];

/** Whether the caller may see other members regardless of privacy mode. */
export function canSeeMembers(ctx: ServiceContext, extra: Permission[] = []): boolean {
  return canAny(ctx.actor, [...SEE_MEMBERS, ...extra]);
}

/**
 * True when privacy mode is on and the caller holds none of the permissions
 * that see members (`members:read` plus `extra`). Callers add their own
 * relationship checks (seat holder, team staff) on top.
 */
export async function privacyRestricts(
  ctx: ServiceContext,
  extra: Permission[] = [],
): Promise<boolean> {
  if (canSeeMembers(ctx, extra)) return false;
  return isPrivacyModeOn(ctx.tenant.id);
}

export function privacyRestrictedError(what: string): ForbiddenError {
  return new ForbiddenError(
    `${what} is only available to the board while privacy mode is on`,
    PRIVACY_RESTRICTED_CODE,
  );
}

// --- settings -------------------------------------------------------------------

async function view(setting: PrivacyModeSetting, tenantId: string): Promise<PrivacyModeView> {
  let changedByName: string | null = null;
  if (setting.changedById) {
    const member = await systemClient().member.findFirst({
      where: { id: setting.changedById, tenantId },
      select: { firstName: true, preferredName: true, namePrefix: true, lastName: true },
    });
    changedByName = member ? displayName(member) : null;
  }
  return {
    enabled: setting.enabled,
    strictConsent: setting.strictConsent,
    changedAt: setting.changedAt,
    changedByName,
  };
}

export async function getPrivacyModeView(ctx: ServiceContext): Promise<PrivacyModeView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  return view(await loadPrivacyMode(ctx.tenant.id), ctx.tenant.id);
}

export async function updatePrivacyMode(
  ctx: ServiceContext,
  input: UpdatePrivacyModeInput,
): Promise<PrivacyModeView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  const next = await withSystemTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.tenant.findUnique({
      where: { id: ctx.tenant.id },
      select: { privacyMode: true },
    });
    const before = resolvePrivacyMode(row?.privacyMode);
    const toggled = before.enabled !== input.enabled;
    if (toggled && input.confirm !== true) {
      throw new ValidationError('Confirm the change to privacy mode', [
        { path: 'confirm', message: 'privacy_mode.confirmation_required' },
      ]);
    }
    const strictConsent =
      input.strictConsent ?? (toggled ? input.enabled : before.strictConsent);
    if (!toggled && strictConsent === before.strictConsent) return before;

    const after: PrivacyModeSetting = {
      enabled: input.enabled,
      strictConsent,
      changedAt: new Date().toISOString(),
      changedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
    };
    await uow.tx.tenant.update({
      where: { id: ctx.tenant.id },
      data: { privacyMode: after as unknown as Prisma.InputJsonValue },
    });
    await recordAudit(uow, ctx, {
      action: 'tenant.privacy_mode_updated',
      entityType: 'Tenant',
      entityId: ctx.tenant.id,
      before: { enabled: before.enabled, strictConsent: before.strictConsent },
      after: { enabled: after.enabled, strictConsent: after.strictConsent },
    });
    return after;
  });

  return view(next, ctx.tenant.id);
}
