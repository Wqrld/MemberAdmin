import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { requirePermission, requireSession } from "@/app/guards"
import { memberRoute } from "@/app/route-tree/parents"
import { loadNamespaces } from "@/lib/i18n"

/**
 * Member-facing expense claims (module `expenses`, mapped in `app/modules.ts`).
 * Writing needs `expenses:submit`; reading one's own claims only a session, so
 * an emailed `/expenses/<id>` link keeps working for whoever owns the claim.
 */
const canSubmit = async ({
  context,
  location,
}: {
  context: { queryClient: Parameters<typeof requireSession>[0] }
  location: { href: string }
}) => {
  const { user } = await requireSession(context.queryClient, location.href)
  requirePermission(user, PERMISSIONS.EXPENSES_SUBMIT)
}

const load = () => loadNamespaces(["expenses"])

export const expenseRoutes = [
  createRoute({
    getParentRoute: () => memberRoute,
    path: "/expenses",
    loader: load,
    component: lazyRouteComponent(
      () => import("./pages/expenses-page"),
      "ExpensesPage"
    ),
  }),
  createRoute({
    getParentRoute: () => memberRoute,
    path: "/expenses/new",
    beforeLoad: canSubmit,
    loader: load,
    component: lazyRouteComponent(
      () => import("./pages/claim-form-pages"),
      "NewClaimPage"
    ),
  }),
  createRoute({
    getParentRoute: () => memberRoute,
    path: "/expenses/$id",
    loader: load,
    component: lazyRouteComponent(
      () => import("./pages/expense-page"),
      "ExpensePage"
    ),
  }),
  createRoute({
    getParentRoute: () => memberRoute,
    path: "/expenses/$id/edit",
    beforeLoad: canSubmit,
    loader: load,
    component: lazyRouteComponent(
      () => import("./pages/claim-form-pages"),
      "EditClaimPage"
    ),
  }),
]
