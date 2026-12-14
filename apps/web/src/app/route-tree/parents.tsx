/**
 * The layout (parent) routes every feature hangs its routes on. This file is
 * the only place that knows how guards and shells nest; features import the
 * parent they belong under and never import each other's routes.
 *
 *   root
 *   ├─ authRoute    sign-in flow shell (tenant resolved, no session needed)
 *   ├─ memberRoute  signed-in member shell (session required)
 *   ├─ adminRoute   board shell (session + at least one admin permission;
 *   │               each leaf names its own permission via `guardPermission`)
 *   └─ (root)       pages that pick their own shell, e.g. `/` and
 *                   `/activities/:id`, which differ for visitors and members
 */
import {
  createRootRouteWithContext,
  createRoute,
  notFound,
  Outlet,
} from "@tanstack/react-router"
import { AdminLayout, MemberLayout } from "@/app/layouts/app-shell"
import { AuthLayout } from "@/app/layouts/auth-layout"
import {
  requirePermission,
  requireSession,
  type RouterContext,
} from "@/app/guards"
import { moduleForRoute, modulesFrom } from "@/app/modules"
import { ADMIN_PERMISSIONS, permissionForPath } from "@/app/navigation"
import type { RoutePath } from "@/app/navigation"
import { SessionProvider } from "@/app/session"
import { NotFoundPage } from "@/app/route-states"
import { Toaster } from "@/components/ui/sonner"
import { SettingsLayout } from "@/features/admin-settings/components/settings-layout"
import { SETTINGS_NAV_PATHS } from "@/features/admin-settings/settings-nav-paths"
import { ProfileLayout } from "@/features/profile/components/profile-layout"
import { ensureTenant } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"

export const rootRoute = createRootRouteWithContext<RouterContext>()({
  // A page of a module the association switched off does not exist for it.
  beforeLoad: async ({ context, location }) => {
    const module = moduleForRoute(location.pathname)
    if (!module) return
    const tenant = await ensureTenant(context.queryClient)
    if (!modulesFrom(tenant)[module]) throw notFound()
  },
  component: () => (
    <>
      <Outlet />
      <Toaster position="top-center" richColors />
    </>
  ),
  notFoundComponent: NotFoundPage,
})

export const authRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "auth",
  component: AuthLayout,
  beforeLoad: ({ context }) => ensureTenant(context.queryClient),
  loader: () => loadNamespaces(["auth"]),
})

export const memberRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "member",
  beforeLoad: ({ context, location }) =>
    requireSession(context.queryClient, location.href),
  loader: () => loadNamespaces(["dashboard"]),
  component: () => (
    <SessionProvider>
      <MemberLayout />
    </SessionProvider>
  ),
})

/** Shared frame for the self-service pages: the tab nav lives here so it never moves between tabs. */
export const profileLayoutRoute = createRoute({
  getParentRoute: () => memberRoute,
  id: "profile-layout",
  loader: () => loadNamespaces(["profile"]),
  component: ProfileLayout,
})

export const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "admin",
  beforeLoad: async ({ context, location }) => {
    const { user } = await requireSession(context.queryClient, location.href)
    requirePermission(user, ADMIN_PERMISSIONS)
    return { user }
  },
  component: () => (
    <SessionProvider>
      <AdminLayout />
    </SessionProvider>
  ),
})

/** Shared frame for the association settings pages (nav column + page). Permissions stay on the leaves. */
export const settingsLayoutRoute = createRoute({
  getParentRoute: () => adminRoute,
  id: "settings-layout",
  loader: () => loadNamespaces(["admin-settings"]),
  component: SettingsLayout,
})

/** Parent for an admin leaf: the settings layout for pages in the settings nav, the admin shell otherwise. */
export function adminParentFor(path: string) {
  return SETTINGS_NAV_PATHS.has(path) ? settingsLayoutRoute : adminRoute
}

/**
 * Leaf-level permission guard for admin routes, read from `navigation.ts`
 * unless the route needs something more specific. Leaf-level so a 403 renders
 * inside the admin shell rather than bare.
 */
export function guardPermission(
  path: RoutePath,
  override?: Parameters<typeof requirePermission>[1]
) {
  return ({
    context,
  }: {
    context: { user: Parameters<typeof requirePermission>[0] }
  }) => requirePermission(context.user, override ?? permissionForPath(path))
}
