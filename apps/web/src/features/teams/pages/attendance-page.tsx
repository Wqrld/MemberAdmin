import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import { ArrowLeft, Check, MapPin, TriangleAlert, UserPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TeamAttendanceRow } from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import {
  useAttendanceSheet,
  useSaveAttendance,
  useTeam,
  type TeamAttendanceStatus,
} from "../api"
import { PlayerPickerDialog } from "../components/player-picker"
import { PersonAvatar } from "../components/person-avatar"
import { ANSWERS, ATTENDANCE, whenText } from "../lib"

type Entry = {
  memberId: string
  status: TeamAttendanceStatus | null
  reason?: string | null
}

/** Three big targets per player. Tapping the active one again clears the mark. */
function MarkButtons({
  row,
  onMark,
}: {
  row: TeamAttendanceRow
  onMark: (status: TeamAttendanceStatus | null) => void
}) {
  const { t } = useTranslation("teams")
  return (
    <div
      role="group"
      aria-label={t("attendance.markFor", { name: row.displayName })}
      className="flex shrink-0 gap-1.5"
    >
      {ATTENDANCE.map((option) => {
        const selected = row.status === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            aria-label={t(`attendance.${option.key}Named`, {
              name: row.displayName,
            })}
            onClick={() => onMark(selected ? null : option.value)}
            className={cn(
              "flex size-12 items-center justify-center rounded-xl border transition-[background-color,transform] outline-none select-none",
              "focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-95 motion-reduce:active:scale-100",
              selected
                ? option.active
                : "border-border bg-background text-muted-foreground hover:bg-muted"
            )}
          >
            <option.icon aria-hidden className="size-5" />
          </button>
        )
      })}
    </div>
  )
}

function AnswerHint({ row }: { row: TeamAttendanceRow }) {
  const { t } = useTranslation("teams")
  const answer = ANSWERS.find((a) => a.value === row.availability)
  if (!answer) return <span>{t("attendance.noAnswer")}</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={cn("size-2 rounded-full", answer.dot)} />
      {t(`attendance.answered.${answer.key}`)}
      {row.availabilityComment ? ` · ${row.availabilityComment}` : ""}
    </span>
  )
}

function ReasonField({
  row,
  onSave,
}: {
  row: TeamAttendanceRow
  onSave: (reason: string) => void
}) {
  const { t } = useTranslation("teams")
  const [value, setValue] = React.useState(row.reason ?? "")
  return (
    <Input
      value={value}
      maxLength={200}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => value.trim() !== (row.reason ?? "") && onSave(value.trim())}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur()
      }}
      placeholder={t("attendance.reason")}
      aria-label={t("attendance.reasonFor", { name: row.displayName })}
      className="h-10 basis-full text-base"
    />
  )
}

export function AttendancePage() {
  const { t } = useTranslation("teams")
  const { id, trainingId } = useParams({ strict: false }) as {
    id: string
    trainingId: string
  }
  const sheet = useAttendanceSheet(id, trainingId)
  const team = useTeam(id)
  const save = useSaveAttendance(id, trainingId)
  const [filter, setFilter] = React.useState<"all" | "todo">("all")
  const [adding, setAdding] = React.useState(false)

  const rows = React.useMemo(() => sheet.data?.rows ?? [], [sheet.data])
  const counts = React.useMemo(() => {
    const c = { PRESENT: 0, ABSENT: 0, EXCUSED: 0, todo: 0 }
    for (const row of rows) {
      if (row.status) c[row.status]++
      else c.todo++
    }
    return c
  }, [rows])
  const done = rows.length - counts.todo
  const shown = filter === "todo" ? rows.filter((row) => !row.status) : rows

  const mark = (entries: Entry[]) => save.mutate(entries)
  const markRest = (status: TeamAttendanceStatus) =>
    mark(
      rows
        .filter((row) => !row.status)
        .map((row) => ({ memberId: row.memberId, status }))
    )

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 pb-2 md:p-6">
      <Link
        to="/teams/$id"
        params={{ id }}
        className="inline-flex min-h-10 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {team.data?.name ?? t("back")}
      </Link>

      {sheet.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : sheet.isError ? (
        <ErrorState error={sheet.error} onRetry={() => void sheet.refetch()} />
      ) : (
        <>
          <header className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="font-heading text-xl font-semibold tracking-tight text-balance">
                {whenText(sheet.data.training)}
              </h1>
              {sheet.data.training.kind !== "TRAINING" ? (
                <Badge variant="secondary">
                  {t(`kind.${sheet.data.training.kind}`)}
                </Badge>
              ) : null}
            </div>
            {sheet.data.training.locationName ? (
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <MapPin aria-hidden className="size-4" />
                {sheet.data.training.locationName}
              </p>
            ) : null}
            <div className="flex items-center gap-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={rows.length}
                aria-valuenow={done}
                aria-label={t("attendance.progress", {
                  done,
                  total: rows.length,
                })}
                className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-emerald-600 transition-[width] duration-300 ease-out motion-reduce:transition-none dark:bg-emerald-500"
                  style={{
                    width: rows.length ? `${(done / rows.length) * 100}%` : 0,
                  }}
                />
              </div>
              <p
                className="text-sm font-medium tabular-nums"
                aria-live="polite"
              >
                {t("attendance.progress", { done, total: rows.length })}
              </p>
              {save.isPending ? (
                <Spinner
                  className="size-4 text-muted-foreground"
                  aria-label={t("attendance.saving")}
                />
              ) : null}
            </div>
          </header>

          <div className="flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label={t("attendance.filter")}
              className="flex gap-1.5"
            >
              {(["all", "todo"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={cn(
                    "min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    filter === value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background hover:bg-muted"
                  )}
                >
                  {value === "all"
                    ? t("attendance.all", { count: rows.length })
                    : t("attendance.todo", { count: counts.todo })}
                </button>
              ))}
            </div>
            <Button
              variant="ghost"
              className="h-10"
              onClick={() => setAdding(true)}
            >
              <UserPlus aria-hidden /> {t("attendance.addPlayer")}
            </Button>
          </div>

          {shown.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
              {rows.length === 0
                ? t("attendance.noRoster")
                : t("attendance.allDone")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((row) => {
                const streak = row.recentAbsences >= 3
                return (
                  <li
                    key={row.memberId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card p-2.5"
                  >
                    <PersonAvatar
                      name={row.displayName}
                      photoUrl={row.photoUrl}
                      size="lg"
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="leading-tight font-medium text-balance">
                        {row.displayName}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <AnswerHint row={row} />
                      </span>
                      {streak ? (
                        <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300">
                          <TriangleAlert aria-hidden className="size-3.5" />
                          {t("attendance.streak", {
                            count: row.recentAbsences,
                          })}
                        </span>
                      ) : null}
                    </div>
                    <MarkButtons
                      row={row}
                      onMark={(status) =>
                        mark([{ memberId: row.memberId, status }])
                      }
                    />
                    {row.status === "ABSENT" || row.status === "EXCUSED" ? (
                      <ReasonField
                        key={`${row.memberId}-${row.status}`}
                        row={row}
                        onSave={(reason) =>
                          mark([
                            {
                              memberId: row.memberId,
                              status: row.status,
                              reason,
                            },
                          ])
                        }
                      />
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}

          {/* Sits above the member bottom bar on phones, flush with the edge on desktop. */}
          <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 mt-2 border-t bg-background/95 px-4 py-3 backdrop-blur-sm md:bottom-0 md:mx-0 md:rounded-xl md:border">
            {counts.todo > 0 ? (
              <div className="flex gap-2">
                <Button
                  className="h-12 flex-1 text-base"
                  disabled={save.isPending}
                  onClick={() => markRest("PRESENT")}
                >
                  <Check aria-hidden className="size-5" />
                  {done === 0
                    ? t("attendance.everyonePresent")
                    : t("attendance.restPresent", { count: counts.todo })}
                </Button>
                {done > 0 ? (
                  <Button
                    variant="outline"
                    className="h-12 text-base"
                    disabled={save.isPending}
                    onClick={() => markRest("ABSENT")}
                  >
                    {t("attendance.restAbsent")}
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <p
                  className="text-sm font-medium tabular-nums"
                  aria-live="polite"
                >
                  {t("attendance.summary", {
                    present: counts.PRESENT,
                    absent: counts.ABSENT,
                    excused: counts.EXCUSED,
                  })}
                </p>
                <Link
                  to="/teams/$id"
                  params={{ id }}
                  className={buttonVariants({ className: "h-12 text-base" })}
                >
                  {t("attendance.finish")}
                </Link>
              </div>
            )}
          </div>

          {adding ? (
            <PlayerPickerDialog
              teamId={id}
              open
              onOpenChange={(open) => {
                setAdding(open)
                if (!open) void sheet.refetch()
              }}
            />
          ) : null}
        </>
      )}
    </div>
  )
}
