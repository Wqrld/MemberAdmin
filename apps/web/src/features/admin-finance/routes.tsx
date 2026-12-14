import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { PERMISSIONS } from "@memberadmin/contracts"
import { adminParentFor, guardPermission } from "@/app/route-tree/parents"
import type { RoutePath } from "@/app/navigation"
import { loadNamespaces } from "@/lib/i18n"
import {
  validateBankSearch,
  validateCollectionsSearch,
  validateDebtorsSearch,
  validateExpensesSearch,
  validateInvoicesSearch,
  validateMandatesSearch,
  validatePayoutsSearch,
} from "./search"

const load = () => loadNamespaces(["admin-finance"])

const route = (
  path: RoutePath,
  exportName: string,
  load_: () => Promise<Record<string, unknown>>,
  options: {
    validateSearch?: (search: Record<string, unknown>) => unknown
    permission?:
      | (typeof PERMISSIONS)[keyof typeof PERMISSIONS]
      | Array<(typeof PERMISSIONS)[keyof typeof PERMISSIONS]>
  } = {}
) =>
  createRoute({
    getParentRoute: () => adminParentFor(path),
    path,
    ...(options.validateSearch
      ? { validateSearch: options.validateSearch }
      : {}),
    beforeLoad: guardPermission(path, options.permission),
    loader: load,
    component: lazyRouteComponent(load_ as never, exportName as never),
  } as never)

export const adminFinanceRoutes = [
  route(
    "/admin/finance",
    "FinanceOverviewPage",
    () => import("./pages/overview-page")
  ),
  route(
    "/admin/finance/debtors",
    "DebtorsPage",
    () => import("./pages/debtors-page"),
    {
      validateSearch: validateDebtorsSearch,
    }
  ),
  route(
    "/admin/finance/invoices",
    "InvoicesPage",
    () => import("./pages/invoices-page"),
    {
      validateSearch: validateInvoicesSearch,
    }
  ),
  route("/admin/finance/runs", "RunsPage", () => import("./pages/runs-page")),
  route("/admin/finance/tab", "TabPage", () => import("./pages/tab-page")),
  route("/admin/finance/dues", "DuesPage", () => import("./pages/dues-page")),
  route(
    "/admin/finance/tiers",
    "TiersPage",
    () => import("./pages/tiers-page")
  ),
  route(
    "/admin/finance/mandates",
    "MandatesPage",
    () => import("./pages/mandates-page"),
    {
      validateSearch: validateMandatesSearch,
    }
  ),
  route(
    "/admin/finance/collections",
    "CollectionsPage",
    () => import("./pages/collections-page"),
    { validateSearch: validateCollectionsSearch }
  ),
  route("/admin/finance/bank", "BankPage", () => import("./pages/bank-page"), {
    validateSearch: validateBankSearch,
  }),
  route(
    "/admin/finance/expenses",
    "ExpenseClaimsPage",
    () => import("./pages/expense-claims-page"),
    { validateSearch: validateExpensesSearch }
  ),
  route(
    "/admin/finance/expenses/categories",
    "ExpenseCategoriesPage",
    () => import("./pages/expense-categories-page")
  ),
  route(
    "/admin/finance/payouts",
    "PayoutsPage",
    () => import("./pages/payouts-page"),
    {
      validateSearch: validatePayoutsSearch,
    }
  ),
  route(
    "/admin/settings/billing",
    "BillingSettingsPage",
    () => import("./pages/billing-settings-page"),
    { permission: [PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.PAYMENTS_MANAGE] }
  ),
]
