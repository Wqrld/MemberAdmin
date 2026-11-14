import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const teamsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/teams",
  beforeLoad: guardPermission("/admin/teams"),
  loader: () => loadNamespaces(["teams", "admin-teams", "admin-members"]),
  component: lazyRouteComponent(
    () => import("./pages/admin-teams-page"),
    "AdminTeamsPage"
  ),
})

export const adminTeamsRoutes = [teamsRoute]
