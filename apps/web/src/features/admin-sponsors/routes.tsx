import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

export const adminSponsorRoutes = [
  createRoute({
    getParentRoute: () => adminRoute,
    path: "/admin/sponsors",
    beforeLoad: guardPermission("/admin/sponsors", [
      PERMISSIONS.SETTINGS_MANAGE,
    ]),
    loader: () => loadNamespaces(["admin-sponsors"]),
    component: lazyRouteComponent(
      () => import("./pages/sponsors-page"),
      "SponsorsPage"
    ),
  }),
]
