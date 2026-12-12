import { Link } from "@tanstack/react-router"
import { ScanLine } from "lucide-react"
import { useTranslation } from "react-i18next"
import { buttonVariants } from "@/components/ui/button"
import { useCheckInSummary } from "../api"
import { CounterBar } from "./door-panels"

/**
 * Live door counter on the run page, with the way into the scanner. The
 * summary endpoint answers 404 when this person may not check in here (and
 * 409 for team trainings), so the card simply does not appear then: the API
 * decides, not a role name.
 */
export function LiveCheckInCard({
  activityId,
  enabled = true,
}: {
  activityId: string
  enabled?: boolean
}) {
  const { t } = useTranslation("checkin")
  const summary = useCheckInSummary(activityId, { enabled })
  if (!summary.data) return null
  const cancelled = summary.data.activity.status === "CANCELLED"

  return (
    <section
      aria-label={t("live.title")}
      data-testid="live-checkin"
      className="flex flex-col gap-3 rounded-xl border bg-card p-4 print:hidden"
    >
      <CounterBar totals={summary.data.totals} />
      {!cancelled ? (
        <Link
          to="/scan/$id"
          params={{ id: activityId } as never}
          className={buttonVariants({
            size: "lg",
            className: "min-h-12 w-full text-base",
          })}
        >
          <ScanLine data-icon="inline-start" />
          {t("live.open")}
        </Link>
      ) : null}
    </section>
  )
}
