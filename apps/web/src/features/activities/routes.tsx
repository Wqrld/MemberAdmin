import {
  createRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router"
import { AdaptiveShell } from "@/app/layouts/adaptive-shell"
import { memberRoute, rootRoute } from "@/app/route-tree/parents"
import { ensureSession } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"
import { validateAgendaSearch } from "./search"

const Public = lazyRouteComponent(
  () => import("./pages/public-activities-page"),
  "PublicActivitiesPage"
)
const Detail = lazyRouteComponent(
  () => import("./pages/activity-detail-page"),
  "ActivityDetailPage"
)

/** `/agenda`: the signed-in member's agenda. */
const agendaRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/agenda",
  validateSearch: validateAgendaSearch,
  loader: () => loadNamespaces(["activities", "billing"]),
  component: lazyRouteComponent(
    () => import("./pages/agenda-page"),
    "AgendaPage"
  ),
})

/**
 * `/activities`: the visitor agenda. Members have `/agenda` (same view, member
 * shell), so a signed-in visit is sent there with its filters.
 */
const publicActivitiesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/activities",
  validateSearch: validateAgendaSearch,
  beforeLoad: async ({ context, search }) => {
    const session = await ensureSession(context.queryClient)
    if (session.status === "authenticated")
      throw redirect({ to: "/agenda", search, replace: true })
  },
  loader: () => loadNamespaces(["activities"]),
  component: () => (
    <AdaptiveShell>
      <Public />
    </AdaptiveShell>
  ),
})

/** `/activities/:id`: one URL for visitors and members; the page adapts. */
const activityDetailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/activities/$id",
  beforeLoad: ({ context }) => ensureSession(context.queryClient),
  loader: () => loadNamespaces(["activities", "billing", "tickets"]),
  component: () => (
    <AdaptiveShell>
      <Detail />
    </AdaptiveShell>
  ),
})

export const activityRoutes = [
  agendaRoute,
  publicActivitiesRoute,
  activityDetailRoute,
]
