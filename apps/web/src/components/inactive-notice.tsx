import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useMyCharges } from "@/features/billing/api"
import { useOwnProfile } from "@/features/members/api"
import { formatMoney } from "@/lib/format"

/**
 * Shown on every member page while the member is inactive because their dues
 * stayed unpaid. Never a dead end: it says why, what is owed, and pays in one
 * tap; paying reactivates the membership by itself. A member the board made
 * inactive by hand sees nothing (`unpaidExpiredAt` is only set by the job).
 */
export function InactiveNotice() {
  const { t } = useTranslation()
  const profile = useOwnProfile()
  const charges = useMyCharges()
  if (profile.data?.status !== "INACTIVE" || !profile.data.unpaidExpiredAt)
    return null

  const open = charges.data ?? []
  const due = open.reduce((sum, c) => sum + c.amountCents - c.paidCents, 0)
  const currency = open.at(0)?.currency ?? "EUR"

  return (
    <div className="px-4 pt-4 md:px-6">
      <Alert variant="destructive" className="mx-auto max-w-6xl">
        <TriangleAlert />
        <AlertTitle>{t("inactiveNotice.title")}</AlertTitle>
        <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {due > 0
              ? t("inactiveNotice.body", { amount: formatMoney(due, currency) })
              : t("inactiveNotice.bodyNoAmount")}
          </span>
          <ButtonLink
            to="/payments"
            size="lg"
            className="shrink-0 sm:size-auto"
          >
            {t("inactiveNotice.pay")}
          </ButtonLink>
        </AlertDescription>
      </Alert>
    </div>
  )
}
