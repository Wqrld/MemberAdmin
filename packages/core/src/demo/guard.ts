import { systemClient } from '@memberadmin/database';
import { AppError } from '../errors';

/**
 * Public-demo safety switch.
 *
 * A tenant is "demo" when it is the operator's demo TEMPLATE (`is_demo`) or an
 * ephemeral SANDBOX created from it (`demo_template_id` set). Everything that
 * could reach the outside world (mail, Mollie, webhooks, uploads, custom
 * domains, DPA signing) asks this module, keyed on the tenant id and answered
 * from the database, so a code path that builds a partial tenant context
 * cannot accidentally skip the check.
 */

const TTL_MS = 30_000;
const cache = new Map<string, { demo: boolean; at: number }>();

export async function isDemoTenant(tenantId: string): Promise<boolean> {
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.demo;
  const row = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { isDemo: true, demoTemplateId: true },
  });
  const demo = !!row && (row.isDemo || row.demoTemplateId !== null);
  cache.set(tenantId, { demo, at: Date.now() });
  return demo;
}

/** For tests and for the tenant that was just created. */
export function forgetDemoCache(tenantId?: string): void {
  if (tenantId) cache.delete(tenantId);
  else cache.clear();
}

export class DemoRestrictedError extends AppError {
  constructor(feature: string) {
    super(403, 'demo_restricted', `Not available in the public demo: ${feature}`);
  }
}

/** Throws `demo_restricted` (403) when the tenant is a demo tenant. */
export async function assertNotDemo(tenant: { id: string }, feature: string): Promise<void> {
  if (await isDemoTenant(tenant.id)) throw new DemoRestrictedError(feature);
}

/** Tenants that count as real customers (platform metrics, billing, sweeps). */
export const REAL_TENANT_WHERE = { isDemo: false, demoTemplateId: null } as const;
