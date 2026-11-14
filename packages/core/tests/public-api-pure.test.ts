import {
  API_VERSIONS,
  EVENT_ALIASES,
  EVENT_TYPES,
  LATEST_API_VERSION,
  OLDEST_API_VERSION,
  apiVersionAtLeast,
  createApiKeySchema,
  expandEvent,
  fieldsQuerySchema,
  isApiVersion,
  personListQuerySchema,
} from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { applyFields, parseExpand } from '../src/public-api/shape';

describe('sparse fieldsets and expansion', () => {
  const resource = { id: '1', email: 'a@b.c', status: 'ACTIVE', memberships: [] };
  const keys = ['id', 'email', 'status', 'memberships'] as const;

  it('keeps id and the requested fields only', () => {
    expect(applyFields(resource, ['email'], keys)).toEqual({ id: '1', email: 'a@b.c' });
    expect(applyFields(resource, undefined, keys)).toEqual(resource);
  });

  it('rejects unknown fields and expansions instead of ignoring them', () => {
    expect(() => applyFields(resource, ['iban'], keys)).toThrow(/Unknown fields: iban/);
    expect(() => parseExpand(['groups', 'bogus'], ['groups'] as const)).toThrow(
      /Unknown expand: bogus/,
    );
    expect([...parseExpand(['groups'], ['groups', 'consents'] as const)]).toEqual(['groups']);
  });

  it('parses comma separated query parameters', () => {
    expect(fieldsQuerySchema.parse(' email, status ,')).toEqual(['email', 'status']);
    const q = personListQuerySchema.parse({ expand: 'memberships,groups', fields: 'email' });
    expect(q.expand).toEqual(['memberships', 'groups']);
    expect(personListQuerySchema.safeParse({ fields: 'a b' }).success).toBe(false);
  });
});

describe('api versions', () => {
  it('has an ordered registry and a latest version', () => {
    expect([...API_VERSIONS]).toEqual([...API_VERSIONS].sort());
    expect(LATEST_API_VERSION).toBe(API_VERSIONS.at(-1));
    expect(isApiVersion('2026-11-02')).toBe(true);
    expect(isApiVersion('2020-01-01')).toBe(false);
    expect(apiVersionAtLeast('2026-11-02', OLDEST_API_VERSION)).toBe(true);
    expect(apiVersionAtLeast('2026-11-01', '2026-11-02')).toBe(false);
  });

  it('API key creation accepts role, tiers and a pinned version', () => {
    const parsed = createApiKeySchema.parse({
      name: 'k',
      roleId: '01a19e43-ba09-73c1-837c-e53b900370cb',
      membershipTierIds: ['01a19e43-ba26-7832-9b58-1af302e64022'],
      apiVersion: '2026-11-02',
    });
    expect(parsed.scopes).toEqual([]);
    // old clients that send only name + scopes keep working
    expect(
      createApiKeySchema.parse({ name: 'k', scopes: ['members:read'] }).membershipTierIds,
    ).toEqual([]);
    expect(createApiKeySchema.safeParse({ name: 'k', apiVersion: '1999-01-01' }).success).toBe(
      false,
    );
  });
});

describe('webhook event catalogue', () => {
  it('aliases point at catalogued events', () => {
    for (const [source, aliases] of Object.entries(EVENT_ALIASES)) {
      expect(EVENT_TYPES).toContain(source);
      for (const alias of aliases!) expect(EVENT_TYPES).toContain(alias);
    }
  });

  it('fans an internal event out to its integration-facing names with discriminators', () => {
    expect(expandEvent('member.created', { memberId: 'm' }).map((e) => e.type)).toEqual([
      'member.created',
      'person.created',
    ]);
    const decided = expandEvent('member.rejected', { memberId: 'm' }).find(
      (e) => e.type === 'application.decided',
    );
    expect(decided?.data).toMatchObject({ decision: 'REJECTED', memberId: 'm' });
    const consent = expandEvent('consent.withdrawn', {}).find((e) => e.type === 'consent.changed');
    expect(consent?.data).toMatchObject({ given: false });
    const ms = expandEvent('membership.cancelled', {}).find((e) => e.type === 'membership.changed');
    expect(ms?.data).toMatchObject({ change: 'cancelled' });
    expect(expandEvent('invoice.paid', {})).toHaveLength(1);
  });
});
