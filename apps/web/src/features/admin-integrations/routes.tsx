import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import type { RoutePath } from "@/app/navigation"
import { loadNamespaces } from "@/lib/i18n"

const load = () => loadNamespaces(["admin-integrations", "admin-settings"])

const route = (
  path: RoutePath,
  exportName: string,
  load_: () => Promise<Record<string, unknown>>,
  permission: (typeof PERMISSIONS)[keyof typeof PERMISSIONS]
) =>
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    beforeLoad: guardPermission(path, [permission]),
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  })

export const adminIntegrationsRoutes = [
  route(
    "/admin/settings/api-keys",
    "ApiKeysPage",
    () => import("./pages/api-keys-page"),
    PERMISSIONS.API_KEYS_MANAGE
  ),
  route(
    "/admin/settings/webhooks",
    "WebhooksPage",
    () => import("./pages/webhooks-page"),
    PERMISSIONS.WEBHOOKS_MANAGE
  ),
]
