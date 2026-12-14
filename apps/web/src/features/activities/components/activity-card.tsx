import { Link } from "@tanstack/react-router"
import { MapPin } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import { formatMoney, formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { signupState, type Activity, type SignupResult } from "../api"
import { signupAvailability } from "../lib"
import { CapacityMeter } from "./capacity-meter"
import { SignupActions } from "./signup-actions"

export function StateBadges({
  activity,
  signedUp,
  result,
}: {
  activity: Activity
  signedUp?: boolean
  result?: SignupResult | undefined
}) {
  const { t } = useTranslation("activities")
  const availability = signupAvailability(activity)
  return (
    <>
      {activity.status === "CANCELLED" ? (
        <Badge variant="destructive">{t("badge.cancelled")}</Badge>
      ) : null}
      {activity.status === "DRAFT" ? (
        <Badge variant="outline">{t("badge.draft")}</Badge>
      ) : null}
      {signedUp ? (
        <Badge variant="secondary">
          {result?.status === "WAITLISTED"
            ? result.waitlistPosition
              ? t("badge.waitlistedAt", { position: result.waitlistPosition })
              : t("badge.waitlisted")
            : t("badge.in")}
        </Badge>
      ) : availability.kind === "waitlist" ? (
        <Badge variant="outline">{t("badge.full")}</Badge>
      ) : availability.kind === "full" ? (
        <Badge variant="outline">{t("badge.fullClosed")}</Badge>
      ) : null}
    </>
  )
}

/**
 * One activity in a list: a date tab, what/where, places left and the inline
 * action. The whole text block links to the detail page; the action button
 * stays a separate tap target.
 */
export function ActivityCard({
  activity,
  signedIn,
  showActions = true,
  admin = false,
  className,
}: {
  activity: Activity
  signedIn: boolean
  showActions?: boolean
  /** Link to the organiser's page instead of the member's detail page. */
  admin?: boolean
  className?: string
}) {
  const { t } = useTranslation("activities")
  const cancelled = activity.status === "CANCELLED"
  const day = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    timeZone: activity.timezone,
  }).format(activity.startsAt)
  const month = new Intl.DateTimeFormat(undefined, {
    month: "short",
    timeZone: activity.timezone,
  }).format(activity.startsAt)

  return (
    <article
      className={cn(
        "flex gap-3 rounded-xl border bg-card p-3 sm:gap-4 sm:p-4",
        cancelled && "opacity-70",
        className
      )}
    >
      <div
        aria-hidden
        className="flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-muted text-center leading-none"
      >
        <span className="text-xl font-semibold text-[var(--brand-ink)] tabular-nums">
          {day}
        </span>
        <span className="mt-1 text-[11px] font-medium text-muted-foreground uppercase">
          {month}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Link
          to={admin ? "/admin/activities/$id" : "/activities/$id"}
          params={{ id: activity.id }}
          className="group flex min-w-0 flex-col gap-0.5 outline-none"
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "font-medium group-hover:underline group-focus-visible:underline",
                cancelled && "line-through"
              )}
            >
              {activity.title}
            </span>
            <StateBadges
              activity={activity}
              signedUp={activity.signedUp}
              result={signupState(activity)}
            />
          </span>
          <span className="text-sm text-muted-foreground">
            {activity.allDay
              ? t("allDay")
              : `${formatTime(activity.startsAt, activity.timezone)}–${formatTime(activity.endsAt, activity.timezone)}`}
            {activity.category ? ` · ${activity.category}` : null}
            {activity.requiresPayment && activity.priceCents
              ? ` · ${formatMoney(activity.priceCents, activity.currency)}`
              : null}
          </span>
          {activity.locationName ? (
            <span className="flex items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{activity.locationName}</span>
            </span>
          ) : null}
        </Link>

        <div className="flex items-end justify-between gap-3">
          <CapacityMeter
            activity={activity}
            compact
            className="max-w-48 min-w-0 flex-1"
          />
          {showActions ? (
            <SignupActions
              activity={activity}
              signedIn={signedIn}
              signedUp={activity.signedUp}
              result={signupState(activity)}
            />
          ) : null}
        </div>
      </div>
    </article>
  )
}
