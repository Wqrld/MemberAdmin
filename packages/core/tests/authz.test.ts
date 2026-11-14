import { PERMISSIONS, SYSTEM_ROLES } from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { assertPermission, assertSelfOrPermission, can, isSelf } from '../src/authz';
import { ANONYMOUS_ACTOR, SYSTEM_ACTOR, type Actor, type ServiceContext } from '../src/context';
import { ForbiddenError } from '../src/errors';
import { diffFields } from '../src/services/audit-service';

const member = (permissions: string[], memberId = 'm1'): Actor => ({
  type: 'MEMBER',
  memberId,
  label: 'Test Member',
  roles: ['member'],
  permissions: permissions as never,
  sessionId: 's1',
});

const contextFor = (actor: Actor): ServiceContext => ({
  actor,
  requestId: 'r1',
  tenant: {
    id: 't1',
    slug: 'demo',
    name: 'Demo',
    timezone: 'Europe/Amsterdam',
    locale: 'nl-NL',
    currency: 'EUR',
    requiresApproval: true,
  },
});

describe('can', () => {
  it('grants what the actor holds and nothing more', () => {
    const actor = member([PERMISSIONS.ACTIVITIES_READ]);
    expect(can(actor, PERMISSIONS.ACTIVITIES_READ)).toBe(true);
    expect(can(actor, PERMISSIONS.MEMBERS_READ)).toBe(false);
  });

  it('denies everything to an anonymous caller', () => {
    // The regression that matters: anonymous must never be conflated with
    // SYSTEM, which holds every permission.
    for (const permission of Object.values(PERMISSIONS)) {
      expect(can(ANONYMOUS_ACTOR, permission)).toBe(false);
    }
  });

  it('grants everything to internal actors', () => {
    expect(can(SYSTEM_ACTOR, PERMISSIONS.PAYMENTS_MANAGE)).toBe(true);
    expect(
      can({ type: 'PLATFORM_ADMIN', adminId: 'a1', label: 'ops' }, PERMISSIONS.AUDIT_READ),
    ).toBe(true);
  });

  it('scopes an API key to its own permissions', () => {
    const key: Actor = {
      type: 'API_KEY',
      apiKeyId: 'k1',
      label: 'import',
      permissions: [PERMISSIONS.MEMBERS_READ],
    };
    expect(can(key, PERMISSIONS.MEMBERS_READ)).toBe(true);
    expect(can(key, PERMISSIONS.MEMBERS_WRITE)).toBe(false);
  });
});

describe('assertSelfOrPermission', () => {
  it('lets a member act on their own record without any permission', () => {
    const ctx = contextFor(member([]));
    expect(() => assertSelfOrPermission(ctx, 'm1', PERMISSIONS.MEMBERS_WRITE)).not.toThrow();
  });

  it('blocks acting on someone else without the permission', () => {
    const ctx = contextFor(member([]));
    expect(() => assertSelfOrPermission(ctx, 'm2', PERMISSIONS.MEMBERS_WRITE)).toThrow(
      ForbiddenError,
    );
  });

  it('allows the board to act on anyone', () => {
    const ctx = contextFor(member([PERMISSIONS.MEMBERS_WRITE]));
    expect(() => assertSelfOrPermission(ctx, 'm2', PERMISSIONS.MEMBERS_WRITE)).not.toThrow();
  });

  it('reports the missing permission in the error', () => {
    const ctx = contextFor(member([]));
    expect(() => assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE)).toThrow(/payments:manage/);
  });

  it('never treats a non-member actor as "self"', () => {
    expect(isSelf(ANONYMOUS_ACTOR, 'm1')).toBe(false);
    expect(isSelf(SYSTEM_ACTOR, 'm1')).toBe(false);
  });
});

describe('system roles', () => {
  it('gives the board every permission and a plain member almost none', () => {
    const board = SYSTEM_ROLES.find((role) => role.key === 'board')!;
    const plain = SYSTEM_ROLES.find((role) => role.key === 'member')!;
    expect(board.permissions).toContain(PERMISSIONS.SETTINGS_MANAGE);
    expect(plain.permissions).not.toContain(PERMISSIONS.MEMBERS_READ);
    expect(plain.isDefault).toBe(true);
  });

  it('has exactly one default role, so approval cannot be ambiguous', () => {
    expect(SYSTEM_ROLES.filter((role) => role.isDefault)).toHaveLength(1);
  });
});

describe('diffFields', () => {
  it('records only what changed', () => {
    const changes = diffFields({ a: 1, b: 'x' }, { a: 1, b: 'y' });
    expect(changes).toEqual({ before: { b: 'x' }, after: { b: 'y' } });
  });

  it('returns null when nothing changed, so no audit row is written', () => {
    expect(diffFields({ a: 1 }, { a: 1 })).toBeNull();
    expect(diffFields({ a: 1 }, {})).toBeNull();
  });

  it('compares dates by value, not identity', () => {
    const before = { at: new Date('2026-01-01T00:00:00Z') };
    expect(diffFields(before, { at: new Date('2026-01-01T00:00:00Z') })).toBeNull();
    expect(diffFields(before, { at: new Date('2026-01-02T00:00:00Z') })).not.toBeNull();
  });

  it('ignores undefined, which is how "field not supplied" arrives', () => {
    expect(diffFields({ a: 1 }, { a: undefined })).toBeNull();
  });
});
