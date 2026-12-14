import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { memberRoute } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

const load = () => loadNamespaces(["teams"])

const teamsRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/teams",
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/teams-page"),
    "TeamsPage"
  ),
})

const teamRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/teams/$id",
  loader: load,
  component: lazyRouteComponent(() => import("./pages/team-page"), "TeamPage"),
})

const attendanceRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/teams/$id/trainings/$trainingId",
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/attendance-page"),
    "AttendancePage"
  ),
})

export const teamRoutes = [teamsRoute, teamRoute, attendanceRoute]
