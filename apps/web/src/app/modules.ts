/**
 * Optional modules on the client. The list itself lives in contracts
 * (`modules.ts`); this maps SPA routes to the module that owns them, so the
 * router, sidebar, settings nav and in-page links all hide the same things.
 *
 * The API refuses the module's endpoints too (`moduleGuard`), so this is about
 * not showing what does not work, not about security.
 */
import {
  ALL_MODULES_ON,
  type ModuleKey,
  type ModuleSet,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"

/** Route prefix → module. `null` carves a core page out of a module's prefix. */
const ROUTE_MODULES: Array<[prefix: string, module: ModuleKey | null]> = [
  ["/agenda", "activities"],
  ["/tickets", "activities"],
  ["/ticket", "activities"],
  ["/scan", "activities"],
  ["/activities", "activities"],
  ["/admin/activities", "activities"],
  ["/profile/calendar", "activities"],
  ["/teams", "teams"],
  ["/admin/teams", "teams"],
  ["/committees", "committees"],
  ["/admin/committees", "committees"],
  ["/payments", "invoicing"],
  ["/pay", "onlinePayments"],
  ["/profile/mandate", "sepa"],
  ["/profile/resign", "resignations"],
  ["/admin/members/import", "memberImport"],
  ["/admin/finance", "invoicing"],
  // Membership tiers are core (member types), they only live in the finance section.
  ["/admin/finance/tiers", null],
  ["/admin/finance/dues", "dues"],
  ["/admin/finance/runs", "dues"],
  ["/admin/finance/mandates", "sepa"],
  ["/admin/finance/collections", "sepa"],
  ["/admin/finance/bank", "bank"],
  ["/admin/campaigns", "campaigns"],
  ["/admin/sponsors", "sponsors"],
  ["/admin/settings/billing", "invoicing"],
  ["/admin/settings/domains", "customDomains"],
  ["/admin/settings/api-keys", "publicApi"],
  ["/admin/settings/webhooks", "publicApi"],
]

const SORTED = [...ROUTE_MODULES].sort((a, b) => b[0].length - a[0].length)

/** The module a SPA path belongs to, or null for core pages. Most specific prefix wins. */
export function moduleForRoute(pathname: string): ModuleKey | null {
  for (const [prefix, module] of SORTED) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return module
  }
  return null
}

/** A bootstrap cached before modules existed has none: treat that as everything on. */
export function modulesFrom(tenant: { modules?: ModuleSet }): ModuleSet {
  return tenant.modules ?? ALL_MODULES_ON
}

export function isRouteEnabled(modules: ModuleSet, pathname: string): boolean {
  const module = moduleForRoute(pathname)
  return module === null || modules[module]
}

export function useModules(): ModuleSet {
  return modulesFrom(useTenant())
}

export function useModule(key: ModuleKey): boolean {
  return useModules()[key]
}
