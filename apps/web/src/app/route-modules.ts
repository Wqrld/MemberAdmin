/**
 * Which SPA route belongs to which module. Plain data and a pure function, no
 * React: the router, the navigation and the production-mode e2e smoke
 * (`e2e/smoke.spec.ts`) all read it.
 */
import type { ModuleKey } from "@memberadmin/contracts"

/**
 * Route prefix → module. `null` carves a core page out of a module's prefix.
 * A prefix ending in `/` matches only paths below it (`/tickets/` is a ticket
 * order, `/tickets` itself the member's own check-in tickets); a `*` segment
 * matches any one segment (an id).
 */
export const ROUTE_MODULES: Array<[prefix: string, module: ModuleKey | null]> =
  [
    ["/agenda", "activities"],
    // Check-in: the member's tickets, the emailed ticket link and the scanner.
    ["/tickets", "checkin"],
    ["/ticket", "checkin"],
    ["/scan", "checkin"],
    // Public ticketing: a buyer's order page (`/tickets/:orderToken`).
    ["/tickets/", "ticketing"],
    ["/activities", "activities"],
    ["/admin/activities", "activities"],
    ["/admin/activities/*/tickets", "ticketing"],
    ["/profile/calendar", "activities"],
    ["/teams", "teams"],
    ["/admin/teams", "teams"],
    ["/committees", "committees"],
    ["/admin/committees", "committees"],
    ["/payments", "invoicing"],
    ["/expenses", "expenses"],
    ["/pay", "onlinePayments"],
    ["/profile/mandate", "sepa"],
    ["/profile/resign", "resignations"],
    ["/admin/members/import", "memberImport"],
    ["/admin/finance", "invoicing"],
    // Membership tiers are core (member types), they only live in the finance section.
    ["/admin/finance/tiers", null],
    ["/admin/finance/dues", "dues"],
    ["/admin/finance/runs", "dues"],
    ["/admin/finance/tab", "tab"],
    ["/admin/finance/mandates", "sepa"],
    ["/admin/finance/collections", "sepa"],
    ["/admin/finance/bank", "bank"],
    ["/admin/finance/expenses", "expenses"],
    ["/admin/finance/payouts", "expenses"],
    ["/admin/campaigns", "campaigns"],
    ["/admin/sponsors", "sponsors"],
    ["/admin/settings/billing", "invoicing"],
    ["/admin/settings/domains", "customDomains"],
    ["/admin/settings/api-keys", "publicApi"],
    ["/admin/settings/webhooks", "publicApi"],
  ]

const SORTED = [...ROUTE_MODULES].sort((a, b) => b[0].length - a[0].length)

function matches(prefix: string, pathname: string): boolean {
  const below = prefix.endsWith("/")
  const want = (below ? prefix.slice(0, -1) : prefix).split("/")
  const have = pathname.split("/")
  if (have.length < want.length || (below && have.length === want.length))
    return false
  return want.every((segment, i) => segment === "*" || segment === have[i])
}

/** The module a SPA path belongs to, or null for core pages. Most specific prefix wins. */
export function moduleForRoute(pathname: string): ModuleKey | null {
  for (const [prefix, module] of SORTED) {
    if (matches(prefix, pathname)) return module
  }
  return null
}
