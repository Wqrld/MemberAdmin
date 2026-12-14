import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { profileLayoutRoute } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const route = (
  path: string,
  load: () => Promise<Record<string, unknown>>,
  exportName: string
) =>
  createRoute({
    getParentRoute: () => profileLayoutRoute,
    path,
    loader: () => loadNamespaces(["profile", "billing"]),
    component: lazyRouteComponent(load as never, exportName as never),
  })

export const profileRoutes = [
  route("/profile", () => import("./pages/profile-page"), "ProfilePage"),
  route(
    "/profile/notifications",
    () => import("./pages/notifications-page"),
    "NotificationsPage"
  ),
  route(
    "/profile/calendar",
    () => import("./pages/calendar-page"),
    "CalendarPage"
  ),
  route(
    "/profile/security",
    () => import("./pages/security-page"),
    "SecurityPage"
  ),
  route(
    "/profile/consent",
    () => import("./pages/consent-page"),
    "ConsentPage"
  ),
  route("/profile/resign", () => import("./pages/resign-page"), "ResignPage"),
]
