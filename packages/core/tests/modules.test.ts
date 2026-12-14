import {
  ALL_MODULES_ON,
  DEFAULT_MODULES,
  MODULES,
  MODULE_KEYS,
  dependentsOf,
  moduleConflicts,
  moduleForPath,
  resolveModules,
  DEV_RELEASE,
} from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';

describe('module set resolution', () => {
  it('treats a never-configured association as having everything on', () => {
    expect(resolveModules(null, DEV_RELEASE)).toEqual(ALL_MODULES_ON);
    expect(resolveModules(undefined, DEV_RELEASE)).toEqual(ALL_MODULES_ON);
  });

  it('fills keys missing from a stored set with their defaults', () => {
    const set = resolveModules({ sponsors: true }, DEV_RELEASE);
    expect(set.sponsors).toBe(true);
    expect(set.activities).toBe(DEFAULT_MODULES.activities);
    expect(set.publicApi).toBe(DEFAULT_MODULES.publicApi);
  });

  it('switches a module off when a prerequisite is off, even through a chain', () => {
    const set = resolveModules({ ...ALL_MODULES_ON, invoicing: false }, DEV_RELEASE);
    for (const key of ['dues', 'onlinePayments', 'signupPayment', 'sepa', 'bank', 'tab'] as const) {
      expect(set[key], key).toBe(false);
    }
    expect(set.activities).toBe(true);
  });

  it('ignores junk in the stored value', () => {
    expect(resolveModules({ activities: 'yes', bogus: true }, DEV_RELEASE)).toEqual(
      DEFAULT_MODULES,
    );
    expect(resolveModules([1, 2], DEV_RELEASE)).toEqual(ALL_MODULES_ON);
  });

  it('lists prerequisites before the modules that need them', () => {
    const seen = new Set<string>();
    for (const def of MODULES) {
      for (const dep of def.requires) expect(seen.has(dep), `${def.key} needs ${dep}`).toBe(true);
      seen.add(def.key);
    }
    expect([...seen].sort()).toEqual([...MODULE_KEYS].sort());
  });

  it('ships defaults without conflicts', () => {
    expect(moduleConflicts(DEFAULT_MODULES)).toEqual([]);
    expect(moduleConflicts(ALL_MODULES_ON)).toEqual([]);
  });

  it('reports a module that is on without its prerequisite', () => {
    expect(moduleConflicts({ ...ALL_MODULES_ON, onlinePayments: false })).toEqual([
      { key: 'ticketing', missing: ['onlinePayments'] },
      { key: 'signupPayment', missing: ['onlinePayments'] },
    ]);
  });

  it('finds dependents transitively', () => {
    expect(dependentsOf('onlinePayments')).toEqual(['ticketing', 'signupPayment']);
    expect(dependentsOf('invoicing').sort()).toEqual(
      [
        'bank',
        'dues',
        'expenses',
        'onlinePayments',
        'sepa',
        'signupPayment',
        'tab',
        'ticketing',
      ].sort(),
    );
  });
});

describe('module route mapping', () => {
  it.each([
    ['/activities', 'activities'],
    ['/activities/abc/signups', 'activities'],
    ['/billing/tab/runs', 'tab'],
    ['/billing/runs/preview', 'dues'],
    ['/billing/invoices/me', 'invoicing'],
    ['/billing/checkout', 'onlinePayments'],
    ['/finance/collections/1', 'sepa'],
    ['/finance/bank/unmatched', 'bank'],
    ['/finance/debtors', 'invoicing'],
    ['/members/me/mandate', 'sepa'],
    ['/members/me/resignation', 'resignations'],
    ['/tenant/domains/1/verify', 'customDomains'],
    ['/v1/people', 'publicApi'],
  ] as const)('%s belongs to %s', (path, module) => {
    expect(moduleForPath(path)).toBe(module);
  });

  it.each([
    '/tenant/bootstrap',
    '/members',
    '/members/me',
    '/settings/modules',
    '/tiers',
    '/signup-forms/public',
    '/activitiesx',
  ])('%s is core', (path) => {
    expect(moduleForPath(path)).toBeNull();
  });
});
