import {
  DEV_RELEASE,
  MODULE_KEYS,
  PERMISSIONS,
  availableModules,
  moduleConflicts,
  resolveFeatures,
  resolveModules,
  visibleModules,
  type FeatureKey,
  type FeatureSet,
  type ModuleKey,
  type ModuleSet,
  type ModulesView,
  type Release,
  type UpdateModulesInput,
} from '@memberadmin/contracts';
import { Prisma, systemClient, withSystemTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext, TenantContext } from '../context';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { releaseFor } from '../tenancy/release';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { recordAudit } from './audit-service';

/**
 * The association's optional modules. `tenants` is the tenant boundary itself
 * (no RLS), so this reads through the system client; it is one indexed row.
 * Production mode applies: a module the release hides counts as off.
 */
export async function loadModules(tenantId: string): Promise<ModuleSet> {
  const tenant = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { modules: true, betaKeys: true },
  });
  return resolveModules(tenant?.modules ?? null, releaseFor(tenant?.betaKeys));
}

/**
 * The release rules for an association. The resolved tenant context carries
 * its beta keys; contexts built by hand (workers) load them.
 */
export async function releaseOf(tenant: Pick<TenantContext, 'id' | 'betaKeys'>): Promise<Release> {
  if (tenant.betaKeys) return releaseFor(tenant.betaKeys);
  const row = await systemClient().tenant.findUnique({
    where: { id: tenant.id },
    select: { betaKeys: true },
  });
  return releaseFor(row?.betaKeys);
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

/** The release features that are on (contracts `features.ts`), like `modulesOf`. */
export async function featuresOf(
  tenant: Pick<TenantContext, 'id' | 'modules' | 'features' | 'betaKeys'>,
): Promise<FeatureSet> {
  if (tenant.features) return tenant.features;
  const [modules, release] = await Promise.all([modulesOf(tenant), releaseOf(tenant)]);
  return resolveFeatures(modules, release);
}

export async function isFeatureEnabled(
  tenant: Pick<TenantContext, 'id' | 'modules' | 'features' | 'betaKeys'>,
  key: FeatureKey,
): Promise<boolean> {
  return (await featuresOf(tenant))[key];
}

/** A feature that is off or hidden: 404, as if it did not exist. */
export class FeatureDisabledError extends NotFoundError {
  constructor(readonly feature: FeatureKey) {
    super('Feature', 'feature_disabled');
  }
}

export async function assertFeature(
  tenant: Pick<TenantContext, 'id' | 'modules' | 'features' | 'betaKeys'>,
  key: FeatureKey,
): Promise<void> {
  if (!(await isFeatureEnabled(tenant, key))) throw new FeatureDisabledError(key);
}

export async function getModulesView(ctx: ServiceContext): Promise<ModulesView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const row = await systemClient().tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: { modules: true, betaKeys: true },
  });
  const release = releaseFor(row?.betaKeys);
  // Only what the release shows: no "coming soon", hidden really means hidden.
  return { modules: visibleModules(resolveModules(row?.modules ?? null, release), release) };
}

/**
 * Stores the complete set, so later changes to a module's default never flip
 * it for an association that already chose. Refuses a set where a module is on
 * without its prerequisite, rather than silently switching things off.
 *
 * The request is merged into what is stored: the settings page only knows the
 * modules production mode shows, so a hidden module keeps its stored value
 * whatever is sent, and switching one on is refused (409 `module_unavailable`).
 */
export async function updateModules(
  ctx: ServiceContext,
  input: UpdateModulesInput,
): Promise<ModulesView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  return withSystemTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.tenant.findUnique({
      where: { id: ctx.tenant.id },
      select: { modules: true, betaKeys: true, domains: { select: { hostname: true } } },
    });
    if (!row) throw new NotFoundError('Association');
    const release = releaseFor(row.betaKeys);
    const available = new Set(availableModules(release));
    // What was chosen so far, before the release hides anything.
    const before = resolveModules(row.modules, DEV_RELEASE);

    const next = { ...before };
    for (const key of MODULE_KEYS) {
      const sent = input.modules[key];
      if (sent === undefined) continue;
      if (available.has(key)) next[key] = sent;
      else if (sent && !before[key]) {
        throw new ConflictError('module_unavailable', 'This module is not available');
      }
    }

    const conflicts = moduleConflicts(next).filter((c) => available.has(c.key));
    if (conflicts.length > 0) {
      throw new ValidationError(
        'Some modules need another module to be switched on',
        conflicts.map((c) => ({
          path: `modules.${c.key}`,
          message: `requires:${c.missing.join(',')}`,
        })),
      );
    }

    const view = { modules: visibleModules(resolveModules(next, release), release) };
    const changed = MODULE_KEYS.filter((k) => before[k] !== next[k]);
    if (changed.length === 0) return view;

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
    return view;
  });
}
