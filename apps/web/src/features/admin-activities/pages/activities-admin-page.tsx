import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import {
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  MoreHorizontal,
  Pencil,
  Repeat,
  Rocket,
  Search,
  Table2,
  XCircle,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { ResponsiveList } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  useActivityList,
  type Activity,
  type ActivityFilters,
  type ActivityStatus,
} from "@/features/activities/api"
import { ActivityCard } from "@/features/activities/components/activity-card"
import { CapacityMeter } from "@/features/activities/components/capacity-meter"
import { MonthGrid } from "@/features/activities/components/month-grid"
import { dayKey, monthKey, parseMonthKey } from "@/features/activities/lib"
import { formatWhen } from "@/lib/format"
import { type AdminSearch } from "../search"
import {
  CancelActivityDialog,
  PublishActivityDialog,
} from "../components/action-dialogs"

const STATUSES = ["DRAFT", "PUBLISHED", "CANCELLED"] as const

function StatusBadge({ activity }: { activity: Activity }) {
  const { t } = useTranslation("admin-activities")
  const variant =
    activity.status === "CANCELLED"
      ? "destructive"
      : activity.status === "DRAFT"
        ? "outline"
        : "secondary"
  return <Badge variant={variant}>{t(`status.${activity.status}`)}</Badge>
}

export function ActivitiesAdminPage() {
  const { t } = useTranslation("admin-activities")
  const { tenant } = useSession()
  const search = useSearch({ strict: false }) as AdminSearch
  const navigate = useNavigate()
  const setSearch = (patch: Partial<AdminSearch>) =>
    void navigate({
      to: "/admin/activities",
      search: ((previous: AdminSearch) => ({ ...previous, ...patch })) as never,
      replace: true,
    })

  const view = search.view ?? "table"
  const month = search.month ?? monthKey(new Date())
  const [typed, setTyped] = React.useState(search.q ?? "")
  const [publishing, setPublishing] = React.useState<Activity>()
  const [cancelling, setCancelling] = React.useState<Activity>()

  const filters = React.useMemo<ActivityFilters>(() => {
    if (view === "month") {
      const first = parseMonthKey(month)
      return {
        from: new Date(first.getFullYear(), first.getMonth(), 0),
        to: new Date(first.getFullYear(), first.getMonth() + 1, 2),
        status: search.status,
      }
    }
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return {
      from: search.scope === "all" ? undefined : start,
      status: search.status,
    }
  }, [view, month, search.status, search.scope])

  const list = useActivityList(filters, { autoLoadAll: view === "month" })
  const query = (search.q ?? "").trim().toLowerCase()
  const rows = React.useMemo(
    () =>
      query
        ? list.items.filter((activity) =>
            [activity.title, activity.category, activity.locationName]
              .filter(Boolean)
              .join(" ")
              .toLowerCase()
              .includes(query)
          )
        : list.items,
    [list.items, query]
  )

  const navigateTo = (activity: Activity) =>
    void navigate({
      to: "/admin/activities/$id",
      params: { id: activity.id } as never,
    })

  const columns = React.useMemo<ColumnDef<Activity, unknown>[]>(
    () => [
      {
        id: "title",
        header: t("columns.title"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.title}</span>
            {row.original.category ? (
              <span className="text-xs text-muted-foreground">
                {row.original.category}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: "when",
        header: t("columns.when"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {formatWhen(
              row.original.startsAt,
              row.original.endsAt,
              row.original.timezone
            )}
          </span>
        ),
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <StatusBadge activity={row.original} />,
      },
      {
        id: "places",
        header: t("columns.places"),
        cell: ({ row }) => (
          <CapacityMeter
            activity={row.original}
            className="min-w-32 sm:items-stretch"
          />
        ),
      },
      {
        id: "visibility",
        header: t("columns.visibility"),
        meta: { mobile: "hidden" },
        cell: ({ row }) => t(`visibility.${row.original.visibility}`),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        meta: { mobile: "hidden", className: "w-10" },
        cell: ({ row }) => (
          <RowMenu
            activity={row.original}
            onPublish={() => setPublishing(row.original)}
            onCancel={() => setCancelling(row.original)}
          />
        ),
      },
    ],
    [t]
  )

  const filtered = !!search.status || !!search.q
  const selectedDay = search.day ?? dayKey(new Date(), tenant.timezone)
  const dayItems = rows.filter(
    (activity) => dayKey(activity.startsAt, tenant.timezone) === selectedDay
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <Can permission={PERMISSIONS.ACTIVITIES_WRITE}>
            <ButtonLink to="/admin/activities/series/new" variant="outline">
              <Repeat data-icon="inline-start" />
              {t("newSeries")}
            </ButtonLink>
            <ButtonLink to="/admin/activities/new">
              <CalendarPlus data-icon="inline-start" />
              {t("new")}
            </ButtonLink>
          </Can>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={typed}
            placeholder={t("search")}
            aria-label={t("search")}
            className="pl-8"
            onChange={(event) => {
              setTyped(event.target.value)
              setSearch({ q: event.target.value || undefined })
            }}
          />
        </div>
        <div className="w-40">
          <NativeSelect
            aria-label={t("columns.status")}
            value={search.status ?? ""}
            onChange={(event) =>
              setSearch({
                status: (event.target.value || undefined) as ActivityStatus,
              })
            }
          >
            <option value="">{t("filters.anyStatus")}</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        {view === "table" ? (
          <div className="w-40">
            <NativeSelect
              aria-label={t("filters.scope")}
              value={search.scope ?? "upcoming"}
              onChange={(event) =>
                setSearch({
                  scope: event.target.value === "all" ? "all" : undefined,
                })
              }
            >
              <option value="upcoming">{t("filters.upcoming")}</option>
              <option value="all">{t("filters.all")}</option>
            </NativeSelect>
          </div>
        ) : null}
        <ToggleGroup
          value={[view]}
          variant="outline"
          spacing={0}
          className="ml-auto"
          aria-label={t("filters.view")}
          onValueChange={(value) => {
            const next = value[0]
            if (next)
              setSearch({ view: next === "month" ? "month" : undefined })
          }}
        >
          <ToggleGroupItem value="table" aria-label={t("filters.table")}>
            <Table2 data-icon="inline-start" />
            <span className="max-sm:sr-only">{t("filters.table")}</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="month" aria-label={t("filters.month")}>
            <CalendarRange data-icon="inline-start" />
            <span className="max-sm:sr-only">{t("filters.month")}</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {view === "month" ? (
        <div className="flex flex-col gap-5">
          <MonthGrid
            month={month}
            onMonthChange={(next) => setSearch({ month: next, day: undefined })}
            activities={rows}
            selectedDay={selectedDay}
            onSelectDay={(day) => setSearch({ day })}
            timezone={tenant.timezone}
          />
          <div className="flex flex-col gap-3">
            {dayItems.map((activity) => (
              <ActivityCard
                key={activity.id}
                activity={activity}
                signedIn
                admin
                showActions={false}
              />
            ))}
          </div>
        </div>
      ) : (
        <ResponsiveList
          columns={columns}
          data={rows}
          getRowId={(activity) => activity.id}
          isLoading={list.isPending}
          error={list.isError ? list.error : undefined}
          onRetry={() => void list.refetch()}
          onRowClick={navigateTo}
          hasNextPage={!!list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={
            <EmptyState
              icon={CalendarDays}
              title={t(filtered ? "empty.filteredTitle" : "empty.title")}
              description={t(filtered ? "empty.filteredBody" : "empty.body")}
              filtered={filtered}
              onClearFilters={() => {
                setTyped("")
                setSearch({ status: undefined, q: undefined, scope: undefined })
              }}
              action={
                <Can permission={PERMISSIONS.ACTIVITIES_WRITE}>
                  <ButtonLink to="/admin/activities/new">{t("new")}</ButtonLink>
                </Can>
              }
            />
          }
        />
      )}

      {publishing ? (
        <PublishActivityDialog
          activity={publishing}
          open
          onOpenChange={(open) => !open && setPublishing(undefined)}
        />
      ) : null}
      {cancelling ? (
        <CancelActivityDialog
          activity={cancelling}
          open
          onOpenChange={(open) => !open && setCancelling(undefined)}
        />
      ) : null}
    </div>
  )
}

function RowMenu({
  activity,
  onPublish,
  onCancel,
}: {
  activity: Activity
  onPublish: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation("admin-activities")
  const navigate = useNavigate()
  const { can } = useSession()
  const editable =
    activity.status !== "CANCELLED" && can(PERMISSIONS.ACTIVITIES_WRITE)
  const publishable =
    activity.status === "DRAFT" && can(PERMISSIONS.ACTIVITIES_PUBLISH)
  const cancellable =
    (activity.status === "PUBLISHED" || activity.status === "DRAFT") &&
    can(PERMISSIONS.ACTIVITIES_WRITE)

  return (
    <div onClick={(event) => event.stopPropagation()}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("columns.actions")}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onClick={() =>
              void navigate({
                to: "/admin/activities/$id",
                params: { id: activity.id } as never,
              })
            }
          >
            <CalendarDays />
            {t("menu.open")}
          </DropdownMenuItem>
          {editable ? (
            <DropdownMenuItem
              onClick={() =>
                void navigate({
                  to: "/admin/activities/$id/edit",
                  params: { id: activity.id } as never,
                })
              }
            >
              <Pencil />
              {t("menu.edit")}
            </DropdownMenuItem>
          ) : null}
          {publishable ? (
            <DropdownMenuItem onClick={onPublish}>
              <Rocket />
              {t("menu.publish")}
            </DropdownMenuItem>
          ) : null}
          {cancellable ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onCancel}>
                <XCircle />
                {t("menu.cancel")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
