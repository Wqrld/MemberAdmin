/**
 * Optional modules on the client. The list itself lives in contracts
 * (`modules.ts`); this maps SPA routes to the module that owns them, so the
 * router, sidebar, settings nav and in-page links all hide the same things.
 *
 * The API refuses the module's endpoints too (`moduleGuard`), so this is about
 * not showing what does not work, not about security.
 *
 * Production mode (docs/production-mode.md): the bootstrap leaves hidden
 * modules and features out entirely, so here they are simply off.
 */
import * as React from "react"
import {
  ALL_MODULES_ON,
  MODULE_KEYS,
  featureDef,
  type FeatureKey,
  type ModuleKey,
  type ModuleSet,
} from "@memberadmin/contracts"
import { moduleForRoute } from "@/app/route-modules"
import { useTenant } from "@/app/tenant"

export { ROUTE_MODULES, moduleForRoute } from "@/app/route-modules"

/**
 * A bootstrap cached before modules existed has none: treat that as everything
 * on. A key that is missing was hidden by production mode: off.
 */
export function modulesFrom(tenant: {
  modules?: Partial<ModuleSet>
}): ModuleSet {
  const modules = tenant.modules
  if (!modules) return ALL_MODULES_ON
  return Object.fromEntries(
    MODULE_KEYS.map((key) => [key, modules[key] === true])
  ) as ModuleSet
}

export function isRouteEnabled(modules: ModuleSet, pathname: string): boolean {
  const module = moduleForRoute(pathname)
  return module === null || modules[module]
}

export function useModules(): ModuleSet {
  const tenant = useTenant()
  return React.useMemo(() => modulesFrom(tenant), [tenant])
}

export function useModule(key: ModuleKey): boolean {
  return useModules()[key]
}

/**
 * A release feature (contracts `features.ts`). Off when production mode hides
 * it (the bootstrap leaves it out) or when its module is off.
 */
export function useFeature(key: FeatureKey): boolean {
  const tenant = useTenant()
  const module = featureDef(key).module
  return (
    tenant.features[key] === true && (!module || modulesFrom(tenant)[module])
  )
}
