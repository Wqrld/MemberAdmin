import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { rootRoute } from "@/app/route-tree/parents"
import { ensureSession } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"

/**
 * `/` — landing page for visitors, dashboard for members. A root-level route
 * (not under the member layout) because the shell depends on who is looking.
 */
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: ({ context }) => ensureSession(context.queryClient),
  loader: () => loadNamespaces(["home", "dashboard", "activities", "billing"]),
  component: lazyRouteComponent(
    () => import("./pages/home-page"),
    "HomePage"
  ),
})

export const homeRoutes = [homeRoute]
