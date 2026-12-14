import { randomBytes } from 'node:crypto';
import { SYSTEM_ROLES } from '@memberadmin/contracts';
import { forTenant, purgeTenant, systemClient, withTenantTransaction } from '@memberadmin/database';
import { loadEnv, tenantUrl } from '../config/env';
import { AppError, NotFoundError } from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { getRedis } from '../redis';
import { generateToken, hashToken } from '../security/crypto';
import { invalidateTenantCache } from '../tenancy/tenant-resolver';
import { seedDemoSandbox, type DemoRole } from './demo-data';
import { forgetDemoCache } from './guard';

export type { DemoRole } from './demo-data';

const SLUG_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function randomSlug(): string {
  const bytes = randomBytes(12);
  let out = 'd-';
  for (const byte of bytes) out += SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
  return out;
}

export class DemoCapacityError extends AppError {
  constructor() {
    super(503, 'demo_capacity', 'The demo is busy right now; please try again in a few minutes');
  }
}

const LANDING: Record<DemoRole, string> = {
  board: '/admin',
  treasurer: '/admin/finance',
  member: '/',
};

export interface StartedDemo {
  slug: string;
  /** One-time sign-in link on the sandbox's own host; the visitor is redirected here. */
  url: string;
  expiresAt: Date;
}

/** Number of sandboxes that have not expired yet. */
export async function activeSandboxCount(): Promise<number> {
  return systemClient().tenant.count({
    where: { demoTemplateId: { not: null }, demoExpiresAt: { gt: new Date() } },
  });
}

/**
 * Creates an ephemeral sandbox from the demo template and returns a one-time
 * sign-in URL for the chosen role. The template itself is only read.
 */
export async function startDemoSandbox(input: {
  templateTenantId: string;
  role: DemoRole;
  locale?: string;
}): Promise<StartedDemo> {
  const env = loadEnv();
  const db = systemClient();

  const template = await db.tenant.findFirst({
    where: { id: input.templateTenantId, isDemo: true, demoTemplateId: null, deletedAt: null },
    select: {
      id: true,
      name: true,
      legalName: true,
      locale: true,
      timezone: true,
      branding: {
        select: {
          primaryColor: true,
          secondaryColor: true,
          accentColor: true,
          welcomeText: true,
        },
      },
    },
  });
  if (!template) throw new NotFoundError('Demo');

  if ((await activeSandboxCount()) >= env.DEMO_MAX_SANDBOXES) throw new DemoCapacityError();

  const slug = randomSlug();
  const expiresAt = new Date(Date.now() + env.DEMO_SANDBOX_TTL_MINUTES * 60_000);
  const tenant = await db.tenant.create({
    data: {
      slug,
      name: template.name,
      legalName: template.legalName,
      contactEmail: 'bestuur@demo.example.org',
      status: 'ACTIVE',
      locale: input.locale ?? template.locale,
      timezone: template.timezone,
      requiresApproval: true,
      demoTemplateId: template.id,
      demoExpiresAt: expiresAt,
      branding: {
        create: {
          ...(template.branding?.primaryColor
            ? { primaryColor: template.branding.primaryColor }
            : {}),
          ...(template.branding?.secondaryColor
            ? { secondaryColor: template.branding.secondaryColor }
            : {}),
          ...(template.branding?.accentColor ? { accentColor: template.branding.accentColor } : {}),
          welcomeText: template.branding?.welcomeText ?? null,
        },
      },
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
    select: { id: true },
  });

  try {
    const token = generateToken();
    // A tenant-scoped transaction (RLS on), not a system one: the seeder can then
    // only ever read and write the sandbox it is building.
    await withTenantTransaction(
      tenant.id,
      async (uow) => {
        const personas = await seedDemoSandbox(uow, tenant.id);
        await uow.tx.authToken.create({
          data: {
            tenantId: tenant.id,
            memberId: personas[input.role],
            purpose: 'LOGIN',
            tokenHash: hashToken(token),
            expiresAt: new Date(Date.now() + 10 * 60_000),
            redirectTo: LANDING[input.role],
          },
        });
      },
      { timeoutMs: 60_000, maxWaitMs: 10_000 },
    );
    forgetDemoCache(tenant.id);
    return {
      slug,
      url: tenantUrl(env, slug, `/auth/callback?token=${token}`),
      expiresAt,
    };
  } catch (error) {
    logger.error({ err: error, tenantId: tenant.id }, 'demo sandbox creation failed; cleaning up');
    await removeSandbox(tenant.id).catch(() => undefined);
    throw error;
  }
}

/** Ends a sandbox now (the worker removes it on its next sweep). Only ever touches sandboxes. */
export async function expireSandbox(tenantId: string): Promise<void> {
  const row = await systemClient().tenant.updateMany({
    where: { id: tenantId, demoTemplateId: { not: null } },
    data: { demoExpiresAt: new Date() },
  });
  if (row.count > 0) {
    const t = await systemClient().tenant.findUnique({
      where: { id: tenantId },
      select: { slug: true },
    });
    if (t) await invalidateTenantCache([`${t.slug}.${loadEnv().ROOT_DOMAIN}`]);
  }
}

/**
 * Deletes one sandbox with everything it owns: stored files first (they are
 * outside the database), then every row via `purgeTenant`. Refuses anything
 * that is not a sandbox, so a bug elsewhere cannot delete a real association.
 */
export async function removeSandbox(tenantId: string): Promise<void> {
  const db = systemClient();
  const tenant = await db.tenant.findFirst({
    where: { id: tenantId, demoTemplateId: { not: null } },
    select: { id: true, slug: true },
  });
  if (!tenant) return;

  const files = await forTenant(tenant.id).fileObject.findMany({ select: { storageKey: true } });
  for (const file of files) {
    await ports
      .storage()
      .delete(file.storageKey)
      .catch((error: unknown) => logger.warn({ err: error }, 'could not delete sandbox file'));
  }

  await purgeTenant(tenant.id);

  const redis = getRedis();
  const keys = await redis.keys(`session:${tenant.id}:*`);
  if (keys.length > 0) await redis.del(...keys);
  await invalidateTenantCache([`${tenant.slug}.${loadEnv().ROOT_DOMAIN}`]);
  forgetDemoCache(tenant.id);
}

/** Worker job: purge every expired sandbox. Returns how many were removed. */
export async function purgeExpiredSandboxes(limit = 20): Promise<number> {
  const expired = await systemClient().tenant.findMany({
    where: { demoTemplateId: { not: null }, demoExpiresAt: { lte: new Date() } },
    select: { id: true },
    take: limit,
    orderBy: { demoExpiresAt: 'asc' },
  });
  let removed = 0;
  for (const { id } of expired) {
    try {
      await removeSandbox(id);
      removed += 1;
    } catch (error) {
      logger.error({ err: error, tenantId: id }, 'could not purge demo sandbox');
    }
  }
  return removed;
}

/** Mail the sandbox "sent": newest first, bodies on demand. */
export async function listDemoMailbox(tenantId: string) {
  return forTenant(tenantId).demoMailboxMessage.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, toEmail: true, subject: true, attachments: true, createdAt: true },
  });
}

export async function getDemoMail(tenantId: string, id: string) {
  const mail = await forTenant(tenantId).demoMailboxMessage.findUnique({
    where: { id },
    select: {
      id: true,
      toEmail: true,
      fromName: true,
      subject: true,
      html: true,
      attachments: true,
      createdAt: true,
    },
  });
  if (!mail) throw new NotFoundError('Mail');
  return mail;
}
