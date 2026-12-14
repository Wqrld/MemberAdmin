import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import {
  ArrowLeft,
  CalendarCheck,
  Check,
  ClipboardCheck,
  Clock,
  MapPin,
  Pencil,
  Printer,
  Rocket,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useActivity } from "@/features/activities/api"
import { CapacityMeter } from "@/features/activities/components/capacity-meter"
import { LiveCheckInCard } from "@/features/checkin/components/live-checkin-card"
import { TicketSalesLink } from "@/features/tickets/components/ticket-sales-link"
import { formatFullWhen } from "@/features/activities/lib"
import { isApiError } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import {
  memberName,
  useAvailability,
  useMarkAttendance,
  useRemoveSignup,
  useSignups,
  type SignupRow,
} from "../api"
import { AddParticipantDialog } from "../components/add-participant-dialog"
import {
  CancelActivityDialog,
  PublishActivityDialog,
} from "../components/action-dialogs"

type Mode = "participants" | "attendance" | "availability"

function RunSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-16 w-full rounded-xl" />
      <Skeleton className="h-16 w-full rounded-xl" />
    </div>
  )
}

/**
 * The organiser's page at the event itself. Built for a phone held in one hand
 * in a sports hall: big targets, the most-used action first, one save for the
 * whole attendance sheet. A print stylesheet turns the same data into a
 * paper list for when the Wi-Fi is not there.
 */
export function RunActivityPage() {
  const { t } = useTranslation("admin-activities")
  const { id = "" } = useParams({ strict: false }) as { id?: string }
  const { can } = useSession()
  const query = useActivity(id)
  const signups = useSignups(id)
  const activity = query.data
  const canManage = can(PERMISSIONS.SIGNUPS_MANAGE)

  const [mode, setMode] = React.useState<Mode | undefined>()
  const [adding, setAdding] = React.useState(false)
  const [publishing, setPublishing] = React.useState(false)
  const [cancelling, setCancelling] = React.useState(false)

  if (query.isPending) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
        <RunSkeleton />
      </div>
    )
  }
  if (query.isError || !activity) {
    const notFound = isApiError(query.error) && query.error.status === 404
    return (
      <div className="mx-auto w-full max-w-lg p-6">
        <ErrorState
          error={query.error}
          title={notFound ? t("run.notFound") : undefined}
          onRetry={() => void query.refetch()}
        />
      </div>
    )
  }

  const rows = signups.data ?? []
  const registered = rows.filter((row) => row.status !== "WAITLISTED")
  const waitlisted = rows
    .filter((row) => row.status === "WAITLISTED")
    .sort((a, b) => (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0))
  const present = registered.filter((row) => row.status === "ATTENDED").length

  const now = new Date()
  const live =
    activity.status === "PUBLISHED" &&
    now.getTime() > activity.startsAt.getTime() - 2 * 3_600_000 &&
    now.getTime() < activity.endsAt.getTime() + 3 * 3_600_000
  const activeMode: Mode =
    mode ?? (live && canManage ? "attendance" : "participants")
  const cancelled = activity.status === "CANCELLED"

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 pb-28 md:p-6 print:p-0">
      <div className="print:hidden">
        <Link
          to="/admin/activities"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft data-icon="inline-start" />
          {t("title")}
        </Link>
      </div>

      <header className="flex flex-col gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant={
              cancelled
                ? "destructive"
                : activity.status === "DRAFT"
                  ? "outline"
                  : "secondary"
            }
          >
            {t(`status.${activity.status}`)}
          </Badge>
          <Badge variant="outline">
            {t(`visibility.${activity.visibility}`)}
          </Badge>
        </div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-3xl">
          {activity.title}
        </h1>
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
          <li className="flex items-center gap-2">
            <Clock className="size-4 shrink-0" aria-hidden />
            <span className="capitalize">{formatFullWhen(activity)}</span>
          </li>
          {activity.locationName ? (
            <li className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden />
              {activity.locationName}
            </li>
          ) : null}
        </ul>
        {cancelled && activity.cancellationReason ? (
          <p className="text-sm text-destructive">
            {t("run.cancelledReason", { reason: activity.cancellationReason })}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2 print:hidden">
          <Can permission={PERMISSIONS.ACTIVITIES_PUBLISH}>
            {activity.status === "DRAFT" ? (
              <Button onClick={() => setPublishing(true)}>
                <Rocket data-icon="inline-start" />
                {t("menu.publish")}
              </Button>
            ) : null}
          </Can>
          <Can permission={PERMISSIONS.ACTIVITIES_WRITE}>
            {!cancelled ? (
              <>
                <Link
                  to="/admin/activities/$id/edit"
                  params={{ id } as never}
                  className={buttonVariants({ variant: "outline" })}
                >
                  <Pencil data-icon="inline-start" />
                  {t("menu.edit")}
                </Link>
                <Button variant="outline" onClick={() => setCancelling(true)}>
                  <XCircle data-icon="inline-start" />
                  {t("menu.cancel")}
                </Button>
              </>
            ) : null}
          </Can>
          <TicketSalesLink activityId={id} />
          <Button variant="outline" onClick={() => window.print()}>
            <Printer data-icon="inline-start" />
            {t("run.print")}
          </Button>
        </div>
      </header>

      <section
        aria-label={t("run.numbers")}
        className="grid grid-cols-3 gap-2 text-center print:hidden"
      >
        <Stat label={t("run.registered")} value={registered.length} />
        <Stat label={t("run.waitlist")} value={waitlisted.length} />
        <Stat label={t("run.present")} value={present} />
      </section>
      <CapacityMeter activity={activity} className="print:hidden" />
      {live && !activity.teamId ? <LiveCheckInCard activityId={id} /> : null}

      {signups.isError ? (
        <ErrorState
          error={signups.error}
          onRetry={() => void signups.refetch()}
        />
      ) : signups.isPending ? (
        <RunSkeleton />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            {canManage || activity.collectAvailability ? (
              <ToggleGroup
                variant="outline"
                spacing={0}
                value={[activeMode]}
                onValueChange={(value) => {
                  const next = value[0]
                  if (
                    next === "participants" ||
                    next === "attendance" ||
                    next === "availability"
                  )
                    setMode(next)
                }}
                aria-label={t("run.mode")}
              >
                <ToggleGroupItem value="participants" className="min-h-11 px-4">
                  <Users data-icon="inline-start" />
                  {t("run.participants")}
                </ToggleGroupItem>
                {canManage ? (
                  <ToggleGroupItem value="attendance" className="min-h-11 px-4">
                    <ClipboardCheck data-icon="inline-start" />
                    {t("run.attendance")}
                  </ToggleGroupItem>
                ) : null}
                {activity.collectAvailability ? (
                  <ToggleGroupItem
                    value="availability"
                    className="min-h-11 px-4"
                  >
                    <CalendarCheck data-icon="inline-start" />
                    {t("run.availability")}
                  </ToggleGroupItem>
                ) : null}
              </ToggleGroup>
            ) : (
              <span />
            )}
            {canManage && !cancelled && activeMode === "participants" ? (
              <Button className="min-h-11" onClick={() => setAdding(true)}>
                <UserPlus data-icon="inline-start" />
                {t("add.title")}
              </Button>
            ) : null}
          </div>

          {activeMode === "availability" && activity.collectAvailability ? (
            <div className="print:hidden">
              <AvailabilityList activityId={id} />
            </div>
          ) : activeMode === "attendance" && canManage ? (
            <AttendanceSheet
              activityId={id}
              rows={registered}
              disabled={cancelled}
            />
          ) : (
            <div className="print:hidden">
              <ParticipantLists
                activityId={id}
                registered={registered}
                waitlisted={waitlisted}
                canManage={canManage && !cancelled}
                onAdd={() => setAdding(true)}
              />
            </div>
          )}

          <PrintSheet
            title={activity.title}
            when={formatFullWhen(activity)}
            location={activity.locationName}
            rows={registered}
            waitlist={waitlisted}
          />
        </>
      )}

      <AddParticipantDialog
        activityId={id}
        open={adding}
        onOpenChange={setAdding}
        existing={new Set(rows.map((row) => row.member.id))}
      />
      <PublishActivityDialog
        activity={activity}
        open={publishing}
        onOpenChange={setPublishing}
      />
      <CancelActivityDialog
        activity={activity}
        open={cancelling}
        onOpenChange={setCancelling}
      />
    </div>
  )
}

function AvailabilityList({ activityId }: { activityId: string }) {
  const { t } = useTranslation("admin-activities")
  const query = useAvailability(activityId, true)
  if (query.isError)
    return (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    )
  if (!query.data) return <RunSkeleton />
  const { items, counts } = query.data
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2 text-center">
        <Stat label={t("run.availYes")} value={counts.YES} />
        <Stat label={t("run.availMaybe")} value={counts.MAYBE} />
        <Stat label={t("run.availNo")} value={counts.NO} />
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title={t("run.availNone")}
          description={t("run.availNoneBody")}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((entry) => (
            <li
              key={entry.memberId}
              className="flex items-start justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <div className="font-medium">{entry.displayName}</div>
                {entry.comment ? (
                  <div className="text-sm text-muted-foreground">
                    {entry.comment}
                  </div>
                ) : null}
              </div>
              <Badge
                variant={
                  entry.response === "YES"
                    ? "default"
                    : entry.response === "NO"
                      ? "outline"
                      : "secondary"
                }
              >
                {t(
                  `run.avail${entry.response === "YES" ? "Yes" : entry.response === "NO" ? "No" : "Maybe"}`
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="font-heading text-2xl font-semibold tabular-nums">
        {value}
      </div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

function SignupBadge({ row }: { row: SignupRow }) {
  const { t } = useTranslation("admin-activities")
  if (row.status === "ATTENDED")
    return <Badge variant="secondary">{t("run.attended")}</Badge>
  if (row.status === "NO_SHOW")
    return <Badge variant="outline">{t("run.noShow")}</Badge>
  return null
}

function ParticipantRow({
  row,
  position,
  onRemove,
}: {
  row: SignupRow
  position?: number | null
  onRemove?: () => void
}) {
  const { t } = useTranslation("admin-activities")
  return (
    <li className="flex items-center gap-3 rounded-xl border bg-card p-3">
      {position != null ? (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium tabular-nums">
          {position}
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{memberName(row.member)}</span>
          <SignupBadge row={row} />
          {row.guestCount > 0 ? (
            <Badge variant="outline">
              {t("run.guests", { count: row.guestCount })}
            </Badge>
          ) : null}
        </div>
        {row.comment ? (
          <p className="text-sm text-muted-foreground">“{row.comment}”</p>
        ) : null}
      </div>
      {onRemove ? (
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label={t("run.remove", { name: memberName(row.member) })}
          onClick={onRemove}
        >
          <X />
        </Button>
      ) : null}
    </li>
  )
}

function ParticipantLists({
  activityId,
  registered,
  waitlisted,
  canManage,
  onAdd,
}: {
  activityId: string
  registered: SignupRow[]
  waitlisted: SignupRow[]
  canManage: boolean
  onAdd: () => void
}) {
  const { t } = useTranslation("admin-activities")
  const remove = useRemoveSignup(activityId)
  const [removing, setRemoving] = React.useState<SignupRow>()

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-semibold">
          {t("run.registeredHeading", { count: registered.length })}
        </h2>
        {registered.length === 0 ? (
          <EmptyState
            icon={Users}
            title={t("run.noneTitle")}
            description={t("run.noneBody")}
            action={
              canManage ? (
                <Button onClick={onAdd}>
                  <UserPlus data-icon="inline-start" />
                  {t("add.title")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {registered.map((row) => (
              <ParticipantRow
                key={row.id}
                row={row}
                {...(canManage ? { onRemove: () => setRemoving(row) } : {})}
              />
            ))}
          </ul>
        )}
      </section>

      {waitlisted.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-heading text-lg font-semibold">
            {t("run.waitlistHeading", { count: waitlisted.length })}
          </h2>
          <ul className="flex flex-col gap-2">
            {waitlisted.map((row) => (
              <ParticipantRow
                key={row.id}
                row={row}
                position={row.waitlistPosition}
                {...(canManage ? { onRemove: () => setRemoving(row) } : {})}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {removing ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setRemoving(undefined)}
          title={t("run.removeTitle", { name: memberName(removing.member) })}
          description={t(
            removing.status === "WAITLISTED"
              ? "run.removeWaitlistBody"
              : "run.removeBody"
          )}
          confirmLabel={t("run.removeConfirm")}
          pending={remove.isPending}
          onConfirm={() =>
            remove.mutate(removing.member.id, {
              onSuccess: () => {
                toast.success(t("run.removed"))
                setRemoving(undefined)
              },
            })
          }
        />
      ) : null}
    </div>
  )
}

/**
 * One tap marks someone present; a second button marks no-show. Nothing is
 * sent until "Save", then everything changed goes in one request.
 */
function AttendanceSheet({
  activityId,
  rows: unsorted,
  disabled,
}: {
  activityId: string
  rows: SignupRow[]
  disabled: boolean
}) {
  const { t } = useTranslation("admin-activities")
  const mark = useMarkAttendance(activityId)
  // Alphabetical and stable: rows must not jump around as people are ticked off.
  const rows = React.useMemo(
    () =>
      [...unsorted].sort((a, b) =>
        memberName(a.member).localeCompare(memberName(b.member))
      ),
    [unsorted]
  )
  const server = React.useMemo(() => {
    const map = new Map<string, boolean | undefined>()
    for (const row of rows)
      map.set(
        row.member.id,
        row.status === "ATTENDED"
          ? true
          : row.status === "NO_SHOW"
            ? false
            : undefined
      )
    return map
  }, [rows])
  const [local, setLocal] = React.useState<Map<string, boolean | undefined>>(
    new Map()
  )
  const [filter, setFilter] = React.useState("")

  const valueOf = (memberId: string) =>
    local.has(memberId) ? local.get(memberId) : server.get(memberId)
  const changes = rows
    .map((row) => ({ memberId: row.member.id, value: valueOf(row.member.id) }))
    .filter(
      (entry): entry is { memberId: string; value: boolean } =>
        entry.value !== undefined && entry.value !== server.get(entry.memberId)
    )

  const set = (memberId: string, value: boolean | undefined) =>
    setLocal((previous) => new Map(previous).set(memberId, value))

  const needle = filter.trim().toLowerCase()
  const visible = needle
    ? rows.filter((row) =>
        memberName(row.member).toLowerCase().includes(needle)
      )
    : rows
  const presentCount = rows.filter(
    (row) => valueOf(row.member.id) === true
  ).length

  if (rows.length === 0)
    return (
      <EmptyState
        icon={ClipboardCheck}
        title={t("run.noneTitle")}
        description={t("run.attendanceNone")}
      />
    )

  return (
    <div className="flex flex-col gap-3 print:hidden">
      <div className="flex flex-wrap items-center gap-2">
        {rows.length > 8 ? (
          <Input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("run.filterNames")}
            aria-label={t("run.filterNames")}
            className="h-11 max-w-xs flex-1"
          />
        ) : null}
        <Button
          variant="outline"
          className="min-h-11"
          disabled={disabled}
          onClick={() =>
            setLocal((previous) => {
              const next = new Map(previous)
              for (const row of rows)
                if (valueOf(row.member.id) === undefined)
                  next.set(row.member.id, true)
              return next
            })
          }
        >
          <Check data-icon="inline-start" />
          {t("run.markRestPresent")}
        </Button>
        <span className="ml-auto text-sm text-muted-foreground tabular-nums">
          {t("run.presentOf", { present: presentCount, total: rows.length })}
        </span>
      </div>

      <ul className="flex flex-col gap-2">
        {visible.map((row) => {
          const value = valueOf(row.member.id)
          return (
            <li
              key={row.id}
              className={cn(
                "flex items-center gap-3 rounded-xl border p-2 pl-4 transition-colors",
                value === true && "border-emerald-600/40 bg-emerald-500/10",
                value === false && "border-destructive/40 bg-destructive/5"
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-base font-medium">
                  {memberName(row.member)}
                </div>
                {row.guestCount > 0 ? (
                  <div className="text-xs text-muted-foreground">
                    {t("run.guests", { count: row.guestCount })}
                  </div>
                ) : null}
              </div>
              <Button
                variant={value === true ? "default" : "outline"}
                className="min-h-14 min-w-14 px-3"
                disabled={disabled}
                aria-pressed={value === true}
                aria-label={t("run.markPresent", {
                  name: memberName(row.member),
                })}
                onClick={() =>
                  set(row.member.id, value === true ? undefined : true)
                }
              >
                <Check data-icon="inline-start" />
                <span className="max-sm:sr-only">{t("run.presentShort")}</span>
              </Button>
              <Button
                variant={value === false ? "destructive" : "outline"}
                className="min-h-14 min-w-14 px-3"
                disabled={disabled}
                aria-pressed={value === false}
                aria-label={t("run.markAbsent", {
                  name: memberName(row.member),
                })}
                onClick={() =>
                  set(row.member.id, value === false ? undefined : false)
                }
              >
                <X data-icon="inline-start" />
                <span className="max-sm:sr-only">{t("run.absentShort")}</span>
              </Button>
            </li>
          )
        })}
      </ul>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 backdrop-blur md:static md:rounded-xl md:border">
        <Button
          size="lg"
          className="min-h-14 w-full text-base"
          disabled={changes.length === 0 || mark.isPending || disabled}
          onClick={() =>
            mark.mutate(
              changes.map((entry) => ({
                memberId: entry.memberId,
                attended: entry.value,
              })),
              {
                onSuccess: () => {
                  toast.success(t("run.saved", { count: changes.length }))
                  setLocal(new Map())
                },
              }
            )
          }
        >
          {mark.isPending ? <Spinner data-icon="inline-start" /> : null}
          {changes.length > 0
            ? t("run.saveChanges", { count: changes.length })
            : t("run.nothingToSave")}
        </Button>
      </div>
    </div>
  )
}

/** Only visible when printing: a plain list with a box to tick by hand. */
function PrintSheet({
  title,
  when,
  location,
  rows,
  waitlist,
}: {
  title: string
  when: string
  location: string | null
  rows: SignupRow[]
  waitlist: SignupRow[]
}) {
  const { t } = useTranslation("admin-activities")
  return (
    <section className="hidden print:block">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mb-4 text-sm">
        {when}
        {location ? ` · ${location}` : ""}
      </p>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-black text-left">
            <th className="w-8 py-1">#</th>
            <th className="py-1">{t("print.name")}</th>
            <th className="w-16 py-1">{t("print.guests")}</th>
            <th className="w-24 py-1">{t("print.present")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id} className="border-b border-gray-400">
              <td className="py-2">{index + 1}</td>
              <td className="py-2">{memberName(row.member)}</td>
              <td className="py-2">{row.guestCount || ""}</td>
              <td className="py-2">
                <span className="inline-flex size-5 items-center justify-center border border-black align-middle text-xs">
                  {row.status === "ATTENDED" ? "✓" : ""}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {waitlist.length > 0 ? (
        <>
          <h2 className="mt-6 mb-2 font-semibold">{t("print.waitlist")}</h2>
          <ol className="list-decimal pl-5 text-sm">
            {waitlist.map((row) => (
              <li key={row.id}>{memberName(row.member)}</li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  )
}
