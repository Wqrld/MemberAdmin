import type { ImportPreset } from './imports';
import {
  MODULES,
  availableModules,
  isModuleAvailable,
  type ModuleKey,
  type ModuleSet,
} from './modules';
import { MATURITIES, isAvailable, type Maturity, type Release } from './release';

/**
 * Features: things smaller than a module that can be unfinished on their own
 * (docs/production-mode.md). Each has a maturity level like a module; one that
 * lives inside a module is off whenever that module is off or hidden.
 *
 * New work starts as `experimental`. Adding a key is a code change that gets
 * reviewed like any other.
 */
export const FEATURE_KEYS = [
  'importCongressus',
  'importConscribo',
  'receiptReader',
  'pwaInstall',
  'privacyMode',
  'publicDemo',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export interface FeatureDef {
  key: FeatureKey;
  maturity: Maturity;
  /** The module it lives in, if any. */
  module?: ModuleKey;
}

export const FEATURES: FeatureDef[] = [
  // The Congressus preset on the import page (confidence medium).
  { key: 'importCongressus', maturity: 'beta', module: 'memberImport' },
  // The Conscribo preset (confidence low).
  { key: 'importConscribo', maturity: 'beta', module: 'memberImport' },
  // OCR pre-fill on expense receipts (Tesseract / pdf.js).
  { key: 'receiptReader', maturity: 'beta', module: 'expenses' },
  // "Install app" menu item, install prompt, offline caching opt-in.
  { key: 'pwaInstall', maturity: 'beta' },
  // The privacy-mode card in settings (terms text not snapshotted yet).
  { key: 'privacyMode', maturity: 'beta' },
  // The `/demo` sandbox entry.
  { key: 'publicDemo', maturity: 'experimental' },
];

export type FeatureSet = Record<FeatureKey, boolean>;

const FEATURE_BY_KEY = new Map(FEATURES.map((f) => [f.key, f]));

export function featureDef(key: FeatureKey): FeatureDef {
  return FEATURE_BY_KEY.get(key)!;
}

/** Whether production mode lets this association see `key` (its module included). */
export function isFeatureAvailable(key: FeatureKey, release: Release): boolean {
  const def = featureDef(key);
  return isAvailable(def, release) && (!def.module || isModuleAvailable(def.module, release));
}

export function availableFeatures(release: Release): FeatureKey[] {
  return FEATURES.filter((def) => isFeatureAvailable(def.key, release)).map((def) => def.key);
}

/** The effective features: available, and their module (if any) is on. */
export function resolveFeatures(modules: ModuleSet, release: Release): FeatureSet {
  return Object.fromEntries(
    FEATURES.map((def) => [
      def.key,
      isFeatureAvailable(def.key, release) && (!def.module || modules[def.module]),
    ]),
  ) as FeatureSet;
}

/** Only the keys the release shows, for the bootstrap. */
export function visibleFeatures(set: FeatureSet, release: Release): Partial<FeatureSet> {
  return Object.fromEntries(
    availableFeatures(release).map((key) => [key, set[key]]),
  ) as Partial<FeatureSet>;
}

/** Import presets that are features of their own; the generic spreadsheet import is not. */
export const IMPORT_PRESET_FEATURES: Partial<Record<ImportPreset, FeatureKey>> = {
  CONGRESSUS: 'importCongressus',
  CONSCRIBO: 'importConscribo',
};

/**
 * API paths (relative to `/api`) that serve a feature rather than a module,
 * refused by the same route guard. Most specific prefix wins.
 */
export const FEATURE_ROUTES: Array<{ prefix: string; feature: FeatureKey }> = [
  { prefix: '/demo', feature: 'publicDemo' },
  // The settings card only; a privacy mode an association already switched on stays enforced.
  { prefix: '/settings/privacy', feature: 'privacyMode' },
];

const SORTED_FEATURE_ROUTES = [...FEATURE_ROUTES].sort((a, b) => b.prefix.length - a.prefix.length);

/** The feature guarding `path` (relative to `/api`), or null. */
export function featureForPath(path: string): FeatureKey | null {
  for (const route of SORTED_FEATURE_ROUTES) {
    if (path === route.prefix || path.startsWith(`${route.prefix}/`)) return route.feature;
  }
  return null;
}

/** Every key the operator may put in `tenants.beta_keys`. */
export function isReleaseKey(key: string): key is ModuleKey | FeatureKey {
  return MODULES.some((m) => m.key === key) || FEATURES.some((f) => f.key === key);
}

/** Module and feature keys production hides from an association that was never opted in. */
export function hiddenByDefault(): Array<ModuleKey | FeatureKey> {
  const release: Release = { productionMode: true, betaKeys: [] };
  const modules = new Set(availableModules(release));
  const features = new Set(availableFeatures(release));
  return [
    ...MODULES.filter((m) => !modules.has(m.key)).map((m) => m.key),
    ...FEATURES.filter((f) => !features.has(f.key)).map((f) => f.key),
  ];
}

/**
 * The production surface as text: every module and feature by level. Printed
 * by `npm run release:surface` and kept as a test snapshot, so promoting or
 * demoting anything shows up as a diff in review.
 */
export function describeReleaseSurface(): string {
  const lines: string[] = [];
  for (const level of MATURITIES) {
    const heading =
      level === 'stable'
        ? 'stable (everyone in production)'
        : level === 'beta'
          ? 'beta (opted-in associations only)'
          : 'experimental (nobody in production)';
    lines.push(heading);
    const modules = MODULES.filter((m) => m.maturity === level);
    const features = FEATURES.filter((f) => f.maturity === level);
    lines.push(`  modules:  ${modules.map((m) => m.key).join(', ') || '-'}`);
    lines.push(
      `  features: ${
        features.map((f) => (f.module ? `${f.key} (${f.module})` : f.key)).join(', ') || '-'
      }`,
    );
  }
  return lines.join('\n');
}
