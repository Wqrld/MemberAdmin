import { Clock, MapPin } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import type { Activity } from "@/features/activities/api"
import { formatMoney, formatWhen } from "@/lib/format"
import { SignupStateBadge } from "./signup-state-badge"

export function NextActivityCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-4 w-24" />
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-1 w-full" />
      </CardContent>
    </Card>
  )
}

export function NextActivityCard({ activity }: { activity: Activity }) {
  const { t } = useTranslation("dashboard")
  const full =
    activity.capacity !== null && activity.registeredCount >= activity.capacity
  const spotsLeft =
    activity.capacity === null
      ? null
      : activity.capacity - activity.registeredCount

  return (
    // The left edge is squared off so the brand bar stays a straight band. On a
    // rounded card a `border-l` follows the radius and tapers into the corners,
    // which reads as decoration rather than as a marker.
    <Card className="overflow-hidden rounded-l-none border-l-4 border-l-[var(--brand-solid)]">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Clock className="size-4" />
          {t("next.title")}
        </CardTitle>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="font-heading text-xl leading-tight font-semibold text-balance">
              {activity.title}
            </h2>
            <p className="text-sm font-medium text-[var(--brand-ink)]">
              {formatWhen(
                activity.startsAt,
                activity.endsAt,
                activity.timezone
              )}
            </p>
          </div>
          <SignupStateBadge activity={activity} />
        </div>

        {activity.locationName ? (
          <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
            <span className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" />
              {activity.locationName}
            </span>
          </div>
        ) : null}

        {activity.capacity !== null ? (
          <div className="flex flex-col gap-1.5">
            <Progress
              aria-label={t("next.places")}
              value={(activity.registeredCount / activity.capacity) * 100}
            />
            <p className="text-xs text-muted-foreground">
              {t("next.placesOf", {
                taken: activity.registeredCount,
                capacity: activity.capacity,
              })}
              {full
                ? t("next.full", { count: activity.waitlistCount })
                : spotsLeft !== null && spotsLeft <= 5
                  ? t("next.onlyLeft", { count: spotsLeft })
                  : ""}
            </p>
          </div>
        ) : null}
      </CardContent>

      {activity.requiresPayment && activity.priceCents ? (
        <CardFooter>
          <Badge variant="outline" className="ml-auto self-center">
            {formatMoney(activity.priceCents)}
          </Badge>
        </CardFooter>
      ) : null}
    </Card>
  )
}
