import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import type { RoutePath } from "@/app/navigation"
import { loadNamespaces } from "@/lib/i18n"
import { auditSearch } from "./search"

const load = () =>
  loadNamespaces(["admin-board", "admin-members", "admin-settings"])

const route = (
  path: RoutePath,
  exportName: string,
  load_: () => Promise<Record<string, unknown>>,
  options: {
    validateSearch?: (search: Record<string, unknown>) => unknown
    permission?: (typeof PERMISSIONS)[keyof typeof PERMISSIONS][]
  } = {}
) =>
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    ...(options.validateSearch
      ? { validateSearch: options.validateSearch }
      : {}),
    beforeLoad: guardPermission(path, options.permission),
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  } as never)

export const adminBoardRoutes = [
  route("/admin/roles", "RolesPage", () => import("./pages/roles-page")),
  route(
    "/admin/settings/board",
    "BoardPage",
    () => import("./pages/board-page"),
    {
      validateSearch: (search) => ({
        tab: search.tab === "invites" ? ("invites" as const) : undefined,
      }),
    }
  ),
  route("/admin/audit", "AuditPage", () => import("./pages/audit-page"), {
    validateSearch: auditSearch,
  }),
  route("/admin/exports", "ExportsPage", () => import("./pages/exports-page")),
  route("/admin/settings/data", "DataPage", () => import("./pages/data-page")),
]
