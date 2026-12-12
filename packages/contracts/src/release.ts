/**
 * Production mode (docs/production-mode.md): what a real association may see.
 *
 * Every module and feature carries a maturity level. With production mode on,
 * `stable` is shown to everyone, `beta` only to associations the operator opted
 * in for that key (`tenants.beta_keys`), and `experimental` to nobody. With it
 * off (dev, test, e2e) everything is available.
 */

export const MATURITIES = ['stable', 'beta', 'experimental'] as const;
export type Maturity = (typeof MATURITIES)[number];

/** The release rules in force for one association. */
export interface Release {
  productionMode: boolean;
  /** Module and feature keys this association may use while they are `beta`. */
  betaKeys: readonly string[];
}

/** Dev and test: everything is available. */
export const DEV_RELEASE: Release = { productionMode: false, betaKeys: [] };

/** Production defaults: what an association that was never opted in gets. */
export const PRODUCTION_RELEASE: Release = { productionMode: true, betaKeys: [] };

/** The one rule every layer shares. Does not look at prerequisites; see `isModuleAvailable`. */
export function isAvailable(def: { key: string; maturity: Maturity }, release: Release): boolean {
  if (!release.productionMode) return true;
  if (def.maturity === 'stable') return true;
  if (def.maturity === 'beta') return release.betaKeys.includes(def.key);
  return false;
}
