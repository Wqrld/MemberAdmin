import {
  DOMAIN_CHALLENGE_LABEL,
  DOMAIN_CHALLENGE_PREFIX,
  MAX_CUSTOM_DOMAINS,
  addCustomDomainSchema,
  type TenantDomainView,
} from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv, resetEnvCache, tenantUrl } from '../src/config/env';
import { forgetDemoCache } from '../src/demo/guard';
import { registerPorts } from '../src/ports';
import type { DnsPort } from '../src/ports';
import { getRedis } from '../src/redis';
import {
  addDomain,
  evaluateDomainDns,
  isHostnameServed,
  listDomains,
  removeDomain,
  retryPendingDomains,
  setPrimaryDomain,
  verifyDomain,
} from '../src/services/domain-service';
import { resolveTenantByHost } from '../src/tenancy/tenant-resolver';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const redisUp = await getRedis()
  .ping()
  .then(
    () => true,
    () => false,
  );

/** DNS the test controls: set records, or make lookups fail. */
class FakeDns implements DnsPort {
  txt = new Map<string, string[]>();
  cname = new Map<string, string[]>();
  addresses = new Map<string, string[]>();
  broken = false;

  private answer(map: Map<string, string[]>, name: string): string[] {
    if (this.broken) throw Object.assign(new Error('SERVFAIL'), { isDns: true });
    return map.get(name) ?? [];
  }
  async resolveTxt(name: string) {
    return this.answer(this.txt, name);
  }
  async resolveCname(name: string) {
    return this.answer(this.cname, name);
  }
  async resolveAddresses(name: string) {
    return this.answer(this.addresses, name);
  }
}

describe('hostname validation', () => {
  const parse = (hostname: string) => addCustomDomainSchema.safeParse({ hostname });

  it('normalises pasted URLs', () => {
    expect(parse('https://Leden.Club.NL/inloggen?x=1').data?.hostname).toBe('leden.club.nl');
    expect(parse('  club.nl. ').data?.hostname).toBe('club.nl');
  });

  it.each([
    'club',
    'localhost',
    'x.localhost',
    '10.0.0.1',
    '-a.club.nl',
    'a_b.club.nl',
    'club.n',
    'http://',
    '',
  ])('rejects %j', (value) => {
    expect(parse(value).success).toBe(false);
  });

  it('accepts punycode and deep subdomains', () => {
    expect(parse('xn--caf-dma.nl').success).toBe(true);
    expect(parse('a.b.c.club.nl').success).toBe(true);
  });
});

describe('tenantUrl', () => {
  const env = { APP_URL_TEMPLATE: 'https://{tenant}.example.app' } as ReturnType<typeof loadEnv>;

  it('uses the primary custom domain when there is one', () => {
    expect(tenantUrl(env, { slug: 'club', primaryHostname: 'leden.club.nl' }, '/dashboard')).toBe(
      'https://leden.club.nl/dashboard',
    );
  });

  it('falls back to the canonical address', () => {
    expect(tenantUrl(env, 'club', '/x')).toBe('https://club.example.app/x');
    expect(tenantUrl(env, { slug: 'club', primaryHostname: null })).toBe(
      'https://club.example.app/',
    );
  });
});

describe('evaluateDomainDns', () => {
  const dnsEnv = (target?: string, ips: string[] = []) => ({
    CUSTOM_DOMAIN_TARGET: target,
    CUSTOM_DOMAIN_IPS: ips,
  });
  const proof = (dns: FakeDns, host: string, token: string) =>
    dns.txt.set(`${DOMAIN_CHALLENGE_LABEL}.${host}`, [`${DOMAIN_CHALLENGE_PREFIX}${token}`]);

  it('distinguishes missing from wrong ownership proof', async () => {
    const dns = new FakeDns();
    expect(await evaluateDomainDns(dns, dnsEnv(), 'a.club.nl', 't1')).toEqual({
      ok: false,
      reason: 'ownership_missing',
    });
    proof(dns, 'a.club.nl', 'other');
    expect(await evaluateDomainDns(dns, dnsEnv(), 'a.club.nl', 't1')).toEqual({
      ok: false,
      reason: 'ownership_mismatch',
    });
  });

  it('skips routing when the platform configured no target', async () => {
    const dns = new FakeDns();
    proof(dns, 'a.club.nl', 't1');
    expect(await evaluateDomainDns(dns, dnsEnv(), 'a.club.nl', 't1')).toEqual({ ok: true });
  });

  it('accepts a CNAME to the target, or addresses that overlap', async () => {
    const dns = new FakeDns();
    proof(dns, 'a.club.nl', 't1');
    expect(await evaluateDomainDns(dns, dnsEnv('edge.example.app'), 'a.club.nl', 't1')).toEqual({
      ok: false,
      reason: 'routing_missing',
    });

    dns.cname.set('a.club.nl', ['Edge.Example.App.']);
    expect(await evaluateDomainDns(dns, dnsEnv('edge.example.app'), 'a.club.nl', 't1')).toEqual({
      ok: true,
    });

    // CNAME-flattened apex: only A records visible, matching the target's.
    dns.cname.clear();
    dns.addresses.set('edge.example.app', ['203.0.113.7']);
    dns.addresses.set('a.club.nl', ['203.0.113.7']);
    expect(await evaluateDomainDns(dns, dnsEnv('edge.example.app'), 'a.club.nl', 't1')).toEqual({
      ok: true,
    });

    dns.addresses.set('a.club.nl', ['198.51.100.1']);
    expect(
      await evaluateDomainDns(dns, dnsEnv(undefined, ['203.0.113.7']), 'a.club.nl', 't1'),
    ).toEqual({ ok: false, reason: 'routing_missing' });
    dns.addresses.set('a.club.nl', ['203.0.113.7']);
    expect(
      await evaluateDomainDns(dns, dnsEnv(undefined, ['203.0.113.7']), 'a.club.nl', 't1'),
    ).toEqual({ ok: true });
  });

  it('reports a failing resolver as unavailable, not as missing records', async () => {
    const dns = new FakeDns();
    dns.resolveTxt = async () => {
      const { UpstreamError } = await import('../src/errors');
      throw new UpstreamError('dns', 'timeout');
    };
    expect(await evaluateDomainDns(dns, dnsEnv(), 'a.club.nl', 't1')).toEqual({
      ok: false,
      reason: 'dns_unavailable',
    });
  });
});

describe.skipIf(!available)('custom domains', () => {
  let a: TestTenant;
  let b: TestTenant;
  let dns: FakeDns;
  let canonicalA: string;
  const unique = Date.now().toString(36);
  const host = (label: string) => `${label}-${unique}.club.nl`;

  const publish = (view: TenantDomainView, hostname = view.hostname) =>
    dns.txt.set(`${DOMAIN_CHALLENGE_LABEL}.${hostname}`, [view.dns!.ownership.value]);

  beforeAll(async () => {
    registerTestPorts();
    a = await createTestTenant('doma');
    b = await createTestTenant('domb');
    const root = loadEnv().ROOT_DOMAIN;
    const row = await systemClient().tenantDomain.create({
      data: {
        tenantId: a.tenant.id,
        hostname: `${a.tenant.slug}.${root}`,
        isPrimary: true,
        verificationStatus: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    canonicalA = row.id;
  });
  afterAll(async () => {
    await a?.cleanup();
    await b?.cleanup();
  });
  beforeEach(() => {
    dns = new FakeDns();
    registerPorts({ dns });
  });

  it('lists the built-in address first and requires settings:manage', async () => {
    const list = await listDomains(a.boardCtx);
    expect(list.limit).toBe(MAX_CUSTOM_DOMAINS);
    expect(list.domains[0]).toMatchObject({
      kind: 'CANONICAL',
      status: 'VERIFIED',
      isPrimary: true,
      dns: null,
    });

    const member = a.memberCtx(await a.createMember(`m-${unique}@x.test`));
    await expect(listDomains(member)).rejects.toMatchObject({ status: 403 });
    await expect(addDomain(member, { hostname: host('nope') })).rejects.toMatchObject({
      status: 403,
    });
  });

  it('rejects platform-owned addresses', async () => {
    const root = loadEnv().ROOT_DOMAIN;
    await expect(addDomain(a.boardCtx, { hostname: `evil.${root}` })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('adds a pending domain with DNS instructions and refuses duplicates', async () => {
    const view = await addDomain(a.boardCtx, { hostname: host('leden') });
    expect(view).toMatchObject({ kind: 'CUSTOM', status: 'PENDING', isPrimary: false });
    expect(view.dns?.ownership.name).toBe(`${DOMAIN_CHALLENGE_LABEL}.${host('leden')}`);
    expect(view.dns?.ownership.value).toMatch(
      new RegExp(`^${DOMAIN_CHALLENGE_PREFIX}[0-9a-f]{32}$`),
    );
    await expect(addDomain(a.boardCtx, { hostname: host('leden') })).rejects.toMatchObject({
      code: 'domain.already_added',
    });
  });

  it('keeps a pending domain out of tenant resolution and the TLS hook', async () => {
    expect(await isHostnameServed(host('leden'))).toBe(false);
    if (redisUp)
      await expect(resolveTenantByHost(host('leden'))).rejects.toMatchObject({ status: 404 });
  });

  it('records why a check failed, then verifies once DNS is right', async () => {
    const list = await listDomains(a.boardCtx);
    const pending = list.domains.find((d) => d.hostname === host('leden'))!;

    const first = await verifyDomain(a.boardCtx, pending.id);
    expect(first).toMatchObject({ status: 'PENDING', failureReason: 'ownership_missing' });
    expect(first.lastCheckedAt).not.toBeNull();

    dns.broken = true;
    dns.resolveTxt = async () => {
      const { UpstreamError } = await import('../src/errors');
      throw new UpstreamError('dns', 'timeout');
    };
    expect(await verifyDomain(a.boardCtx, pending.id)).toMatchObject({
      status: 'PENDING',
      failureReason: 'dns_unavailable',
    });

    dns = new FakeDns();
    registerPorts({ dns });
    publish(pending);
    const ok = await verifyDomain(a.boardCtx, pending.id);
    expect(ok).toMatchObject({ status: 'VERIFIED', failureReason: null });
    expect(ok.verifiedAt).not.toBeNull();
    expect(await isHostnameServed(host('leden'))).toBe(true);
  });

  it('only a verified domain owns the hostname: other tenants can claim it but not verify it', async () => {
    // b may add the same hostname? No: it is VERIFIED for a now, so it is refused up front.
    await expect(addDomain(b.boardCtx, { hostname: host('leden') })).rejects.toMatchObject({
      code: 'domain.taken',
    });
  });

  it('first to prove DNS wins when two associations claim the same pending hostname', async () => {
    const shared = host('shared');
    const claimA = await addDomain(a.boardCtx, { hostname: shared });
    const claimB = await addDomain(b.boardCtx, { hostname: shared });
    expect(claimA.id).not.toBe(claimB.id);

    // Only b proves ownership (its token), so only b verifies.
    publish(claimB, shared);
    expect(await verifyDomain(a.boardCtx, claimA.id)).toMatchObject({
      status: 'PENDING',
      failureReason: 'ownership_mismatch',
    });
    expect(await verifyDomain(b.boardCtx, claimB.id)).toMatchObject({ status: 'VERIFIED' });

    // a can no longer win with a's own token: the row is blocked by the partial unique index.
    publish(claimA, shared);
    await expect(verifyDomain(a.boardCtx, claimA.id)).rejects.toMatchObject({
      code: 'domain.taken',
    });
    const lost = (await listDomains(a.boardCtx)).domains.find((d) => d.id === claimA.id);
    expect(lost).toMatchObject({ status: 'FAILED', failureReason: 'taken' });

    if (redisUp) {
      const resolved = await resolveTenantByHost(shared);
      expect(resolved.id).toBe(b.tenant.id);
    }
  });

  it("never reveals or touches another association's domains", async () => {
    const aRows = (await listDomains(a.boardCtx)).domains;
    const bRows = (await listDomains(b.boardCtx)).domains;
    const bOwn = bRows.find((d) => d.hostname === host('shared'))!;
    expect(aRows.map((d) => d.id)).not.toContain(bOwn.id);

    await expect(verifyDomain(a.boardCtx, bOwn.id)).rejects.toMatchObject({ status: 404 });
    await expect(setPrimaryDomain(a.boardCtx, bOwn.id)).rejects.toMatchObject({ status: 404 });
    await expect(removeDomain(a.boardCtx, bOwn.id)).rejects.toMatchObject({ status: 404 });
  });

  it.skipIf(!redisUp)('verifying clears a cached "unknown host" immediately', async () => {
    const hostname = host('cache');
    const view = await addDomain(a.boardCtx, { hostname });
    await expect(resolveTenantByHost(hostname)).rejects.toMatchObject({ status: 404 }); // now cached as unknown

    publish(view);
    await verifyDomain(a.boardCtx, view.id);
    expect((await resolveTenantByHost(hostname)).id).toBe(a.tenant.id);
  });

  it('swaps the primary address, keeps exactly one, and refuses unverified domains', async () => {
    const domains = (await listDomains(a.boardCtx)).domains;
    const leden = domains.find((d) => d.hostname === host('leden'))!;
    const pending = await addDomain(a.boardCtx, { hostname: host('later') });
    await expect(setPrimaryDomain(a.boardCtx, pending.id)).rejects.toMatchObject({
      code: 'domain.not_verified',
    });

    const made = await setPrimaryDomain(a.boardCtx, leden.id);
    expect(made.isPrimary).toBe(true);
    const after = (await listDomains(a.boardCtx)).domains;
    expect(after.filter((d) => d.isPrimary).map((d) => d.hostname)).toEqual([host('leden')]);

    if (redisUp) {
      // Context for any of the association's hostnames now names the new primary: links use it.
      expect((await resolveTenantByHost(host('leden'))).primaryHostname).toBe(host('leden'));
      const canonical = after.find((d) => d.kind === 'CANONICAL')!;
      expect((await resolveTenantByHost(canonical.hostname)).primaryHostname).toBe(host('leden'));
    }
  });

  it('removing the primary falls back to the built-in address; the built-in one is protected', async () => {
    const domains = (await listDomains(a.boardCtx)).domains;
    await expect(removeDomain(a.boardCtx, canonicalA)).rejects.toMatchObject({
      code: 'domain.canonical_protected',
    });

    const primary = domains.find((d) => d.isPrimary)!;
    expect(primary.kind).toBe('CUSTOM');
    await removeDomain(a.boardCtx, primary.id);
    const after = (await listDomains(a.boardCtx)).domains;
    expect(after.find((d) => d.kind === 'CANONICAL')?.isPrimary).toBe(true);
    expect(after.find((d) => d.id === primary.id)).toBeUndefined();
    expect(await isHostnameServed(primary.hostname)).toBe(false);
  });

  it('enforces the per-association limit', async () => {
    const existing = (await listDomains(a.boardCtx)).domains.filter(
      (d) => d.kind === 'CUSTOM',
    ).length;
    for (let i = existing; i < MAX_CUSTOM_DOMAINS; i += 1) {
      await addDomain(a.boardCtx, { hostname: host(`fill${i}`) });
    }
    await expect(addDomain(a.boardCtx, { hostname: host('overflow') })).rejects.toMatchObject({
      code: 'domain.limit_reached',
    });
  });

  it('the sweep verifies when DNS arrives and gives up after a week', async () => {
    const list = (await listDomains(a.boardCtx)).domains.filter(
      (d) => d.hostname.startsWith('fill') && d.status === 'PENDING',
    );
    const [willVerify, stale] = [list[0]!, list[1]!];
    publish(willVerify);
    await systemClient().tenantDomain.update({
      where: { id: stale.id },
      data: { createdAt: new Date(Date.now() - 8 * 86_400_000) },
    });

    const verified = await retryPendingDomains();
    expect(verified).toBeGreaterThanOrEqual(1);
    const after = (await listDomains(a.boardCtx)).domains;
    expect(after.find((d) => d.id === willVerify.id)?.status).toBe('VERIFIED');
    expect(after.find((d) => d.id === stale.id)?.status).toBe('FAILED');

    // A manual re-check still works after the sweep gave up.
    publish(stale);
    expect((await verifyDomain(a.boardCtx, stale.id)).status).toBe('VERIFIED');
  });

  it('the TLS hook ignores suspended associations and unknown names', async () => {
    const hostname = (await listDomains(a.boardCtx)).domains.find(
      (d) => d.kind === 'CUSTOM' && d.status === 'VERIFIED',
    )!.hostname;
    expect(await isHostnameServed(hostname)).toBe(true);
    expect(await isHostnameServed(`${hostname.toUpperCase()}.`)).toBe(true);
    expect(await isHostnameServed('never-seen.club.nl')).toBe(false);
    expect(await isHostnameServed('')).toBe(false);

    await systemClient().tenant.update({
      where: { id: a.tenant.id },
      data: { status: 'SUSPENDED' },
    });
    expect(await isHostnameServed(hostname)).toBe(false);
    await systemClient().tenant.update({ where: { id: a.tenant.id }, data: { status: 'ACTIVE' } });
  });

  it('demo tenants cannot change domains, and the TLS hook never serves their hosts', async () => {
    const existing = (await listDomains(a.boardCtx)).domains.find(
      (d) => d.kind === 'CUSTOM' && d.status === 'VERIFIED',
    )!;
    await systemClient().tenant.update({ where: { id: a.tenant.id }, data: { isDemo: true } });
    forgetDemoCache(a.tenant.id);
    try {
      await expect(addDomain(a.boardCtx, { hostname: host('demo') })).rejects.toMatchObject({
        code: 'demo_restricted',
      });
      await expect(verifyDomain(a.boardCtx, existing.id)).rejects.toMatchObject({
        code: 'demo_restricted',
      });
      await expect(setPrimaryDomain(a.boardCtx, existing.id)).rejects.toMatchObject({
        code: 'demo_restricted',
      });
      await expect(removeDomain(a.boardCtx, existing.id)).rejects.toMatchObject({
        code: 'demo_restricted',
      });
      expect(await isHostnameServed(existing.hostname)).toBe(false);
      // Reading stays possible.
      await expect(listDomains(a.boardCtx)).resolves.toBeTruthy();
    } finally {
      await systemClient().tenant.update({ where: { id: a.tenant.id }, data: { isDemo: false } });
      forgetDemoCache(a.tenant.id);
    }
    expect(await isHostnameServed(existing.hostname)).toBe(true);
  });
});

// Keep the env cache honest for other test files in the same worker.
afterAll(() => resetEnvCache());
