import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { useModules } from "@/app/modules"
import { useUpcomingActivities } from "@/features/activities/api"
import { useMyCharges } from "@/features/billing/api"
import { OpenTabCard } from "@/features/billing/components/open-tab-card"
import { AmountDueCard, AmountDueSkeleton } from "../components/amount-due-card"
import {
  NextActivityCard,
  NextActivityCardSkeleton,
} from "../components/next-activity-card"
import { QuickLinksCard } from "../components/quick-links-card"
import { SponsorStrip } from "../components/sponsor-strip"
import {
  UpcomingActivitiesCard,
  UpcomingActivitiesSkeleton,
} from "../components/upcoming-activities-card"
import { WelcomeBanner } from "../components/welcome-banner"
import { formatDayLabel } from "@/lib/format"

/**
 * Member home.
 *
 * The question this page answers, in order: what's next, what do I owe. Cards
 * the API cannot feed yet (availability answers, "needs the board" counts, own
 * committees) are absent rather than faked.
 */
export function DashboardPage() {
  const { t } = useTranslation("dashboard")
  const activities = useUpcomingActivities()
  const charges = useMyCharges()
  const modules = useModules()

  const upcoming = activities.data ?? []
  const next = upcoming.at(0)

  const subtitle = next
    ? t("welcome.nextIs", {
        when: formatDayLabel(next.startsAt, next.timezone).toLowerCase(),
      })
    : t("welcome.nothing")

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:gap-8 md:p-6">
      <WelcomeBanner
        subtitle={
          !modules.activities
            ? undefined
            : activities.isPending
              ? undefined
              : subtitle
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {!modules.activities ? null : activities.isError ? (
            <ErrorState
              title={t("loadError")}
              error={activities.error}
              onRetry={() => void activities.refetch()}
            />
          ) : (
            <>
              {activities.isPending ? (
                <NextActivityCardSkeleton />
              ) : next ? (
                <NextActivityCard activity={next} />
              ) : null}

              {activities.isPending ? (
                <UpcomingActivitiesSkeleton />
              ) : (
                <UpcomingActivitiesCard activities={upcoming.slice(1, 5)} />
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-6">
          {!modules.invoicing ? null : charges.isPending ? (
            <AmountDueSkeleton />
          ) : (
            <AmountDueCard charges={charges.data ?? []} />
          )}
          {modules.invoicing ? <OpenTabCard compact hideWhenEmpty /> : null}
          <QuickLinksCard />
        </div>
      </div>

      <SponsorStrip />
    </div>
  )
}
