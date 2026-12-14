import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const load = () => loadNamespaces(["admin-structure", "admin-members"])

const groupsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/groups",
  beforeLoad: guardPermission("/admin/groups"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/groups-page"),
    "GroupsPage"
  ),
})

const committeesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/committees",
  beforeLoad: guardPermission("/admin/committees"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/committees-page"),
    "CommitteesAdminPage"
  ),
})

const committeeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/committees/$id",
  beforeLoad: guardPermission("/admin/committees"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/committee-admin-page"),
    "CommitteeAdminPage"
  ),
})

export const adminStructureRoutes = [
  groupsRoute,
  committeesRoute,
  committeeRoute,
]
