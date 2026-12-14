import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import {
  memberRoute,
  profileLayoutRoute,
  rootRoute,
} from "@/app/route-tree/parents"
import { ensureTenant } from "@/features/auth/session"
import { loadNamespaces } from "@/lib/i18n"
import { PublicLayout } from "@/app/layouts/public-layout"

const load = () => loadNamespaces(["payments", "billing"])

const member = (
  path: string,
  load_: () => Promise<Record<string, unknown>>,
  exportName: string
) =>
  createRoute({
    getParentRoute: () => memberRoute,
    path,
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  } as never)

/** Pay links are opened from an email: no session, but the association's branding. */
const payLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "pay",
  beforeLoad: ({ context }) => ensureTenant(context.queryClient),
  loader: load,
  component: PublicLayout,
})

const publicPay = (
  path: string,
  load_: () => Promise<Record<string, unknown>>,
  exportName: string
) =>
  createRoute({
    getParentRoute: () => payLayout,
    path,
    component: lazyRouteComponent(load_ as never, exportName as never),
  } as never)

export const paymentsRoutes = [
  member("/payments", () => import("./pages/payments-page"), "PaymentsPage"),
  member(
    "/payments/return",
    () => import("./pages/payment-return-page"),
    "PaymentReturnPage"
  ),
  member(
    "/payments/$paymentId/return",
    () => import("./pages/payment-return-page"),
    "PaymentReturnPage"
  ),
  createRoute({
    getParentRoute: () => profileLayoutRoute,
    path: "/profile/mandate",
    loader: load,
    component: lazyRouteComponent(
      (() => import("./pages/mandate-page")) as never,
      "MandatePage" as never
    ),
  } as never),
  publicPay("/pay/$token", () => import("./pages/pay-pages"), "PayPage"),
  publicPay(
    "/pay/$token/return",
    () => import("./pages/pay-pages"),
    "PayReturnPage"
  ),
]
