import { z } from 'zod';
import { isAvailable, type Maturity, type Release } from './release';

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
  'expenses',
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
  /** Who may see it in production (docs/production-mode.md). Required: a new module picks a level. */
  maturity: Maturity;
}

export const MODULES: ModuleDef[] = [
  { key: 'activities', group: 'activities', requires: [], defaultOn: true, maturity: 'stable' },
  {
    key: 'checkin',
    group: 'activities',
    requires: ['activities'],
    defaultOn: false,
    maturity: 'beta',
  },
  {
    key: 'teams',
    group: 'activities',
    requires: ['activities'],
    defaultOn: false,
    maturity: 'beta',
  },
  { key: 'committees', group: 'association', requires: [], defaultOn: true, maturity: 'stable' },
  { key: 'resignations', group: 'association', requires: [], defaultOn: true, maturity: 'stable' },
  { key: 'memberImport', group: 'association', requires: [], defaultOn: true, maturity: 'stable' },
  { key: 'sponsors', group: 'association', requires: [], defaultOn: false, maturity: 'beta' },
  { key: 'invoicing', group: 'finance', requires: [], defaultOn: true, maturity: 'stable' },
  { key: 'dues', group: 'finance', requires: ['invoicing'], defaultOn: true, maturity: 'stable' },
  {
    key: 'onlinePayments',
    group: 'finance',
    requires: ['invoicing'],
    defaultOn: false,
    maturity: 'beta',
  },
  // After onlinePayments: MODULES is ordered so prerequisites come first.
  {
    key: 'ticketing',
    group: 'activities',
    requires: ['activities', 'onlinePayments'],
    defaultOn: false,
    maturity: 'beta',
  },
  {
    key: 'signupPayment',
    group: 'finance',
    requires: ['onlinePayments', 'dues'],
    defaultOn: false,
    maturity: 'beta',
  },
  { key: 'sepa', group: 'finance', requires: ['invoicing'], defaultOn: false, maturity: 'stable' },
  { key: 'bank', group: 'finance', requires: ['invoicing'], defaultOn: false, maturity: 'stable' },
  {
    key: 'tab',
    group: 'finance',
    requires: ['activities', 'invoicing'],
    defaultOn: false,
    maturity: 'beta',
  },
  // Expense claims: payouts need the association's IBAN (billing settings) but not `sepa`;
  // billing settings and the journal export (which carries expense rows) belong to `invoicing`.
  {
    key: 'expenses',
    group: 'finance',
    requires: ['invoicing'],
    defaultOn: false,
    maturity: 'beta',
  },
  { key: 'campaigns', group: 'communication', requires: [], defaultOn: true, maturity: 'stable' },
  { key: 'customDomains', group: 'platform', requires: [], defaultOn: false, maturity: 'beta' },
  { key: 'publicApi', group: 'platform', requires: [], defaultOn: false, maturity: 'beta' },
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
 * Whether production mode lets this association see `key`: its own maturity
 * allows it and so does every prerequisite's, recursively. A module whose
 * prerequisite is hidden is hidden as well, not merely off, so it is never
 * offered with a switch that cannot work.
 */
export function isModuleAvailable(key: ModuleKey, release: Release): boolean {
  const def = moduleDef(key);
  return isAvailable(def, release) && def.requires.every((dep) => isModuleAvailable(dep, release));
}

/** The modules this association may see, in `MODULES` order. */
export function availableModules(release: Release): ModuleKey[] {
  return MODULES.filter((def) => isModuleAvailable(def.key, release)).map((def) => def.key);
}

/**
 * The effective set from what is stored on the tenant.
 *
 * `null` (never configured) means everything on. Unknown keys are ignored and
 * missing keys take their default, so adding a module later needs no data
 * migration. A module whose prerequisite is off counts as off, whatever was
 * stored: the dependency graph is enforced here, not only on save.
 *
 * Production mode applies on top: a module the release hides counts as off
 * (its stored value is kept), and prerequisites are settled afterwards, so a
 * hidden `onlinePayments` also switches off `ticketing` and `signupPayment`.
 */
export function resolveModules(stored: unknown, release: Release): ModuleSet {
  const set = storedModules(stored);
  for (const key of MODULE_KEYS) {
    if (set[key] && !isAvailable(moduleDef(key), release)) set[key] = false;
  }
  // MODULES is ordered so prerequisites come first; one pass settles chains.
  for (const def of MODULES) {
    if (set[def.key] && def.requires.some((dep) => !set[dep])) set[def.key] = false;
  }
  return set;
}

/** What the association chose, before prerequisites and the release are applied. */
export function storedModules(stored: unknown): ModuleSet {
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
  return set;
}

/** Only the keys the release shows: what the bootstrap and the settings page get. */
export function visibleModules(set: ModuleSet, release: Release): Partial<ModuleSet> {
  return Object.fromEntries(
    availableModules(release).map((key) => [key, set[key]]),
  ) as Partial<ModuleSet>;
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

/**
 * Partial on purpose: the settings page only knows the modules production mode
 * shows, and the service merges what is sent into the stored set.
 */
export const updateModulesSchema = z.object({
  modules: z
    .object(
      Object.fromEntries(MODULE_KEYS.map((k) => [k, z.boolean()])) as Record<
        ModuleKey,
        z.ZodBoolean
      >,
    )
    .partial(),
});
export type UpdateModulesInput = z.infer<typeof updateModulesSchema>;

/** `GET /settings/modules`: only the modules the release shows; hidden keys are left out. */
export interface ModulesView {
  modules: Partial<ModuleSet>;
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
  { prefix: '/expenses', module: 'expenses' },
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
