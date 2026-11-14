import { CalendarDays, ChevronRight } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { formatWhen } from "@/lib/format"
import { SignupStateBadge } from "./signup-state-badge"
import type { Activity } from "@/features/activities/api"

export function UpcomingActivitiesSkeleton() {
  const { t } = useTranslation("dashboard")
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("upcoming.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-3 w-1/3" />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

export function UpcomingActivitiesCard({
  activities,
}: {
  activities: Activity[]
}) {
  const { t } = useTranslation("dashboard")
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("upcoming.title")}</CardTitle>
        <CardAction>
          <ButtonLink to="/agenda" variant="ghost" size="sm">
            {t("upcoming.agenda")}
            <ChevronRight data-icon="inline-end" />
          </ButtonLink>
        </CardAction>
      </CardHeader>

      <CardContent>
        {activities.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <CalendarDays />
              </EmptyMedia>
              <EmptyTitle>{t("upcoming.emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("upcoming.emptyBody")}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <ButtonLink to="/agenda" variant="outline">
                {t("upcoming.browse")}
              </ButtonLink>
            </EmptyContent>
          </Empty>
        ) : (
          <ItemGroup className="gap-1">
            {activities.map((activity) => (
              <Item key={activity.id} className="px-0">
                <ItemContent className="min-w-0">
                  <ItemTitle className="truncate">{activity.title}</ItemTitle>
                  <ItemDescription className="truncate">
                    {[
                      formatWhen(
                        activity.startsAt,
                        activity.endsAt,
                        activity.timezone
                      ),
                      activity.locationName,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  {activity.signedUp ? (
                    <SignupStateBadge activity={activity} />
                  ) : (
                    <ButtonLink to="/agenda" size="sm" variant="outline">
                      {t("signup.signUp")}
                    </ButtonLink>
                  )}
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </CardContent>
    </Card>
  )
}
