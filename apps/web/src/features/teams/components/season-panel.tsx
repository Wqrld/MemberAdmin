import * as React from "react"
import { Download, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TeamOverviewMember } from "@memberadmin/contracts"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { useTenant } from "@/app/tenant"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useOverview, type TeamDetail } from "../api"

type Sort = "name" | "rate" | "flagged"

const percent = (rate: number | null) =>
  rate === null ? "–" : `${Math.round(rate * 100)}%`

/**
 * One dot per training held, oldest to newest: filled = there, ring = missed,
 * half = excused, dash = nobody marked. Shape differs, not just colour.
 */
function HistoryStrip({
  member,
  held,
}: {
  member: TeamOverviewMember
  held: Array<{ startsAt: string; title: string }>
}) {
  const { t } = useTranslation("teams")
  const { timezone } = useTenant()
  const LIMIT = 16
  const history = member.history.slice(-LIMIT)
  const offset = member.history.length - history.length
  return (
    <div
      role="img"
      aria-label={t("season.stripLabel", {
        present: member.present,
        absent: member.absent,
        excused: member.excused,
      })}
      className="flex items-center gap-1"
    >
      {history.map((status, index) => {
        const session = held[offset + index]
        const label = `${session ? formatDate(new Date(session.startsAt), timezone) : ""} · ${status ? t(`attendance.${status.toLowerCase()}`) : t("season.notMarked")}`
        return (
          <span
            key={index}
            title={label}
            aria-hidden
            className={cn(
              "size-2.5 shrink-0 rounded-full",
              status === "PRESENT" && "bg-emerald-600 dark:bg-emerald-500",
              status === "ABSENT" &&
                "border-2 border-red-600 dark:border-red-400",
              status === "EXCUSED" && "bg-foreground/35",
              status === null && "h-0.5 w-2 rounded-none bg-muted-foreground/30"
            )}
          />
        )
      })}
    </div>
  )
}

export function SeasonPanel({ team }: { team: TeamDetail }) {
  const { t } = useTranslation("teams")
  const overview = useOverview(team.id, true)
  const [sort, setSort] = React.useState<Sort>("name")

  const members = React.useMemo(() => {
    const list = [...(overview.data?.members ?? [])]
    if (sort === "rate")
      list.sort(
        (a, b) =>
          (a.rate ?? 2) - (b.rate ?? 2) ||
          a.displayName.localeCompare(b.displayName)
      )
    if (sort === "flagged")
      list.sort(
        (a, b) =>
          b.absentStreak - a.absentStreak ||
          a.displayName.localeCompare(b.displayName)
      )
    return list
  }, [overview.data, sort])

  if (overview.isPending) return <Skeleton className="h-64 w-full" />
  if (overview.isError)
    return (
      <ErrorState
        error={overview.error}
        onRetry={() => void overview.refetch()}
      />
    )

  const data = overview.data
  if (data.sessionsHeld === 0) {
    return (
      <EmptyState
        title={t("season.emptyTitle")}
        description={t("season.emptyBody")}
      />
    )
  }
  const flagged = data.members.filter(
    (m) => m.absentStreak >= data.streakThreshold
  )

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-pretty">
          {t("season.summary", {
            count: data.sessionsHeld,
            rate: percent(data.averageAttendance),
          })}
        </p>
        <a
          href={`/api/teams/${team.id}/attendance.csv`}
          download
          className={buttonVariants({ variant: "outline", className: "h-10" })}
        >
          <Download aria-hidden /> {t("season.export")}
        </a>
      </div>

      {flagged.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert
              aria-hidden
              className="size-4 text-amber-600 dark:text-amber-400"
            />
            {t("season.flaggedTitle")}
          </p>
          <ul className="flex flex-wrap gap-2">
            {flagged.map((m) => (
              <li key={m.memberId}>
                <Badge
                  variant="outline"
                  className="h-7 bg-background px-2.5 text-sm"
                >
                  {t("season.flaggedItem", {
                    name: m.displayName,
                    count: m.absentStreak,
                  })}
                </Badge>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            {t("season.flaggedHelp", { count: data.streakThreshold })}
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-base font-semibold">
          {t("season.players")}
        </h2>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {t("season.sort")}
          <NativeSelect
            value={sort}
            onChange={(event) => setSort(event.target.value as Sort)}
            className="h-10 w-40 text-base text-foreground md:text-sm"
          >
            <option value="name">{t("season.sortName")}</option>
            <option value="rate">{t("season.sortRate")}</option>
            <option value="flagged">{t("season.sortFlagged")}</option>
          </NativeSelect>
        </label>
      </div>

      <ul className="flex flex-col divide-y rounded-xl border bg-card">
        {members.map((member) => (
          <li
            key={member.memberId}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4"
          >
            <div className="flex min-w-0 flex-1 items-center justify-between gap-3 sm:justify-start">
              <span className="min-w-0 truncate font-medium sm:w-44 sm:flex-none">
                {member.displayName}
              </span>
              <span className="font-medium tabular-nums sm:order-last sm:ml-auto sm:w-12 sm:text-right">
                {percent(member.rate)}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <HistoryStrip member={member} held={data.held} />
              {member.absentStreak >= data.streakThreshold ? (
                <Badge
                  variant="outline"
                  className="border-amber-500/50 text-amber-700 dark:text-amber-300"
                >
                  {t("season.streak", { count: member.absentStreak })}
                </Badge>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t("season.legend")}</p>
    </div>
  )
}
