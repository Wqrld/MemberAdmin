import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const path = "/admin/settings/domains"

export const adminDomainsRoutes = [
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    beforeLoad: guardPermission(path, [PERMISSIONS.SETTINGS_MANAGE]),
    loader: () => loadNamespaces(["admin-domains", "admin-settings"]),
    component: lazyRouteComponent(
      (() => import("./pages/domains-page")) as never,
      "DomainsPage" as never
    ),
  }),
]
