import {
  FEATURES,
  MODULES,
  isReleaseKey,
  resolveFeatures,
  resolveModules,
  visibleFeatures,
  visibleModules,
  type FeatureKey,
  type ModuleKey,
} from '@memberadmin/contracts';
import { systemClient, withSystemTransaction } from '@memberadmin/database';
import { loadEnv } from '../config/env';
import { SYSTEM_ACTOR, type ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { recordAudit } from './audit-service';

/**
 * Operator side of production mode (docs/production-mode.md): which beta keys
 * an association is opted in for. Only the `tenant:beta` CLI calls this;
 * association admins cannot change it and never see it.
 */

const tenantSelect = {
  id: true,
  slug: true,
  name: true,
  timezone: true,
  locale: true,
  currency: true,
  requiresApproval: true,
  modules: true,
  betaKeys: true,
  domains: { select: { hostname: true } },
} as const;

async function findTenant(slug: string) {
  const tenant = await systemClient().tenant.findUnique({ where: { slug }, select: tenantSelect });
  if (!tenant) throw new NotFoundError('Association');
  return tenant;
}

/** Adds or removes beta keys. Audited as `tenant.beta_changed`; the tenant cache is dropped at once. */
export async function changeTenantBetaKeys(
  slug: string,
  change: 'add' | 'remove',
  keys: string[],
  operator = 'operator',
): Promise<{ before: string[]; after: string[] }> {
  const unknown = keys.filter((key) => !isReleaseKey(key));
  if (keys.length === 0 || unknown.length > 0) {
    throw new ValidationError(
      keys.length === 0 ? 'Name at least one key' : `Unknown key: ${unknown.join(', ')}`,
    );
  }
  const tenant = await findTenant(slug);
  const before = [...tenant.betaKeys].sort();
  const after =
    change === 'add'
      ? [...new Set([...before, ...keys])].sort()
      : before.filter((key) => !keys.includes(key));
  if (after.join(',') === before.join(',')) return { before, after };

  const { domains: _domains, modules: _modules, betaKeys: _betaKeys, ...context } = tenant;
  const ctx: ServiceContext = {
    tenant: context,
    actor: { ...SYSTEM_ACTOR, label: operator },
    requestId: 'cli:tenant-beta',
  };
  await withSystemTransaction(tenant.id, async (uow) => {
    await uow.tx.tenant.update({ where: { id: tenant.id }, data: { betaKeys: after } });
    await recordAudit(uow, ctx, {
      action: 'tenant.beta_changed',
      entityType: 'Tenant',
      entityId: tenant.id,
      before: { betaKeys: before },
      after: { betaKeys: after },
    });
  });
  // The resolved context (modules, features) is cached per hostname, canonical one included.
  await invalidateTenantCache([
    ...tenant.domains.map((d) => d.hostname),
    `${tenant.slug}.${loadEnv().ROOT_DOMAIN}`,
  ]);
  return { before, after };
}

export interface TenantReleaseView {
  slug: string;
  betaKeys: string[];
  /** With production mode on, whatever this process runs with. Hidden keys are left out. */
  modules: Partial<Record<ModuleKey, boolean>>;
  features: Partial<Record<FeatureKey, boolean>>;
  /** Beta keys that do nothing yet, e.g. `ticketing` without `onlinePayments`. */
  ineffective: string[];
}

/** What the association gets in production: its effective modules and features. */
export async function describeTenantRelease(slug: string): Promise<TenantReleaseView> {
  const tenant = await findTenant(slug);
  const release = { productionMode: true, betaKeys: tenant.betaKeys };
  const modules = resolveModules(tenant.modules, release);
  const visible = visibleModules(modules, release);
  const features = visibleFeatures(resolveFeatures(modules, release), release);
  const ineffective = tenant.betaKeys.filter((key) => {
    const isModule = MODULES.some((m) => m.key === key);
    if (isModule) return !(key in visible);
    return FEATURES.some((f) => f.key === key) ? !(key in features) : true;
  });
  return {
    slug: tenant.slug,
    betaKeys: [...tenant.betaKeys].sort(),
    modules: visible,
    features,
    ineffective,
  };
}
