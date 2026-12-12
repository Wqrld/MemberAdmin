import type { ExpenseClaimStatus } from "@memberadmin/contracts"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { i18n } from "@/lib/i18n"
import type { BadgeVariant } from "./lib"

/** The queue order: what needs a decision first, finished claims last. */
export const CLAIM_STATUS_TABS = [
  "SUBMITTED",
  "APPROVED",
  "PAYING",
  "PAID",
  "RETURNED",
  "REJECTED",
  "WITHDRAWN",
] as const satisfies readonly ExpenseClaimStatus[]

export function claimBadge(status: ExpenseClaimStatus): BadgeVariant {
  switch (status) {
    case "PAID":
      return "default"
    case "REJECTED":
      return "destructive"
    case "RETURNED":
    case "WITHDRAWN":
      return "outline"
    default:
      return "secondary"
  }
}

export function payoutBadge(status: string): BadgeVariant {
  switch (status) {
    case "PROCESSED":
      return "default"
    case "CANCELLED":
      return "outline"
    default:
      return "secondary"
  }
}

/** API codes this feature explains in its own words; the rest go through the shared mapper. */
const KNOWN = new Set([
  "expense.own_claim",
  "expense.changed",
  "expense.invalid_status",
  "expense_category.duplicate",
  "payout.debtor_not_configured",
  "payout.partially_paid",
  "payout.nothing_to_pay",
  "payout.claims_changed",
  "payout.not_submittable",
  "payout.not_processable",
  "payout.not_cancellable",
  "payout.cancelled",
])

export function expenseErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (KNOWN.has(error.code))
      return i18n.t(
        `admin-finance:expenseErrors.${error.code.replace(".", "_")}`
      )
    if (
      error.details.some(
        (detail) => detail.message === "payout.execution_date_in_past"
      )
    )
      return i18n.t("admin-finance:expenseErrors.payout_execution_date_in_past")
  }
  return errorMessage(error)
}

export function hasCode(error: unknown, code: string): boolean {
  return isApiError(error) && error.code === code
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
