import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { rootRoute } from "@/app/route-tree/parents"
import { ensureTenant } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"
import { JoinLayout } from "./components/join-layout"

/** `?embed=1` arrives as the number 1 after the router's JSON parse. */
const embedSearch = (search: Record<string, unknown>) => ({
  embed:
    search.embed === 1 || search.embed === "1" || search.embed === true
      ? (true as const)
      : undefined,
})

/**
 * Public application pages. A pathless layout (not under the member or admin
 * shells): anonymous visitors, optionally framed inside another site.
 */
const joinLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "join",
  validateSearch: embedSearch,
  beforeLoad: ({ context }) => ensureTenant(context.queryClient),
  loader: () => loadNamespaces(["join"]),
  component: JoinLayout,
})

const joinIndex = createRoute({
  getParentRoute: () => joinLayout,
  path: "/join",
  validateSearch: embedSearch,
  component: lazyRouteComponent(() => import("./pages/join-pages"), "JoinPage"),
})

const joinSubmitted = createRoute({
  getParentRoute: () => joinLayout,
  path: "/join/submitted",
  validateSearch: (search: Record<string, unknown>) => ({
    ...embedSearch(search),
    status:
      search.status === "ACTIVE"
        ? ("ACTIVE" as const)
        : ("PENDING_APPROVAL" as const),
    payment:
      search.payment === true || search.payment === "true"
        ? (true as const)
        : undefined,
    mandate:
      search.mandate === true || search.mandate === "true"
        ? (true as const)
        : undefined,
    t: typeof search.t === "string" && search.t ? search.t : undefined,
  }),
  component: lazyRouteComponent(
    () => import("./pages/submitted-page"),
    "SubmittedPage"
  ),
})

const joinForm = createRoute({
  getParentRoute: () => joinLayout,
  path: "/join/$form",
  validateSearch: embedSearch,
  component: lazyRouteComponent(
    () => import("./pages/join-pages"),
    "JoinFormPage"
  ),
})

export const joinRoutes = [joinIndex, joinSubmitted, joinForm]
