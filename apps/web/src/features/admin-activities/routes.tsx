import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminRoute, guardPermission } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"
import { validateAdminSearch } from "./search"

const load = () => loadNamespaces(["admin-activities", "activities", "tickets"])

const listRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities",
  validateSearch: validateAdminSearch,
  beforeLoad: guardPermission("/admin/activities"),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/activities-admin-page"),
    "ActivitiesAdminPage"
  ),
})

const newRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities/new",
  beforeLoad: guardPermission(
    "/admin/activities",
    PERMISSIONS.ACTIVITIES_WRITE
  ),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/activity-form-pages"),
    "NewActivityPage"
  ),
})

const seriesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities/series/new",
  beforeLoad: guardPermission(
    "/admin/activities",
    PERMISSIONS.ACTIVITIES_WRITE
  ),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/activity-form-pages"),
    "NewSeriesPage"
  ),
})

const editRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities/$id/edit",
  beforeLoad: guardPermission(
    "/admin/activities",
    PERMISSIONS.ACTIVITIES_WRITE
  ),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/activity-form-pages"),
    "EditActivityPage"
  ),
})

/** The run page needs `signups:read` (the participant list), not `activities:write`. */
const runRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities/$id",
  beforeLoad: guardPermission("/admin/activities", PERMISSIONS.SIGNUPS_READ),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/run-activity-page"),
    "RunActivityPage"
  ),
})

export const adminActivityRoutes = [
  listRoute,
  newRoute,
  seriesRoute,
  editRoute,
  runRoute,
]
