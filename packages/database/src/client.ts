import { Prisma, PrismaClient } from '@prisma/client';

export { Prisma, PrismaClient };
export * from '@prisma/client';

/**
 * The unextended client. Nothing outside this file should use it directly:
 * queries made through it run without a tenant setting, and row-level security
 * will (correctly) return zero rows.
 */
let base: PrismaClient | undefined;

export function getBaseClient(): PrismaClient {
  if (!base) {
    base = new PrismaClient({
      log:
        process.env.NODE_ENV === 'development'
          ? [{ emit: 'event', level: 'query' }, 'warn', 'error']
          : ['warn', 'error'],
    });
  }
  return base;
}

export async function disconnect(): Promise<void> {
  await base?.$disconnect();
  base = undefined;
}

/**
 * A Prisma client inside an interactive transaction. `SET LOCAL` has already
 * been applied, so every query on it is scoped to one tenant.
 */
export type TransactionClient = Prisma.TransactionClient;

/**
 * Tenant-scoped client. Every model operation is wrapped in a transaction that
 * first sets `app.current_tenant_id`, which the RLS policies read.
 *
 * Cost: one extra round trip per query. Anything doing more than a couple of
 * statements should use `withTenantTransaction`, which sets the variable once
 * for the whole unit of work.
 *
 * Caveat: `$queryRaw` / `$executeRaw` bypass the extension (they are not model
 * operations). Raw SQL must go through `withTenantTransaction`.
 */
export type TenantClient = ReturnType<typeof forTenant>;

export function forTenant(tenantId: string) {
  const client = getBaseClient();
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, result] = await client.$transaction([
            client.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

/**
 * Client that bypasses row-level security.
 *
 * Legitimate uses are narrow and should stay that way:
 *   - resolving a hostname to a tenant, before any tenant context exists;
 *   - platform administration and provisioning;
 *   - scheduled jobs that sweep across tenants (the outbox relay, retention).
 *
 * Everything reached from an HTTP request handler must use `forTenant`.
 */
export function systemClient() {
  const client = getBaseClient();
  return client.$extends({
    query: {
      $allModels: {
        async $allOperations({ args, query }) {
          const [, result] = await client.$transaction([
            client.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`,
            query(args),
          ]);
          return result;
        },
      },
    },
  });
}

export type SystemClient = ReturnType<typeof systemClient>;

/** Sets the tenant for the remainder of an already-open transaction. */
export async function setTenantScope(tx: TransactionClient, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
}

/** Lifts RLS for the remainder of an already-open transaction. */
export async function setBypassScope(tx: TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
}
