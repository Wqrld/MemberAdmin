import { createRoute, lazyRouteComponent, Outlet } from "@tanstack/react-router"
import { requireSession } from "@/app/guards"
import { memberRoute, rootRoute } from "@/app/route-tree/parents"
import { SessionProvider } from "@/app/session"
import { ensureTenant } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"

const load = () => loadNamespaces(["checkin"])

/** `/ticket/:token`: the emailed ticket link. No session, no shell. */
const publicTicketRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/ticket/$token",
  beforeLoad: ({ context }) => ensureTenant(context.queryClient),
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/public-ticket-page"),
    "PublicTicketPage"
  ),
})

/** `/tickets`: own tickets, in the member shell. */
const myTicketsRoute = createRoute({
  getParentRoute: () => memberRoute,
  path: "/tickets",
  loader: load,
  component: lazyRouteComponent(
    () => import("./pages/my-tickets-page"),
    "MyTicketsPage"
  ),
})

/**
 * The scanner is full screen (no sidebar, no bottom bar), so it hangs off the
 * root with its own session guard. Who may scan where is the API's call: the
 * board, trainers and the committee running the activity.
 */
const scanLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "scan-layout",
  beforeLoad: ({ context, location }) =>
    requireSession(context.queryClient, location.href),
  loader: load,
  component: () => (
    <SessionProvider>
      <Outlet />
    </SessionProvider>
  ),
})

const scanPickerRoute = createRoute({
  getParentRoute: () => scanLayoutRoute,
  path: "/scan",
  component: lazyRouteComponent(
    () => import("./pages/scan-picker-page"),
    "ScanPickerPage"
  ),
})

const scannerRoute = createRoute({
  getParentRoute: () => scanLayoutRoute,
  path: "/scan/$id",
  component: lazyRouteComponent(
    () => import("./pages/scanner-page"),
    "ScannerPage"
  ),
})

export const checkinRoutes = [
  publicTicketRoute,
  myTicketsRoute,
  scanPickerRoute,
  scannerRoute,
]
