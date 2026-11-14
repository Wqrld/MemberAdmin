import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import type { RoutePath } from "@/app/navigation"
import { loadNamespaces } from "@/lib/i18n"

const load = () =>
  loadNamespaces(["admin-email", "admin-members", "admin-settings"])

const route = (
  path: string,
  exportName: string,
  load_: () => Promise<Record<string, unknown>>,
  guardAs: RoutePath,
  permission?: (typeof PERMISSIONS)[keyof typeof PERMISSIONS],
  validateSearch?: (search: Record<string, unknown>) => unknown
) =>
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    ...(validateSearch ? { validateSearch } : {}),
    beforeLoad: guardPermission(guardAs, permission),
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  } as never)

export const adminEmailRoutes = [
  route(
    "/admin/campaigns",
    "CampaignsPage",
    () => import("./pages/campaigns-page"),
    "/admin/campaigns",
    undefined,
    (search) => ({
      tab:
        search.tab === "suppressions" ? ("suppressions" as const) : undefined,
    })
  ),
  route(
    "/admin/campaigns/new",
    "CampaignNewPage",
    () => import("./pages/campaign-compose-page"),
    "/admin/campaigns"
  ),
  route(
    "/admin/campaigns/$id",
    "CampaignEditPage",
    () => import("./pages/campaign-compose-page"),
    "/admin/campaigns"
  ),
  route(
    "/admin/settings/email-templates",
    "TemplatesPage",
    () => import("./pages/templates-page"),
    "/admin/settings/email-templates"
  ),
]
