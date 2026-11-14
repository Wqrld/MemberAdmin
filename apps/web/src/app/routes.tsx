/**
 * Composes the route tree. This file owns no pages and no guards:
 *
 *  - layout/parent routes live in `app/route-tree/parents.tsx`;
 *  - each feature exports its own routes from `features/<x>/routes.tsx`,
 *    declared with `getParentRoute: () => memberRoute` (or admin/auth/root);
 *  - registering a feature is one import and one entry in `FEATURE_ROUTES`;
 *  - every path in `planned.ts` that no feature claims renders an honest
 *    placeholder, so the navigation never links to a 404.
 *
 * The tree is assembled from each route's declared parent, so features never
 * need to know how the layouts nest.
 */
import {
  createRoute,
  createRouter,
  type AnyRoute,
} from "@tanstack/react-router"
import {
  adminRoute,
  guardPermission,
  memberRoute,
  rootRoute,
} from "@/app/route-tree/parents"
import { PLANNED, type Planned } from "@/app/planned"
import type { RoutePath } from "@/app/navigation"
import { NotFoundPage, RouteErrorPage, RoutePending } from "@/app/route-states"
import { PlaceholderPage } from "@/components/placeholder-page"
import { activityRoutes } from "@/features/activities/routes"
import { adminActivityRoutes } from "@/features/admin-activities/routes"
import { adminEmailRoutes } from "@/features/admin-email/routes"
import { adminBoardRoutes } from "@/features/admin-board/routes"
import { adminFinanceRoutes } from "@/features/admin-finance/routes"
import { adminDomainsRoutes } from "@/features/admin-domains/routes"
import { adminIntegrationsRoutes } from "@/features/admin-integrations/routes"
import { adminImportRoutes } from "@/features/admin-import/routes"
import { adminSponsorRoutes } from "@/features/admin-sponsors/routes"
import { adminStructureRoutes } from "@/features/admin-structure/routes"
import { adminTeamsRoutes } from "@/features/admin-teams/routes"
import { teamRoutes } from "@/features/teams/routes"
import { committeeRoutes } from "@/features/committees/routes"
import { adminMemberRoutes } from "@/features/admin-members/routes"
import { adminSettingsRoutes } from "@/features/admin-settings/routes"
import { authRoutes } from "@/features/auth/routes"
import { homeRoutes } from "@/features/home/routes"
import { joinRoutes } from "@/features/join/routes"
import { paymentsRoutes } from "@/features/payments/routes"
import { profileRoutes } from "@/features/profile/routes"
import { checkinRoutes } from "@/features/checkin/routes"
import { ticketRoutes } from "@/features/tickets/routes"

/** One line per feature: the whole registration surface. */
const FEATURE_ROUTES: AnyRoute[][] = [
  authRoutes,
  homeRoutes,
  activityRoutes,
  profileRoutes,
  adminActivityRoutes,
  adminMemberRoutes,
  adminImportRoutes,
  adminStructureRoutes,
  adminTeamsRoutes,
  teamRoutes,
  committeeRoutes,
  adminSettingsRoutes,
  adminSponsorRoutes,
  adminFinanceRoutes,
  adminEmailRoutes,
  adminBoardRoutes,
  adminIntegrationsRoutes,
  adminDomainsRoutes,
  paymentsRoutes,
  joinRoutes,
  checkinRoutes,
  ticketRoutes,
]

function placeholder(planned: Planned) {
  return function Planned() {
    return <PlaceholderPage {...planned} />
  }
}

const implemented: AnyRoute[] = FEATURE_ROUTES.flat()
const claimed = new Set(
  implemented.map((route) => (route.options as { path?: string }).path)
)

const placeholders: AnyRoute[] = (
  Object.entries(PLANNED) as [RoutePath, Planned][]
)
  .filter(([path]) => !claimed.has(path))
  .map(([path, planned]) => {
    const admin = path.startsWith("/admin")
    return createRoute({
      getParentRoute: () => (admin ? adminRoute : memberRoute),
      path,
      ...(admin ? { beforeLoad: guardPermission(path) } : {}),
      component: placeholder(planned),
    } as never)
  })

/** Parents are discovered from `getParentRoute`, so nesting is declared once, at the leaf. */
function assemble(routes: AnyRoute[]): AnyRoute {
  const children = new Map<AnyRoute, AnyRoute[]>()
  const all = new Set<AnyRoute>(routes)
  for (const route of routes) {
    let parent: AnyRoute | undefined = route.options.getParentRoute?.()
    while (parent && parent !== rootRoute) {
      all.add(parent)
      parent = parent.options.getParentRoute?.()
    }
  }
  for (const route of all) {
    const parent = route.options.getParentRoute?.()
    if (!parent) continue
    children.set(parent, [...(children.get(parent) ?? []), route])
  }
  const build = (route: AnyRoute): AnyRoute => {
    const kids = children.get(route)
    return kids ? route.addChildren(kids.map(build)) : route
  }
  return build(rootRoute)
}

const routeTree = assemble([...implemented, ...placeholders])

export const router = createRouter({
  routeTree,
  context: { queryClient: undefined! },
  defaultPreload: "intent",
  defaultPendingMs: 200,
  defaultPendingMinMs: 300,
  defaultPendingComponent: RoutePending,
  defaultErrorComponent: RouteErrorPage,
  defaultNotFoundComponent: NotFoundPage,
  scrollRestoration: true,
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}
