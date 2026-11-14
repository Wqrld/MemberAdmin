/**
 * Applies row-level-security policies to every tenant-owned table, and makes
 * sure the application connects as a role those policies actually bind to.
 *
 * Prisma Migrate cannot express RLS, and hand-writing policies per table rots
 * the moment someone adds a model. Instead we derive the policy set from the
 * live schema: any table in `public` with a `tenant_id` column gets the
 * standard isolation policy. Run after every migration (`npm run db:migrate`
 * and `db:deploy` already chain it).
 *
 * The predicate is:
 *
 *   tenant_id = current_setting('app.current_tenant_id')   -- normal requests
 *   OR current_setting('app.bypass_rls') = 'on'            -- system tasks
 *
 * `bypass_rls` is only ever set by the system client in packages/database,
 * which is used for tenant resolution, cross-tenant jobs and migrations.
 *
 * Two database roles, and the difference matters:
 *   - the migration role owns the schema and runs `prisma migrate`;
 *   - the application role (DATABASE_URL) owns nothing and is not a superuser.
 * PostgreSQL exempts superusers from RLS unconditionally — no policy, no FORCE,
 * nothing applies to them. Connecting the API as a superuser would silently
 * turn every policy below into decoration, so this script refuses to finish if
 * that is how it is configured.
 */
import { PrismaClient } from '@prisma/client';

const TENANT_COLUMN = 'tenant_id';
const POLICY_NAME = 'tenant_isolation';

/** Tables that are deliberately not tenant scoped. */
const PLATFORM_TABLES = new Set(['platform_admins', '_prisma_migrations']);

const prisma = new PrismaClient({
  datasourceUrl: process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL,
});

const tenantPredicate = (column: string) => `
  ${column} = nullif(current_setting('app.current_tenant_id', true), '')::uuid
  OR coalesce(current_setting('app.bypass_rls', true), 'off') = 'on'
`;

async function listTables(): Promise<{ table: string; hasTenantColumn: boolean }[]> {
  const rows = await prisma.$queryRawUnsafe<{ table_name: string; has_tenant: boolean }[]>(`
    SELECT t.table_name,
           EXISTS (
             SELECT 1 FROM information_schema.columns c
             WHERE c.table_schema = 'public'
               AND c.table_name = t.table_name
               AND c.column_name = '${TENANT_COLUMN}'
           ) AS has_tenant
    FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
    ORDER BY t.table_name
  `);
  return rows.map((r) => ({ table: r.table_name, hasTenantColumn: r.has_tenant }));
}

async function applyPolicy(table: string, column: string): Promise<void> {
  await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
  // FORCE also subjects the table owner to the policy, so a misconfigured
  // deployment that connects as the owner does not silently lose isolation.
  await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
  await prisma.$executeRawUnsafe(`DROP POLICY IF EXISTS ${POLICY_NAME} ON "${table}"`);
  await prisma.$executeRawUnsafe(`
    CREATE POLICY ${POLICY_NAME} ON "${table}"
      USING (${tenantPredicate(column)})
      WITH CHECK (${tenantPredicate(column)})
  `);
}

/**
 * Audit logs are append-only. Deletion is still needed for retention, so it is
 * gated behind an explicit session flag that only the retention job sets.
 */
async function protectAuditLog(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
    BEGIN
      IF coalesce(current_setting('app.allow_audit_maintenance', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'audit_logs is append-only (attempted %)', TG_OP
          USING ERRCODE = 'insufficient_privilege';
      END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql;
  `);
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS audit_logs_append_only ON "audit_logs"`);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER audit_logs_append_only
      BEFORE UPDATE OR DELETE ON "audit_logs"
      FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();
  `);
}

interface AppRole {
  user: string;
  password: string;
}

/** The credentials the application will connect with, taken from DATABASE_URL. */
function appRole(): AppRole | null {
  const appUrl = process.env.DATABASE_URL;
  const migrationUrl = process.env.DATABASE_MIGRATION_URL;
  if (!appUrl || !migrationUrl) return null;

  const app = new URL(appUrl);
  const migration = new URL(migrationUrl);
  if (app.username === migration.username) {
    console.error(
      '\n  WARNING: DATABASE_URL and DATABASE_MIGRATION_URL use the same role.\n' +
        '  The application would then own the tables (and, on a default local\n' +
        '  Postgres, be a superuser), which disables row-level security.\n' +
        '  Point DATABASE_URL at a separate unprivileged role.\n',
    );
    process.exitCode = 1;
    return null;
  }
  return { user: app.username, password: decodeURIComponent(app.password) };
}

/**
 * Creates the unprivileged application role if it is missing and grants it the
 * DML it needs — but never ownership, and never BYPASSRLS.
 */
async function ensureAppRole(role: AppRole): Promise<void> {
  const ident = `"${role.user.replace(/"/g, '""')}"`;
  const literal = `'${role.password.replace(/'/g, "''")}'`;

  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role.user}') THEN
        CREATE ROLE ${ident} LOGIN PASSWORD ${literal};
      END IF;
    END $$;
  `);

  // Explicitly strip the attributes that would bypass the policies, in case the
  // role was created by hand.
  await prisma.$executeRawUnsafe(`ALTER ROLE ${ident} NOSUPERUSER NOBYPASSRLS`);
  await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${ident}`);
  await prisma.$executeRawUnsafe(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident}`,
  );
  await prisma.$executeRawUnsafe(
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ident}`,
  );
  // Tables created by future migrations are covered without re-running this.
  await prisma.$executeRawUnsafe(`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${ident}
  `);
  await prisma.$executeRawUnsafe(`
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT USAGE, SELECT ON SEQUENCES TO ${ident}
  `);

  const [check] = await prisma.$queryRawUnsafe<Array<{ rolsuper: boolean; rolbypassrls: boolean }>>(
    `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = '${role.user}'`,
  );
  if (check?.rolsuper || check?.rolbypassrls) {
    throw new Error(
      `Role ${role.user} can bypass row-level security. Refusing to leave the database in that state.`,
    );
  }
  console.log(`Application role ${role.user} ready (NOSUPERUSER, NOBYPASSRLS).`);
}

async function main(): Promise<void> {
  const role = appRole();
  if (role) await ensureAppRole(role);

  const tables = await listTables();
  const skipped: string[] = [];
  let applied = 0;

  for (const { table, hasTenantColumn } of tables) {
    if (PLATFORM_TABLES.has(table)) {
      skipped.push(table);
      continue;
    }
    if (table === 'tenants') {
      await applyPolicy(table, 'id');
      applied += 1;
      continue;
    }
    if (!hasTenantColumn) {
      skipped.push(table);
      continue;
    }
    await applyPolicy(table, TENANT_COLUMN);
    applied += 1;
  }

  await protectAuditLog();

  console.log(`RLS applied to ${applied} table(s).`);
  if (skipped.length > 0) {
    console.log(`Not tenant scoped (no policy): ${skipped.join(', ')}`);
    const unexpected = skipped.filter((t) => !PLATFORM_TABLES.has(t));
    if (unexpected.length > 0) {
      console.error(
        `\n  WARNING: ${unexpected.join(', ')} has no ${TENANT_COLUMN} column and is not on the` +
          ` platform allow-list. Add the column or add it to PLATFORM_TABLES deliberately.`,
      );
      process.exitCode = 1;
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
