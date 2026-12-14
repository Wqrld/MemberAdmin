import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import type { RoutePath } from "@/app/navigation"
import { loadNamespaces } from "@/lib/i18n"

const load = () => loadNamespaces(["admin-settings"])

/**
 * `/admin` has no single permission of its own: the shell guard already
 * required one admin permission, and the page filters its cards by permission.
 * The branding and custom-field pages are not in the navigation's `RoutePath`
 * union yet, so they name their permission explicitly.
 */
const route = (
  path: string,
  exportName: string,
  load_: () => Promise<Record<string, unknown>>,
  permission?: (typeof PERMISSIONS)[keyof typeof PERMISSIONS]
) =>
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    ...(permission
      ? { beforeLoad: guardPermission(path as RoutePath, permission) }
      : {}),
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  })

export const adminSettingsRoutes = [
  route(
    "/admin",
    "AdminOverviewPage",
    () => import("./pages/admin-overview-page")
  ),
  route(
    "/admin/setup",
    "SetupPage",
    () => import("./pages/setup-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/settings",
    "SettingsPage",
    () => import("./pages/settings-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/settings/branding",
    "BrandingPage",
    () => import("./pages/branding-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/settings/signup-forms",
    "SignupFormsPage",
    () => import("./pages/signup-forms-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/settings/modules",
    "ModulesPage",
    () => import("./pages/modules-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/settings/member-fields",
    "MemberFieldsPage",
    () => import("./pages/member-fields-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
  route(
    "/admin/custom-fields",
    "CustomFieldsPage",
    () => import("./pages/custom-fields-page"),
    PERMISSIONS.SETTINGS_MANAGE
  ),
]
