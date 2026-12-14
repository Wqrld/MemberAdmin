import {
  DOMAIN_CHALLENGE_LABEL,
  DOMAIN_CHALLENGE_PREFIX,
  MAX_CUSTOM_DOMAINS,
  PERMISSIONS,
  type AddCustomDomainInput,
  type DomainFailureReason,
  type TenantDomainList,
  type TenantDomainView,
} from '@memberadmin/contracts';
import { Prisma, systemClient, withSystemTransaction } from '@memberadmin/database';
import { randomBytes } from 'node:crypto';
import { assertPermission } from '../authz';
import { loadEnv, type Env } from '../config/env';
import { systemContext, type ServiceContext, type TenantContext } from '../context';
import { assertNotDemo, REAL_TENANT_WHERE } from '../demo/guard';
import { ConflictError, NotFoundError, UpstreamError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { ports, type DnsPort } from '../ports';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { recordAudit } from './audit-service';
import { isModuleEnabled } from './module-service';

/** After this long without a passing check the worker stops retrying; "Check now" still works. */
const AUTO_RETRY_DAYS = 7;
const DAY = 86_400_000;

const domainSelect = {
  id: true,
  tenantId: true,
  hostname: true,
  isPrimary: true,
  verificationStatus: true,
  verificationToken: true,
  verifiedAt: true,
  lastCheckedAt: true,
  failureReason: true,
  createdAt: true,
} satisfies Prisma.TenantDomainSelect;

type DomainRow = Prisma.TenantDomainGetPayload<{ select: typeof domainSelect }>;

// --- DNS evaluation ------------------------------------------------------------

export type DnsCheck = { ok: true } | { ok: false; reason: DomainFailureReason };

const sameHost = (a: string, b: string): boolean =>
  a.toLowerCase().replace(/\.$/, '') === b.toLowerCase().replace(/\.$/, '');

/**
 * Does the domain's DNS prove ownership and route to us?
 *
 * Ownership: a TXT record at `_memberadmin-challenge.<hostname>` carrying the
 * per-domain token. Routing: a CNAME to `CUSTOM_DOMAIN_TARGET`, or addresses
 * that overlap with the platform's (`CUSTOM_DOMAIN_IPS`, or what the target
 * resolves to; this also accepts CNAME-flattened apex domains). Routing is
 * skipped when the platform has not configured a target (local development).
 *
 * Pure with respect to the database; exported for tests.
 */
export async function evaluateDomainDns(
  dns: DnsPort,
  env: Pick<Env, 'CUSTOM_DOMAIN_TARGET' | 'CUSTOM_DOMAIN_IPS'>,
  hostname: string,
  token: string,
): Promise<DnsCheck> {
  try {
    const expected = `${DOMAIN_CHALLENGE_PREFIX}${token}`;
    const txt = await dns.resolveTxt(`${DOMAIN_CHALLENGE_LABEL}.${hostname}`);
    if (!txt.some((value) => value.trim() === expected)) {
      const other = txt.some((value) => value.trim().startsWith(DOMAIN_CHALLENGE_PREFIX));
      return { ok: false, reason: other ? 'ownership_mismatch' : 'ownership_missing' };
    }

    const target = env.CUSTOM_DOMAIN_TARGET;
    if (!target && env.CUSTOM_DOMAIN_IPS.length === 0) return { ok: true };

    if (target && (await dns.resolveCname(hostname)).some((cname) => sameHost(cname, target))) {
      return { ok: true };
    }
    const platform = new Set(env.CUSTOM_DOMAIN_IPS);
    if (target) (await dns.resolveAddresses(target)).forEach((ip) => platform.add(ip));
    const theirs = await dns.resolveAddresses(hostname);
    return theirs.some((ip) => platform.has(ip))
      ? { ok: true }
      : { ok: false, reason: 'routing_missing' };
  } catch (error) {
    if (error instanceof UpstreamError) return { ok: false, reason: 'dns_unavailable' };
    throw error;
  }
}

// --- Views ---------------------------------------------------------------------

const isCanonical = (env: Env, tenant: Pick<TenantContext, 'slug'>, hostname: string): boolean =>
  hostname === `${tenant.slug}.${env.ROOT_DOMAIN}`;

function toView(env: Env, tenant: Pick<TenantContext, 'slug'>, row: DomainRow): TenantDomainView {
  const canonical = isCanonical(env, tenant, row.hostname);
  return {
    id: row.id,
    hostname: row.hostname,
    kind: canonical ? 'CANONICAL' : 'CUSTOM',
    status: row.verificationStatus,
    isPrimary: row.isPrimary,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    failureReason: (row.failureReason as DomainFailureReason | null) ?? null,
    dns: canonical
      ? null
      : {
          ownership: {
            type: 'TXT',
            name: `${DOMAIN_CHALLENGE_LABEL}.${row.hostname}`,
            value: `${DOMAIN_CHALLENGE_PREFIX}${row.verificationToken ?? ''}`,
          },
          cnameTarget: env.CUSTOM_DOMAIN_TARGET ?? null,
          ipAddresses: env.CUSTOM_DOMAIN_IPS,
        },
  };
}

async function loadDomain(tenantId: string, id: string): Promise<DomainRow> {
  // `tenant_domains` is read by the resolver without a tenant, so queries here
  // use the system client and must filter by tenant themselves.
  const row = await systemClient().tenantDomain.findFirst({
    where: { id, tenantId },
    select: domainSelect,
  });
  if (!row) throw new NotFoundError('Domain');
  return row;
}

/** Every hostname of the association; their cached tenant context carries the primary address. */
async function allHostnames(tenantId: string): Promise<string[]> {
  const rows = await systemClient().tenantDomain.findMany({
    where: { tenantId },
    select: { hostname: true },
  });
  return rows.map((row) => row.hostname);
}

// --- Admin operations ----------------------------------------------------------

export async function listDomains(ctx: ServiceContext): Promise<TenantDomainList> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const env = loadEnv();
  const rows = await systemClient().tenantDomain.findMany({
    where: { tenantId: ctx.tenant.id },
    select: domainSelect,
    orderBy: { createdAt: 'asc' },
  });
  const domains = rows.map((row) => toView(env, ctx.tenant, row));
  // The built-in address first, then custom domains in the order they were added.
  domains.sort((a, b) => Number(b.kind === 'CANONICAL') - Number(a.kind === 'CANONICAL'));
  return { domains, limit: MAX_CUSTOM_DOMAINS };
}

export async function addDomain(
  ctx: ServiceContext,
  input: AddCustomDomainInput,
): Promise<TenantDomainView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await assertNotDemo(ctx.tenant, 'custom domains');
  const env = loadEnv();
  const { hostname } = input;

  if (hostname === env.ROOT_DOMAIN || hostname.endsWith(`.${env.ROOT_DOMAIN}`)) {
    throw new ValidationError('That address belongs to the platform', [
      { path: 'hostname', message: 'domain.reserved' },
    ]);
  }

  const db = systemClient();
  const [mine, custom, owner] = await Promise.all([
    db.tenantDomain.findFirst({
      where: { tenantId: ctx.tenant.id, hostname },
      select: { id: true },
    }),
    db.tenantDomain.count({
      where: {
        tenantId: ctx.tenant.id,
        NOT: { hostname: `${ctx.tenant.slug}.${env.ROOT_DOMAIN}` },
      },
    }),
    db.tenantDomain.findFirst({
      where: { hostname, verificationStatus: 'VERIFIED' },
      select: { tenantId: true },
    }),
  ]);
  if (mine) throw new ConflictError('domain.already_added', 'You already added this domain');
  if (owner)
    throw new ConflictError('domain.taken', 'This domain is in use by another association');
  if (custom >= MAX_CUSTOM_DOMAINS) {
    throw new ConflictError('domain.limit_reached', `At most ${MAX_CUSTOM_DOMAINS} custom domains`);
  }

  // A pending claim reserves nothing: the first association to prove ownership
  // in DNS wins (partial unique index on VERIFIED rows).
  const row = await withSystemTransaction(ctx.tenant.id, async (uow) => {
    const created = await uow.tx.tenantDomain.create({
      data: {
        tenantId: ctx.tenant.id,
        hostname,
        verificationToken: randomBytes(16).toString('hex'),
      },
      select: domainSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'tenant.domain_added',
      entityType: 'TenantDomain',
      entityId: created.id,
      after: { hostname },
    });
    return created;
  });
  return toView(env, ctx.tenant, row);
}

/** "Check now": runs the DNS check once and records the outcome. */
export async function verifyDomain(ctx: ServiceContext, id: string): Promise<TenantDomainView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await assertNotDemo(ctx.tenant, 'custom domains');
  const env = loadEnv();
  const row = await loadDomain(ctx.tenant.id, id);
  if (isCanonical(env, ctx.tenant, row.hostname) || row.verificationStatus === 'VERIFIED') {
    return toView(env, ctx.tenant, row);
  }
  const updated = await checkAndRecord(ctx, row);
  return toView(env, ctx.tenant, updated);
}

/** Runs the check (outside any transaction: DNS can be slow) and stores the result. */
async function checkAndRecord(ctx: ServiceContext, row: DomainRow): Promise<DomainRow> {
  const result = await evaluateDomainDns(
    ports.dns(),
    loadEnv(),
    row.hostname,
    row.verificationToken ?? '',
  );
  const now = new Date();

  try {
    const updated = await withSystemTransaction(ctx.tenant.id, async (uow) => {
      const next = await uow.tx.tenantDomain.update({
        where: { id: row.id },
        data: result.ok
          ? {
              verificationStatus: 'VERIFIED',
              verifiedAt: now,
              lastCheckedAt: now,
              failureReason: null,
            }
          : { lastCheckedAt: now, failureReason: result.reason },
        select: domainSelect,
      });
      if (result.ok) {
        await recordAudit(uow, ctx, {
          action: 'tenant.domain_verified',
          entityType: 'TenantDomain',
          entityId: row.id,
          after: { hostname: row.hostname },
        });
        // The hostname may be cached as unknown for up to a minute.
        uow.afterCommit(() => invalidateTenantCache([row.hostname]));
      }
      return next;
    });
    return updated;
  } catch (error) {
    // Lost the race: another association verified the same hostname first.
    // The claim can never succeed now, so stop the sweep from retrying it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      await systemClient().tenantDomain.update({
        where: { id: row.id },
        data: { verificationStatus: 'FAILED', lastCheckedAt: now, failureReason: 'taken' },
      });
      throw new ConflictError('domain.taken', 'This domain is in use by another association');
    }
    throw error;
  }
}

export async function setPrimaryDomain(ctx: ServiceContext, id: string): Promise<TenantDomainView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await assertNotDemo(ctx.tenant, 'custom domains');
  const env = loadEnv();
  const target = await loadDomain(ctx.tenant.id, id);
  if (target.verificationStatus !== 'VERIFIED') {
    throw new ConflictError('domain.not_verified', 'Verify the domain before making it primary');
  }
  const hostnames = await allHostnames(ctx.tenant.id);

  const row = await withSystemTransaction(ctx.tenant.id, async (uow) => {
    // Two statements on purpose: the one-primary index is checked per statement.
    await uow.tx.tenantDomain.updateMany({
      where: { tenantId: ctx.tenant.id, isPrimary: true, NOT: { id } },
      data: { isPrimary: false },
    });
    const next = await uow.tx.tenantDomain.update({
      where: { id },
      data: { isPrimary: true },
      select: domainSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'tenant.domain_primary_changed',
      entityType: 'TenantDomain',
      entityId: id,
      after: { hostname: target.hostname },
    });
    uow.afterCommit(() => invalidateTenantCache(hostnames));
    return next;
  });
  return toView(env, ctx.tenant, row);
}

export async function removeDomain(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await assertNotDemo(ctx.tenant, 'custom domains');
  const env = loadEnv();
  const target = await loadDomain(ctx.tenant.id, id);
  if (isCanonical(env, ctx.tenant, target.hostname)) {
    throw new ConflictError('domain.canonical_protected', 'The built-in address cannot be removed');
  }
  const hostnames = await allHostnames(ctx.tenant.id);

  await withSystemTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.tenantDomain.delete({ where: { id } });
    if (target.isPrimary) {
      // Links must keep working: fall back to the built-in address.
      await uow.tx.tenantDomain.updateMany({
        where: { tenantId: ctx.tenant.id, hostname: `${ctx.tenant.slug}.${env.ROOT_DOMAIN}` },
        data: { isPrimary: true },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'tenant.domain_removed',
      entityType: 'TenantDomain',
      entityId: id,
      before: { hostname: target.hostname },
    });
    uow.afterCommit(() => invalidateTenantCache(hostnames));
  });
}

// --- Background retry ----------------------------------------------------------

/**
 * Worker sweep: re-checks domains that are still waiting for DNS, and gives up
 * (status FAILED, last reason kept) after {@link AUTO_RETRY_DAYS}. Returns how
 * many got verified.
 */
export async function retryPendingDomains(now = new Date()): Promise<number> {
  const pending = await systemClient().tenantDomain.findMany({
    where: {
      verificationStatus: 'PENDING',
      tenant: { deletedAt: null, status: { in: ['TRIAL', 'ACTIVE'] }, ...REAL_TENANT_WHERE },
    },
    select: {
      ...domainSelect,
      tenant: {
        select: {
          id: true,
          slug: true,
          name: true,
          timezone: true,
          locale: true,
          currency: true,
          requiresApproval: true,
        },
      },
    },
    orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
    take: 200,
  });

  let verified = 0;
  for (const { tenant, ...row } of pending) {
    const ctx = systemContext(tenant, 'domains:verify');
    try {
      if (!(await isModuleEnabled(tenant, 'customDomains'))) continue;
      if (now.getTime() - row.createdAt.getTime() > AUTO_RETRY_DAYS * DAY) {
        await systemClient().tenantDomain.update({
          where: { id: row.id },
          data: { verificationStatus: 'FAILED' },
        });
        continue;
      }
      const updated = await checkAndRecord(ctx, row);
      if (updated.verificationStatus === 'VERIFIED') verified += 1;
    } catch (error) {
      if (error instanceof ConflictError) continue; // lost the hostname; row is now FAILED
      logger.warn({ err: error, tenantId: tenant.id, domainId: row.id }, 'domain check failed');
    }
  }
  if (pending.length > 0) logger.debug({ checked: pending.length, verified }, 'domain sweep done');
  return verified;
}

// --- Reverse proxy hook --------------------------------------------------------

/**
 * Should the reverse proxy obtain a TLS certificate for this hostname?
 *
 * True only for a VERIFIED domain of a live association, so nobody can make the
 * proxy request certificates for arbitrary names (rate limits at the CA, DoS).
 */
export async function isHostnameServed(hostname: string): Promise<boolean> {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253) return false;
  const row = await systemClient().tenantDomain.findFirst({
    where: {
      hostname: host,
      verificationStatus: 'VERIFIED',
      tenant: {
        deletedAt: null,
        status: { notIn: ['CANCELLED', 'SUSPENDED'] },
        ...REAL_TENANT_WHERE,
      },
    },
    select: { id: true },
  });
  return !!row;
}
