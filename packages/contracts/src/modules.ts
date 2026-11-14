import { z } from 'zod';

/**
 * Optional parts of the product an association can switch on or off.
 *
 * One list shared by the API (route guard, worker jobs), the bootstrap and the
 * SPA (navigation, settings page), so a module that is off is gone everywhere.
 * Switching a module off hides it and refuses its routes; its data is kept and
 * comes back when the module is switched on again.
 *
 * Not listed here, because every association needs them: members, roles,
 * invites and handovers, groups and tags, custom fields, membership tiers,
 * sign-up forms and approvals, consents, settings, branding, audit log and exports.
 */

export const MODULE_KEYS = [
  'activities',
  'checkin',
  'ticketing',
  'teams',
  'committees',
  'invoicing',
  'dues',
  'onlinePayments',
  'signupPayment',
  'sepa',
  'bank',
  'tab',
  'campaigns',
  'resignations',
  'sponsors',
  'memberImport',
  'customDomains',
  'publicApi',
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];
export const moduleKeySchema = z.enum(MODULE_KEYS);

export type ModuleGroup = 'activities' | 'association' | 'finance' | 'communication' | 'platform';
export const MODULE_GROUPS: ModuleGroup[] = [
  'activities',
  'association',
  'finance',
  'communication',
  'platform',
];

export interface ModuleDef {
  key: ModuleKey;
  group: ModuleGroup;
  /** Modules that must be on for this one to work. Checked on save and at resolve time. */
  requires: ModuleKey[];
  /** State for a newly created association. */
  defaultOn: boolean;
}

export const MODULES: ModuleDef[] = [
  { key: 'activities', group: 'activities', requires: [], defaultOn: true },
  { key: 'checkin', group: 'activities', requires: ['activities'], defaultOn: false },
  { key: 'teams', group: 'activities', requires: ['activities'], defaultOn: false },
  { key: 'committees', group: 'association', requires: [], defaultOn: true },
  { key: 'resignations', group: 'association', requires: [], defaultOn: true },
  { key: 'memberImport', group: 'association', requires: [], defaultOn: true },
  { key: 'sponsors', group: 'association', requires: [], defaultOn: false },
  { key: 'invoicing', group: 'finance', requires: [], defaultOn: true },
  { key: 'dues', group: 'finance', requires: ['invoicing'], defaultOn: true },
  { key: 'onlinePayments', group: 'finance', requires: ['invoicing'], defaultOn: false },
  // After onlinePayments: MODULES is ordered so prerequisites come first.
  {
    key: 'ticketing',
    group: 'activities',
    requires: ['activities', 'onlinePayments'],
    defaultOn: false,
  },
  {
    key: 'signupPayment',
    group: 'finance',
    requires: ['onlinePayments', 'dues'],
    defaultOn: false,
  },
  { key: 'sepa', group: 'finance', requires: ['invoicing'], defaultOn: false },
  { key: 'bank', group: 'finance', requires: ['invoicing'], defaultOn: false },
  { key: 'tab', group: 'finance', requires: ['activities', 'invoicing'], defaultOn: false },
  { key: 'campaigns', group: 'communication', requires: [], defaultOn: true },
  { key: 'customDomains', group: 'platform', requires: [], defaultOn: false },
  { key: 'publicApi', group: 'platform', requires: [], defaultOn: false },
];

export type ModuleSet = Record<ModuleKey, boolean>;

const MODULE_BY_KEY = new Map(MODULES.map((m) => [m.key, m]));

export function moduleDef(key: ModuleKey): ModuleDef {
  return MODULE_BY_KEY.get(key)!;
}

/** Every module on: associations created before modules existed keep what they had. */
export const ALL_MODULES_ON: ModuleSet = Object.fromEntries(
  MODULE_KEYS.map((k) => [k, true]),
) as ModuleSet;

/** The set a newly provisioned association starts with. */
export const DEFAULT_MODULES: ModuleSet = Object.fromEntries(
  MODULES.map((m) => [m.key, m.defaultOn]),
) as ModuleSet;

/**
 * The effective set from what is stored on the tenant.
 *
 * `null` (never configured) means everything on. Unknown keys are ignored and
 * missing keys take their default, so adding a module later needs no data
 * migration. A module whose prerequisite is off counts as off, whatever was
 * stored: the dependency graph is enforced here, not only on save.
 */
export function resolveModules(stored: unknown): ModuleSet {
  const raw =
    stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : null;
  const set = { ...(raw ? DEFAULT_MODULES : ALL_MODULES_ON) };
  if (raw) {
    for (const key of MODULE_KEYS) {
      if (typeof raw[key] === 'boolean') set[key] = raw[key];
    }
  }
  // MODULES is ordered so prerequisites come first; one pass settles chains.
  for (const def of MODULES) {
    if (set[def.key] && def.requires.some((dep) => !set[dep])) set[def.key] = false;
  }
  return set;
}

/** Modules that are on but miss a prerequisite. Empty = a valid set. */
export function moduleConflicts(set: ModuleSet): Array<{ key: ModuleKey; missing: ModuleKey[] }> {
  return MODULES.filter((def) => set[def.key])
    .map((def) => ({ key: def.key, missing: def.requires.filter((dep) => !set[dep]) }))
    .filter((conflict) => conflict.missing.length > 0);
}

/** Modules that depend on `key`, directly or through another module. */
export function dependentsOf(key: ModuleKey): ModuleKey[] {
  const out = new Set<ModuleKey>();
  const visit = (k: ModuleKey) => {
    for (const def of MODULES) {
      if (def.requires.includes(k) && !out.has(def.key)) {
        out.add(def.key);
        visit(def.key);
      }
    }
  };
  visit(key);
  return [...out];
}

export const updateModulesSchema = z.object({
  modules: z.object(
    Object.fromEntries(MODULE_KEYS.map((k) => [k, z.boolean()])) as Record<ModuleKey, z.ZodBoolean>,
  ),
});
export type UpdateModulesInput = z.infer<typeof updateModulesSchema>;

/** `GET /settings/modules`. */
export interface ModulesView {
  modules: ModuleSet;
}

/**
 * Which module an API path belongs to, for the route guard. Paths are relative
 * to `/api`. The most specific prefix wins; anything not listed is core.
 *
 * Kept next to the module list so adding a module and gating its routes is one
 * change. A method filter narrows an entry to reads or writes when a path is
 * shared (none needed yet).
 */
export const MODULE_ROUTES: Array<{ prefix: string; module: ModuleKey }> = [
  { prefix: '/activities', module: 'activities' },
  { prefix: '/calendar', module: 'activities' },
  { prefix: '/checkin', module: 'checkin' },
  { prefix: '/tickets', module: 'ticketing' },
  { prefix: '/teams', module: 'teams' },
  { prefix: '/committees', module: 'committees' },
  { prefix: '/billing/tab', module: 'tab' },
  { prefix: '/billing/journal', module: 'invoicing' },
  { prefix: '/billing/dues-rules', module: 'dues' },
  { prefix: '/billing/runs', module: 'dues' },
  { prefix: '/billing/checkout', module: 'onlinePayments' },
  { prefix: '/billing', module: 'invoicing' },
  { prefix: '/finance/mandates', module: 'sepa' },
  { prefix: '/finance/collections', module: 'sepa' },
  { prefix: '/finance/bank', module: 'bank' },
  { prefix: '/finance', module: 'invoicing' },
  { prefix: '/members/me/mandate', module: 'sepa' },
  { prefix: '/members/me/resignation', module: 'resignations' },
  { prefix: '/members/application-payments', module: 'signupPayment' },
  { prefix: '/resignations', module: 'resignations' },
  { prefix: '/pay', module: 'onlinePayments' },
  { prefix: '/signup-payment', module: 'signupPayment' },
  { prefix: '/settings/billing', module: 'invoicing' },
  { prefix: '/sponsors', module: 'sponsors' },
  { prefix: '/imports', module: 'memberImport' },
  { prefix: '/campaigns', module: 'campaigns' },
  { prefix: '/tenant/domains', module: 'customDomains' },
  { prefix: '/api-keys', module: 'publicApi' },
  { prefix: '/webhooks', module: 'publicApi' },
  { prefix: '/v1', module: 'publicApi' },
];

const SORTED_ROUTES = [...MODULE_ROUTES].sort((a, b) => b.prefix.length - a.prefix.length);

/** The module guarding `path` (relative to `/api`), or null for core routes. */
export function moduleForPath(path: string): ModuleKey | null {
  for (const route of SORTED_ROUTES) {
    if (path === route.prefix || path.startsWith(`${route.prefix}/`)) return route.module;
  }
  return null;
}
