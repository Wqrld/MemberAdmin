import {
  MODULE_KEYS,
  PERMISSIONS,
  moduleConflicts,
  resolveModules,
  type ModuleKey,
  type ModuleSet,
  type ModulesView,
  type UpdateModulesInput,
} from '@memberadmin/contracts';
import { Prisma, systemClient, withSystemTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext, TenantContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { recordAudit } from './audit-service';

/**
 * The association's optional modules. `tenants` is the tenant boundary itself
 * (no RLS), so this reads through the system client; it is one indexed row.
 */
export async function loadModules(tenantId: string): Promise<ModuleSet> {
  const tenant = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { modules: true },
  });
  return resolveModules(tenant?.modules ?? null);
}

/**
 * The effective set for a request or job. The resolved tenant context carries
 * it (cached with the hostname); contexts built by hand in workers do not, so
 * those fall back to one query.
 */
export async function modulesOf(tenant: Pick<TenantContext, 'id' | 'modules'>): Promise<ModuleSet> {
  return tenant.modules ?? loadModules(tenant.id);
}

export async function isModuleEnabled(
  tenant: Pick<TenantContext, 'id' | 'modules'>,
  key: ModuleKey,
): Promise<boolean> {
  return (await modulesOf(tenant))[key];
}

/** Error for a route or action whose module is off: a 404, as if the feature did not exist. */
export class ModuleDisabledError extends NotFoundError {
  constructor(readonly module: ModuleKey) {
    super('Feature', 'module_disabled');
  }
}

export async function assertModule(
  tenant: Pick<TenantContext, 'id' | 'modules'>,
  key: ModuleKey,
): Promise<void> {
  if (!(await isModuleEnabled(tenant, key))) throw new ModuleDisabledError(key);
}

export async function getModulesView(ctx: ServiceContext): Promise<ModulesView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  return { modules: await loadModules(ctx.tenant.id) };
}

/**
 * Stores the complete set, so later changes to a module's default never flip
 * it for an association that already chose. Refuses a set where a module is on
 * without its prerequisite, rather than silently switching things off.
 */
export async function updateModules(
  ctx: ServiceContext,
  input: UpdateModulesInput,
): Promise<ModulesView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const next = { ...input.modules };

  const conflicts = moduleConflicts(next);
  if (conflicts.length > 0) {
    throw new ValidationError(
      'Some modules need another module to be switched on',
      conflicts.map((c) => ({
        path: `modules.${c.key}`,
        message: `requires:${c.missing.join(',')}`,
      })),
    );
  }

  await withSystemTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.tenant.findUnique({
      where: { id: ctx.tenant.id },
      select: { modules: true, domains: { select: { hostname: true } } },
    });
    if (!row) throw new NotFoundError('Association');
    const before = resolveModules(row.modules);
    const changed = MODULE_KEYS.filter((k) => before[k] !== next[k]);
    if (changed.length === 0) return;

    await uow.tx.tenant.update({
      where: { id: ctx.tenant.id },
      data: { modules: next as Prisma.InputJsonValue },
    });
    await recordAudit(uow, ctx, {
      action: 'tenant.modules_updated',
      entityType: 'Tenant',
      entityId: ctx.tenant.id,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, next[k]])),
    });
    // The resolved tenant context (which the route guard reads) is cached per hostname.
    const hostnames = row.domains.map((d) => d.hostname);
    uow.afterCommit(() => invalidateTenantCache(hostnames));
  });

  return { modules: resolveModules(next) };
}
