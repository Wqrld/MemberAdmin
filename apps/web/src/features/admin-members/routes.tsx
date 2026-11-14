import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"
import { validateApprovalsSearch, validateMembersSearch } from "./search"

const load = () => loadNamespaces(["admin-members"])

const listRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/members",
  validateSearch: validateMembersSearch,
  beforeLoad: guardPermission("/admin/members"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/members-page"),
    "MembersPage"
  ),
})

const approvalsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/members/approvals",
  validateSearch: validateApprovalsSearch,
  beforeLoad: guardPermission("/admin/members/approvals"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/approvals-page"),
    "ApprovalsPage"
  ),
})

const trashRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/members/trash",
  beforeLoad: guardPermission("/admin/members/trash"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/trash-page"),
    "TrashPage"
  ),
})

const detailRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/members/$id",
  beforeLoad: guardPermission("/admin/members"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/member-detail-page"),
    "MemberDetailPage"
  ),
})

export const adminMemberRoutes = [
  listRoute,
  approvalsRoute,
  trashRoute,
  detailRoute,
]
