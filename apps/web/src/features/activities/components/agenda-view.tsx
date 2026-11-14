import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { CalendarDays, CalendarRange, List } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useAgenda, useAudience, type ActivityFilters } from "../api"
import {
  dayKey,
  formatDayHeading,
  groupByDay,
  monthKey,
  parseMonthKey,
} from "../lib"
import { type AgendaSearch } from "../search"
import { ActivityCard } from "./activity-card"
import { MonthGrid } from "./month-grid"

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy>
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} className="h-28 w-full rounded-xl" />
      ))}
    </div>
  )
}

/**
 * The agenda, for visitors (`/activities`) and members (`/agenda`) alike: the
 * API decides what each may see, so there is nothing to filter client-side
 * except drafts an organiser would otherwise see mixed in.
 */
export function AgendaView({ path }: { path: "/agenda" | "/activities" }) {
  const { t } = useTranslation("activities")
  const tenant = useTenant()
  const signedIn = useAudience() === "member"
  const search = useSearch({ strict: false }) as AgendaSearch
  const navigate = useNavigate()

  const view = search.view ?? "list"
  const month = search.month ?? monthKey(new Date())
  const mine = signedIn && search.mine === true

  const setSearch = (patch: Partial<AgendaSearch>) =>
    void navigate({
      to: path,
      search: ((previous: AgendaSearch) => ({ ...previous, ...patch })) as never,
      replace: true,
    })

  const filters = React.useMemo<ActivityFilters>(() => {
    if (view === "month") {
      const first = parseMonthKey(month)
      return {
        from: new Date(first.getFullYear(), first.getMonth(), 0),
        to: new Date(first.getFullYear(), first.getMonth() + 1, 2),
        category: search.category,
        mine: mine ? true : undefined,
      }
    }
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return {
      from: start,
      category: search.category,
      mine: mine ? true : undefined,
    }
  }, [view, month, search.category, mine])

  const agenda = useAgenda(filters, { autoLoadAll: view === "month" })
  const activities = React.useMemo(
    () => agenda.items.filter((activity) => activity.status !== "DRAFT"),
    [agenda.items]
  )

  // Categories only appear in results, so remember every one we have seen:
  // otherwise filtering to one would empty the list of choices.
  const [seen, setSeen] = React.useState<string[]>([])
  const merged = new Set(seen)
  for (const activity of activities)
    if (activity.category) merged.add(activity.category)
  if (search.category) merged.add(search.category)
  if (merged.size !== seen.length) setSeen([...merged].sort())

  const filtered = !!search.category || mine
  const groups = groupByDay(activities)
  const selectedDay =
    search.day ??
    (view === "month"
      ? dayKey(new Date(), tenant.timezone)
      : undefined)
  const monthActivities = activities.filter(
    (activity) => dayKey(activity.startsAt, tenant.timezone) === selectedDay
  )

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t(signedIn ? "agenda.title" : "public.title")}
        description={t(signedIn ? "agenda.description" : "public.description")}
      />

      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup
          value={[view]}
          onValueChange={(value) => {
            const next = value[0]
            if (next === "list" || next === "month")
              setSearch({ view: next === "month" ? "month" : undefined })
          }}
          variant="outline"
          spacing={0}
          aria-label={t("filters.view")}
        >
          <ToggleGroupItem value="list" aria-label={t("filters.list")}>
            <List data-icon="inline-start" />
            {t("filters.list")}
          </ToggleGroupItem>
          <ToggleGroupItem value="month" aria-label={t("filters.month")}>
            <CalendarRange data-icon="inline-start" />
            {t("filters.month")}
          </ToggleGroupItem>
        </ToggleGroup>

        {seen.length > 0 ? (
          <div className="w-44">
            <NativeSelect
              aria-label={t("filters.category")}
              value={search.category ?? ""}
              onChange={(event) =>
                setSearch({ category: event.target.value || undefined })
              }
            >
              <option value="">{t("filters.allCategories")}</option>
              {seen.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}

        {signedIn ? (
          <div className="flex items-center gap-2">
            <Switch
              id="agenda-mine"
              checked={mine}
              onCheckedChange={(checked) =>
                setSearch({ mine: checked ? true : undefined })
              }
            />
            <Label htmlFor="agenda-mine">{t("filters.mine")}</Label>
          </div>
        ) : null}
      </div>

      {agenda.isError ? (
        <ErrorState
          title={t("loadError")}
          error={agenda.error}
          onRetry={() => void agenda.refetch()}
        />
      ) : agenda.isPending ? (
        <ListSkeleton />
      ) : view === "month" ? (
        <div className="flex flex-col gap-5">
          <MonthGrid
            month={month}
            onMonthChange={(next) => setSearch({ month: next, day: undefined })}
            activities={activities}
            selectedDay={selectedDay}
            onSelectDay={(day) => setSearch({ day })}
            timezone={tenant.timezone}
          />
          {monthActivities.length > 0 ? (
            <div className="flex flex-col gap-3">
              {monthActivities.map((activity) => (
                <ActivityCard
                  key={activity.id}
                  activity={activity}
                  signedIn={signedIn}
                />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {activities.length === 0
                ? t("month.empty")
                : t("month.pickDay")}
            </p>
          )}
        </div>
      ) : activities.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={t(filtered ? "empty.filteredTitle" : "empty.title")}
          description={t(filtered ? "empty.filteredBody" : "empty.body")}
          filtered={filtered}
          onClearFilters={() =>
            setSearch({ category: undefined, mine: undefined })
          }
        />
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((group) => (
            <section key={group.key} className="flex flex-col gap-2">
              <h2 className="text-sm font-medium text-muted-foreground capitalize">
                {formatDayHeading(group.date, group.timezone)}
              </h2>
              {group.items.map((activity) => (
                <ActivityCard
                  key={activity.id}
                  activity={activity}
                  signedIn={signedIn}
                />
              ))}
            </section>
          ))}
          {agenda.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                disabled={agenda.isFetchingNextPage}
                onClick={() => void agenda.fetchNextPage()}
              >
                {t("loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
