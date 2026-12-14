import { purgeTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env';
import { getRedis } from '../src/redis';
import { provisionTenant } from '../src/services/tenant-service';
import { resolveTenantByHost } from '../src/tenancy/tenant-resolver';
import { databaseReachable, registerTestPorts } from './helpers/tenant';

const available = await databaseReachable();
const redisUp = await getRedis()
  .ping()
  .then(
    () => true,
    () => false,
  );

describe.skipIf(!available || !redisUp)('self-service provisioning', () => {
  const slug = `prov-${Date.now().toString(36)}`;
  let tenantId: string | null = null;

  beforeAll(() => registerTestPorts());
  afterAll(async () => {
    if (tenantId) await purgeTenant(tenantId);
  });

  it('serves the new hostname at once, even after a cached miss for it', async () => {
    const hostname = `${slug}.${loadEnv().ROOT_DOMAIN}`;
    // Someone opened the address before the association existed: the miss is cached.
    await expect(resolveTenantByHost(hostname)).rejects.toMatchObject({ code: 'unknown_host' });

    const result = await provisionTenant({
      slug,
      name: 'Provisioning test',
      contactEmail: `board@${slug}.test`,
      ownerEmail: `owner@${slug}.test`,
      ownerFirstName: 'Owner',
      ownerLastName: 'Tester',
      timezone: 'Europe/Amsterdam',
      locale: 'nl-NL',
    });
    tenantId = result.tenantId;
    expect(result.hostname).toBe(hostname);

    const resolved = await resolveTenantByHost(hostname);
    expect(resolved.id).toBe(result.tenantId);
    expect(await systemClient().tenant.count({ where: { slug } })).toBe(1);
  });
});
