import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"
import { validateImportSearch } from "./search"

const importRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/members/import",
  validateSearch: validateImportSearch,
  beforeLoad: guardPermission("/admin/members/import"),
  loader: () => loadNamespaces(["admin-import", "admin-members"]),
  component: lazyRouteComponent(
    () => import("./pages/import-page"),
    "ImportPage"
  ),
})

export const adminImportRoutes = [importRoute]
