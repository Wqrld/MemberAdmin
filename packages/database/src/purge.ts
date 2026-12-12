import { withAuditMaintenance } from './unit-of-work';

/**
 * Permanently removes an association and everything belonging to it.
 *
 * Used for offboarding, for a GDPR erasure request covering a whole tenant, and
 * by the development seed. This is the only hard delete in the system —
 * everything reachable from a request soft-deletes or anonymises instead.
 *
 * Most tables disappear through `ON DELETE CASCADE` from the row that owns
 * them. The tables below hold *references* rather than ownership (an activity
 * points at the committee that organises it, a sponsor at its image), and those
 * FKs are deliberately NoAction so that deleting a committee cannot silently
 * delete its activities. That leaves the delete order below as the price: these
 * have to go before the rows they point at, in dependency order.
 *
 * Keep this list in step with the schema — the test in tests/purge.test.ts
 * fails if a tenant can no longer be deleted.
 */
const ORDERED_TABLES = [
  // Reference charges, memberships and files.
  'payment_allocations',
  'refunds',
  'payments',
  // Tab charges point at activity signups, which go with their activity.
  'charges',
  // Reference committees, activities and receipt files; lines and payout items cascade.
  'expense_claims',
  // Reference committees, members and series.
  'activity_audiences',
  'activities',
  'activity_series',
  'bank_lines',
  'collection_items',
  'invoices',
  'billing_runs',
  'memberships',
  'membership_applications',
  'signup_forms',
  'membership_tiers',
  'export_jobs',
  'import_jobs',
  // Reference files, which in turn reference members.
  'sponsors',
  'tenant_branding',
  'files',
] as const;

export async function purgeTenant(tenantId: string): Promise<void> {
  await withAuditMaintenance(async (tx) => {
    for (const table of ORDERED_TABLES) {
      await tx.$executeRawUnsafe(`DELETE FROM "${table}" WHERE tenant_id = $1::uuid`, tenantId);
    }
    // Everything still standing cascades from the tenant row itself.
    await tx.$executeRawUnsafe(`DELETE FROM tenants WHERE id = $1::uuid`, tenantId);
  });
}
