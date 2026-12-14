import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import {
  adminRoute,
  guardPermission,
  rootRoute,
} from "@/app/route-tree/parents"
import { ensureTenant } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"

/**
 * Public ticketing (docs/public-ticketing.md). Member tickets of signups live at
 * `/ticket/:token` (checkin feature); a buyer's order lives here.
 */

/** `/tickets/:orderToken`: the buyer's ticket and Mollie return page. No session, no shell. */
const orderRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tickets/$orderToken",
  beforeLoad: ({ context }) => ensureTenant(context.queryClient),
  loader: () => loadNamespaces(["tickets", "checkin"]),
  component: lazyRouteComponent(
    () => import("./pages/ticket-order-page"),
    "TicketOrderPage"
  ),
})

/** `/admin/activities/:id/tickets`: sales of one activity. */
const salesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/activities/$id/tickets",
  beforeLoad: guardPermission("/admin/activities", [
    PERMISSIONS.SIGNUPS_READ,
    PERMISSIONS.PAYMENTS_READ,
  ]),
  loader: () => loadNamespaces(["tickets"]),
  component: lazyRouteComponent(
    () => import("./pages/ticket-sales-page"),
    "TicketSalesPage"
  ),
})

export const ticketRoutes = [orderRoute, salesRoute]
