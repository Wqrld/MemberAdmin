import { describe, expect, it } from 'vitest';
import {
  ALL_MODULES_ON,
  DEV_RELEASE,
  EVENT_MODULES,
  FEATURES,
  FEATURE_KEYS,
  MODULES,
  MODULE_KEYS,
  PRODUCTION_RELEASE,
  availableModules,
  describeReleaseSurface,
  featureForPath,
  hiddenByDefault,
  isAvailable,
  isEventAvailable,
  isModuleAvailable,
  resolveFeatures,
  resolveModules,
  visibleFeatures,
  visibleModules,
  type Release,
} from '../src';

const prod = (...betaKeys: string[]): Release => ({ productionMode: true, betaKeys });

describe('isAvailable', () => {
  it.each([
    ['stable', false, [], true],
    ['beta', false, [], true],
    ['experimental', false, [], true],
    ['stable', true, [], true],
    ['beta', true, [], false],
    ['beta', true, ['x'], true],
    ['beta', true, ['other'], false],
    ['experimental', true, [], false],
    ['experimental', true, ['x'], false],
  ] as const)(
    '%s, production mode %s, beta keys %j -> %s',
    (maturity, productionMode, betaKeys, expected) => {
      expect(isAvailable({ key: 'x', maturity }, { productionMode, betaKeys })).toBe(expected);
    },
  );
});

describe('resolveModules with a release', () => {
  it('shows everything with production mode off', () => {
    expect(resolveModules(null, DEV_RELEASE)).toEqual(ALL_MODULES_ON);
    expect(availableModules(DEV_RELEASE)).toEqual(MODULES.map((m) => m.key));
    expect(FEATURE_KEYS.every((key) => resolveFeatures(ALL_MODULES_ON, DEV_RELEASE)[key])).toBe(
      true,
    );
  });

  it('switches off beta modules that were not opted in, keeping stable ones', () => {
    const set = resolveModules(null, PRODUCTION_RELEASE);
    for (const def of MODULES) expect(set[def.key], def.key).toBe(def.maturity === 'stable');
  });

  it('shows an opted-in beta module, and only to that association', () => {
    expect(resolveModules(null, prod('teams')).teams).toBe(true);
    expect(resolveModules(null, prod('sponsors')).teams).toBe(false);
  });

  it('respects what the association stored for an opted-in module', () => {
    expect(resolveModules({ teams: false }, prod('teams')).teams).toBe(false);
  });

  it('hides dependents of a hidden prerequisite, even when they are opted in', () => {
    const release = prod('ticketing', 'signupPayment');
    const set = resolveModules(null, release);
    expect(set.ticketing).toBe(false);
    expect(set.signupPayment).toBe(false);
    expect(isModuleAvailable('ticketing', release)).toBe(false);
    expect(visibleModules(set, release)).not.toHaveProperty('ticketing');

    const withPayments = prod('onlinePayments', 'ticketing');
    expect(resolveModules(null, withPayments).ticketing).toBe(true);
    expect(isModuleAvailable('ticketing', withPayments)).toBe(true);
  });

  it('never shows an experimental key, opted in or not', () => {
    expect(isAvailable({ key: 'publicDemo', maturity: 'experimental' }, prod('publicDemo'))).toBe(
      false,
    );
    expect(
      visibleFeatures(resolveFeatures(ALL_MODULES_ON, prod('publicDemo')), prod('publicDemo')),
    ).not.toHaveProperty('publicDemo');
  });

  it('leaves hidden keys out of the visible sets', () => {
    const release = prod('expenses');
    const visible = visibleModules(resolveModules(null, release), release);
    expect(Object.keys(visible).sort()).toEqual(
      MODULES.filter((m) => m.maturity === 'stable' || m.key === 'expenses')
        .map((m) => m.key)
        .sort(),
    );
  });
});

describe('features', () => {
  it('turns a feature off with its module, and hides it with a hidden module', () => {
    const release = prod('receiptReader', 'expenses');
    expect(resolveFeatures({ ...ALL_MODULES_ON, expenses: false }, release).receiptReader).toBe(
      false,
    );
    expect(resolveFeatures(ALL_MODULES_ON, release).receiptReader).toBe(true);
    // Opted in to the feature but not to its (beta) module: hidden entirely.
    const without = prod('receiptReader');
    expect(visibleFeatures(resolveFeatures(ALL_MODULES_ON, without), without)).not.toHaveProperty(
      'receiptReader',
    );
  });

  it('maps feature routes', () => {
    expect(featureForPath('/demo/start')).toBe('publicDemo');
    expect(featureForPath('/settings/privacy')).toBe('privacyMode');
    expect(featureForPath('/settings/modules')).toBeNull();
  });

  it('only lists features of known modules', () => {
    for (const def of FEATURES) if (def.module) expect(MODULE_KEYS).toContain(def.module);
  });
});

describe('events and modules', () => {
  it('offers an event exactly when its module is available', () => {
    expect(isEventAvailable('member.created', PRODUCTION_RELEASE)).toBe(true);
    for (const [type, module] of Object.entries(EVENT_MODULES)) {
      for (const release of [DEV_RELEASE, PRODUCTION_RELEASE, prod('teams')]) {
        expect(isEventAvailable(type, release), type).toBe(isModuleAvailable(module, release));
      }
    }
  });
});

describe('production surface', () => {
  it('has no stable module that needs a non-stable one', () => {
    for (const def of MODULES.filter((m) => m.maturity === 'stable')) {
      for (const dep of def.requires) {
        expect(MODULES.find((m) => m.key === dep)?.maturity, `${def.key} needs ${dep}`).toBe(
          'stable',
        );
      }
    }
  });

  // Promoting or demoting anything changes this snapshot: review it like code.
  it('matches the reviewed surface', () => {
    expect(describeReleaseSurface()).toMatchSnapshot();
    expect(hiddenByDefault()).toMatchSnapshot();
  });
});
