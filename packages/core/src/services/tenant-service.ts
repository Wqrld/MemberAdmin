import {
  DEFAULT_MODULES,
  SYSTEM_ROLES,
  resolveFeatures,
  visibleFeatures,
  visibleModules,
  type CreateTenantInput,
  type TenantBootstrap,
  type UpdateTenantSettingsInput,
} from '@memberadmin/contracts';
import { forTenant, systemClient, withSystemTransaction } from '@memberadmin/database';
import { loadEnv } from '../config/env';
import { systemContext, type TenantContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { ports } from '../ports';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { recordAudit } from './audit-service';
import { requestLoginLink } from './auth-service';
import { isPasswordLoginEnabled } from './auth-service';
import { loadFieldPolicy } from './field-policy-service';
import { modulesOf, releaseOf } from './module-service';
import { loadPrivacyMode } from './privacy-service';

/**
 * Everything the SPA needs before it can render: identity, theme, sponsors and
 * the tiers on the public signup form. Deliberately unauthenticated and free of
 * personal data — it is served on the association's public landing page.
 */
export async function getTenantBootstrap(tenant: TenantContext): Promise<TenantBootstrap> {
  const db = forTenant(tenant.id);
  const now = new Date();

  // Carried on the resolved context; only a hand-built one costs a query.
  const release = await releaseOf(tenant);
  const [branding, sponsors, tiers, customFields, memberFields, modules, passwordLogin, privacy] =
    await Promise.all([
      db.tenantBranding.findUnique({
        where: { tenantId: tenant.id },
        select: {
          primaryColor: true,
          secondaryColor: true,
          accentColor: true,
          welcomeText: true,
          logoFile: { select: { storageKey: true } },
          bannerFile: { select: { storageKey: true } },
          faviconFileId: true,
        },
      }),
      db.sponsor.findMany({
        where: {
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
          ],
        },
        orderBy: [{ weight: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          targetUrl: true,
          placement: true,
          imageFile: { select: { storageKey: true } },
        },
      }),
      db.membershipTier.findMany({
        where: { archivedAt: null, selfServe: true },
        orderBy: [{ position: 'asc' }, { priceCents: 'asc' }],
        select: {
          id: true,
          name: true,
          description: true,
          priceCents: true,
          currency: true,
          billingInterval: true,
        },
      }),
      db.customFieldDefinition.findMany({
        where: { archivedAt: null, OR: [{ onSignupForm: true }, { memberEditable: true }] },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: {
          key: true,
          label: true,
          type: true,
          options: true,
          required: true,
          onSignupForm: true,
          memberEditable: true,
          position: true,
        },
      }),
      loadFieldPolicy(tenant.id),
      modulesOf(tenant),
      isPasswordLoginEnabled(tenant.id),
      loadPrivacyMode(tenant.id),
    ]);

  // `faviconFileId` has no relation in the schema, so resolve it by hand.
  const favicon = branding?.faviconFileId
    ? await db.fileObject.findFirst({
        where: { id: branding.faviconFileId, deletedAt: null },
        select: { storageKey: true },
      })
    : null;

  const storage = ports.storage();
  const url = (key: string | undefined) => (key ? storage.publicUrl(key) : null);

  return {
    kind: 'association',
    rootDomain: loadEnv().ROOT_DOMAIN,
    tenantId: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    locale: tenant.locale,
    timezone: tenant.timezone,
    currency: tenant.currency,
    requiresApproval: tenant.requiresApproval,
    demo: tenant.demo ?? null,
    branding: {
      primaryColor: branding?.primaryColor ?? '#1d4ed8',
      secondaryColor: branding?.secondaryColor ?? '#0f172a',
      accentColor: branding?.accentColor ?? '#f59e0b',
      logoUrl: url(branding?.logoFile?.storageKey),
      bannerUrl: url(branding?.bannerFile?.storageKey),
      faviconUrl: url(favicon?.storageKey),
      welcomeText: branding?.welcomeText ?? null,
    },
    sponsors: (modules.sponsors ? sponsors : []).map((sponsor) => ({
      id: sponsor.id,
      name: sponsor.name,
      imageUrl: url(sponsor.imageFile?.storageKey),
      targetUrl: sponsor.targetUrl,
      placement: sponsor.placement,
    })),
    signupTiers: tiers,
    customFields,
    memberFields,
    // Production mode: hidden modules and features are left out, not sent as false.
    features: {
      passwordLogin,
      publicActivities: modules.activities,
      ...visibleFeatures(tenant.features ?? resolveFeatures(modules, release), release),
    },
    modules: visibleModules(modules, release),
    privacy: { mode: privacy.enabled, strictConsent: privacy.strictConsent },
  };
}

/**
 * Subdomains that must never resolve to a tenant: infrastructure, marketing,
 * and anything an association could otherwise squat to phish the real one.
 */
const RESERVED_SLUGS = new Set([
  'www',
  'api',
  'app',
  'admin',
  'mail',
  'smtp',
  'ftp',
  'ns1',
  'ns2',
  'support',
  'help',
  'status',
  'blog',
  'docs',
  'staging',
  'test',
  'demo',
  'dashboard',
  'billing',
  'assets',
  'static',
  'cdn',
]);

/** Live feedback for the signup form; `provisionTenant` re-checks authoritatively on submit. */
export async function isSlugAvailable(slug: string): Promise<boolean> {
  if (RESERVED_SLUGS.has(slug)) return false;
  const taken = await systemClient().tenant.findUnique({ where: { slug }, select: { id: true } });
  return !taken;
}

/**
 * Provisions a new association: tenant row, canonical hostname, branding, the
 * system roles, and a first board member who receives a sign-in link.
 *
 * Runs with RLS lifted because none of it exists yet — this is one of the few
 * legitimate uses of the system client.
 */
export async function provisionTenant(
  input: CreateTenantInput,
  actorLabel = 'platform',
): Promise<{ tenantId: string; hostname: string }> {
  const env = loadEnv();
  const db = systemClient();

  if (RESERVED_SLUGS.has(input.slug)) {
    throw new ConflictError('tenant.slug_taken', 'That subdomain is already in use');
  }
  const taken = await db.tenant.findUnique({ where: { slug: input.slug }, select: { id: true } });
  if (taken) throw new ConflictError('tenant.slug_taken', 'That subdomain is already in use');

  const hostname = `${input.slug}.${env.ROOT_DOMAIN}`;

  const tenant = await db.tenant.create({
    data: {
      slug: input.slug,
      name: input.name,
      contactEmail: input.contactEmail,
      timezone: input.timezone,
      locale: input.locale,
      status: 'TRIAL',
      trialEndsAt: new Date(Date.now() + 30 * 86_400_000),
      modules: DEFAULT_MODULES,
      domains: {
        create: {
          hostname,
          isPrimary: true,
          verificationStatus: 'VERIFIED',
          verifiedAt: new Date(),
        },
      },
      branding: { create: {} },
      roles: {
        create: SYSTEM_ROLES.map((role) => ({
          key: role.key,
          name: role.name,
          description: role.description,
          permissions: role.permissions,
          isSystem: true,
          isDefault: role.isDefault ?? false,
        })),
      },
    },
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
    },
  });

  const context: TenantContext = tenant;
  const ctx = systemContext(context, `provision:${tenant.id}`);

  await withSystemTransaction(tenant.id, async (uow) => {
    const boardRole = await uow.tx.role.findFirstOrThrow({
      where: { tenantId: tenant.id, key: 'board' },
      select: { id: true },
    });

    const owner = await uow.tx.member.create({
      data: {
        tenantId: tenant.id,
        email: input.ownerEmail,
        firstName: input.ownerFirstName,
        lastName: input.ownerLastName,
        status: 'ACTIVE',
        joinedAt: new Date(),
        termsAcceptedAt: new Date(),
        roles: { create: { roleId: boardRole.id } },
        notificationPreference: { create: {} },
      },
      select: { id: true },
    });

    await recordAudit(
      uow,
      { ...ctx, actor: { type: 'SYSTEM', label: actorLabel } },
      {
        action: 'tenant.provisioned',
        entityType: 'Tenant',
        entityId: tenant.id,
        after: { slug: input.slug, hostname, ownerMemberId: owner.id },
      },
    );
  });

  // A request for this hostname just before it existed left a cached miss; drop it so the
  // owner's sign-in link (and the "go to your association" button) works straight away.
  await invalidateTenantCache([hostname]);
  await requestLoginLink(ctx, { email: input.ownerEmail });
  return { tenantId: tenant.id, hostname };
}

export async function updateTenantSettings(
  tenant: TenantContext,
  actorLabel: string,
  input: UpdateTenantSettingsInput,
): Promise<void> {
  await withSystemTransaction(tenant.id, async (uow) => {
    const before = await uow.tx.tenant.findUnique({
      where: { id: tenant.id },
      select: {
        name: true,
        contactEmail: true,
        timezone: true,
        locale: true,
        requiresApproval: true,
        passwordLoginEnabled: true,
      },
    });
    if (!before) throw new NotFoundError('Association');

    await uow.tx.tenant.update({ where: { id: tenant.id }, data: input });
    await recordAudit(uow, systemContext(tenant, actorLabel), {
      action: 'tenant.settings_updated',
      entityType: 'Tenant',
      entityId: tenant.id,
      before,
      after: input,
    });

    if (input.name) {
      const hostnames = await uow.tx.tenantDomain.findMany({
        where: { tenantId: tenant.id },
        select: { hostname: true },
      });
      uow.afterCommit(() => invalidateTenantCache(hostnames.map((d) => d.hostname)));
    }
  });
}
