import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import {
  CloudOff,
  CloudUpload,
  Keyboard,
  MapPin,
  Search,
  ShieldX,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { CheckInEntry } from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { isApiError } from "@/lib/api-client"
import { errorMessage, toastError } from "@/lib/errors"
import { formatWhen } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  applyTotals,
  useCheckInSummary,
  useManualCheckIn,
  useScan,
  useUndoCheckIn,
  useUpdateCheckIn,
  useWalkInGuests,
} from "../api"
import { CameraScanner } from "../components/camera-scanner"
import {
  CounterBar,
  EntryDialog,
  RecentCheckIns,
  TypeCodeDialog,
  WalkInGuests,
} from "../components/door-panels"
import { ManualCheckInSheet } from "../components/manual-checkin-sheet"
import { ScanResultOverlay, type ShownResult } from "../components/scan-result"
import {
  humanize,
  personName,
  toneOf,
  type AnyCheckInResult,
} from "../lib/result"
import { shouldQueue, type ReplayEvent } from "../lib/scan-queue"
import { useDoorQueue } from "../lib/use-door-queue"
import { useWakeLock } from "../lib/use-wake-lock"

/** The same code read again within this window is the same person still in frame. */
const SAME_CODE_MS = 4000
const MIN_CODE_LENGTH = 10

function buzz(tone: "success" | "warning" | "error") {
  try {
    navigator.vibrate?.(
      tone === "success"
        ? 60
        : tone === "warning"
          ? [80, 60, 80]
          : [200, 80, 200]
    )
  } catch {
    // Not supported: the colour carries the answer.
  }
}

/**
 * `/scan/:id`: the door. Full screen, built for one hand in a sports hall:
 * the camera reads, a full-screen colour answers, and the two fallbacks
 * (find by name, type the code) sit in a bar at thumb height. Works through
 * a dropped connection: scans are saved on the phone and sent when it is back.
 */
export function ScannerPage() {
  const { t } = useTranslation("checkin")
  const { id = "" } = useParams({ strict: false }) as { id?: string }
  const { user } = useSession()
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const online = useOnlineStatus()
  const summary = useCheckInSummary(id)
  const scan = useScan(id)
  const manual = useManualCheckIn(id)
  const update = useUpdateCheckIn(id)
  const undo = useUndoCheckIn(id)
  const guests = useWalkInGuests(id)

  const [shown, setShown] = React.useState<ShownResult | null>(null)
  const [manualOpen, setManualOpen] = React.useState(false)
  const [typeOpen, setTypeOpen] = React.useState(false)
  const [entry, setEntry] = React.useState<CheckInEntry | null>(null)
  const lastCode = React.useRef<{ code: string; at: number } | null>(null)
  useWakeLock()

  const onReplay = React.useCallback(
    (event: ReplayEvent) => {
      if (event.action.activityId !== id) return
      if (event.ok) {
        applyTotals(queryClient, tenantId, id, event.totals)
        void summary.refetch()
        if (event.result) {
          const result = event.result as AnyCheckInResult
          const label = t(`outcome.${result.outcome}.title`, {
            defaultValue: humanize(result.outcome),
          })
          const name = personName(result)
          const text = t("queue.replayed", {
            name: name ?? t("queue.someone"),
            outcome: label,
          })
          const tone = toneOf(result)
          if (tone === "success") toast.success(text)
          else if (tone === "warning") toast.warning(text)
          else toast.error(text)
        }
      } else {
        toast.error(t("queue.dropped", { message: errorMessage(event.error) }))
      }
    },
    [id, queryClient, tenantId, summary, t]
  )
  const queue = useDoorQueue(user.memberId, onReplay)
  const pendingHere = queue.actions.filter((action) => action.activityId === id)
  const pendingGuests = pendingHere.reduce(
    (sum, action) => sum + (action.kind === "guests" ? action.delta : 0),
    0
  )

  const show = React.useCallback((next: ShownResult) => {
    setShown(next)
    buzz(
      next.kind === "result"
        ? toneOf(next.result)
        : next.kind === "queued"
          ? "warning"
          : "error"
    )
  }, [])

  const queueScan = async (code: string) => {
    const saved = await queue.enqueue({ kind: "scan", activityId: id, code })
    if (!saved) {
      show({ kind: "failed", message: t("queue.unavailable") })
      return
    }
    show({ kind: "queued", pending: pendingHere.length + 1 })
  }

  const submitCode = async (raw: string) => {
    const code = raw.trim()
    const now = Date.now()
    if (
      lastCode.current?.code === code &&
      now - lastCode.current.at < SAME_CODE_MS
    )
      return
    lastCode.current = { code, at: now }
    setTypeOpen(false)
    if (code.length < MIN_CODE_LENGTH) {
      show({ kind: "failed", message: t("outcome.INVALID_CODE.body") })
      return
    }
    if (!navigator.onLine) {
      await queueScan(code)
      return
    }
    try {
      const result = await scan.mutateAsync({ code })
      show({ kind: "result", result: result as AnyCheckInResult })
    } catch (error) {
      if (shouldQueue(error)) await queueScan(code)
      else show({ kind: "failed", message: errorMessage(error) })
    }
  }

  const changeGuests = (delta: number) => {
    const enqueue = () =>
      void queue.enqueue({ kind: "guests", activityId: id, delta })
    if (!navigator.onLine) {
      enqueue()
      return
    }
    guests.mutate(delta, {
      onError: (error) => (shouldQueue(error) ? enqueue() : toastError(error)),
    })
  }

  const adjustShown = (arrivedCount: number) => {
    if (shown?.kind !== "result" || !shown.result.signupId) return
    const outcome = shown.result.outcome
    update.mutate(
      { signupId: shown.result.signupId, arrivedCount },
      {
        onSuccess: (result) =>
          setShown({
            kind: "result",
            result: { ...(result as AnyCheckInResult), outcome },
          }),
        onError: toastError,
      }
    )
  }

  const undoShown = () => {
    if (shown?.kind !== "result" || !shown.result.signupId) return
    const name = personName(shown.result)
    undo.mutate(shown.result.signupId, {
      onSuccess: () => {
        setShown(null)
        lastCode.current = null
        toast.success(t("result.undone", { name: name ?? "" }))
      },
      onError: toastError,
    })
  }

  const closeResult = React.useCallback(() => setShown(null), [])

  // --- states -----------------------------------------------------------------

  if (summary.isPending) {
    return (
      <Frame>
        <div className="flex flex-col gap-4 p-4" aria-busy>
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="aspect-square w-full rounded-2xl" />
        </div>
      </Frame>
    )
  }
  if (summary.isError) {
    const status = isApiError(summary.error) ? summary.error.status : 0
    return (
      <Frame>
        <TopBar title={t("scan.title")} />
        <div className="mx-auto w-full max-w-md p-6">
          {status === 404 || status === 409 ? (
            <EmptyState
              icon={ShieldX}
              title={t(
                status === 404
                  ? "scan.notAllowed.title"
                  : "scan.teamEvent.title"
              )}
              description={t(
                status === 404 ? "scan.notAllowed.body" : "scan.teamEvent.body"
              )}
              action={
                <Link to="/scan" className={buttonVariants()}>
                  {t("scan.pick")}
                </Link>
              }
            />
          ) : (
            <ErrorState
              error={summary.error}
              onRetry={() => void summary.refetch()}
            />
          )}
        </div>
      </Frame>
    )
  }

  const { activity, totals, recent } = summary.data
  const cancelled = activity.status === "CANCELLED"
  const busy = scan.isPending || manual.isPending
  const paused = !!shown || manualOpen || typeOpen || !!entry || busy

  return (
    <Frame>
      <TopBar
        title={activity.title}
        subtitle={
          <>
            <span className="capitalize">
              {formatWhen(
                new Date(activity.startsAt),
                new Date(activity.endsAt),
                activity.timezone
              )}
            </span>
            {activity.locationName ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" aria-hidden />
                {activity.locationName}
              </span>
            ) : null}
          </>
        }
        status={
          <QueueStatus
            online={online}
            pending={pendingHere.length}
            onFlush={queue.flush}
          />
        }
      />

      <div className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-4 pt-3 pb-32">
        {cancelled ? (
          <p
            role="status"
            className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-medium text-destructive"
          >
            {t("scan.cancelled")}
          </p>
        ) : null}
        <CounterBar totals={totals} pendingGuests={pendingGuests} />
        <CameraScanner
          paused={paused}
          onCode={(code) => void submitCode(code)}
        />
        <WalkInGuests
          value={Math.max(0, totals.walkInGuests + pendingGuests)}
          busy={guests.isPending}
          onChange={changeGuests}
        />
        <RecentCheckIns
          entries={recent}
          timezone={activity.timezone}
          onSelect={setEntry}
        />
      </div>

      {/* Thumb zone: the two fallbacks, always in reach. */}
      <nav
        aria-label={t("scan.fallbacks")}
        className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm"
      >
        <div className="mx-auto grid max-w-md grid-cols-2 gap-3">
          <Button
            size="lg"
            className="min-h-14 text-base"
            onClick={() => setManualOpen(true)}
          >
            <Search data-icon="inline-start" />
            {t("scan.byName")}
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="min-h-14 text-base"
            onClick={() => setTypeOpen(true)}
          >
            <Keyboard data-icon="inline-start" />
            {t("scan.typeCode")}
          </Button>
        </div>
      </nav>

      <ManualCheckInSheet
        activityId={id}
        open={manualOpen}
        onOpenChange={setManualOpen}
        busy={manual.isPending}
        onCheckIn={(input) =>
          manual.mutate(input, {
            onSuccess: (result) => {
              setManualOpen(false)
              show({ kind: "result", result: result as AnyCheckInResult })
            },
            onError: toastError,
          })
        }
      />
      <TypeCodeDialog
        open={typeOpen}
        busy={scan.isPending}
        onOpenChange={setTypeOpen}
        onSubmit={(code) => {
          lastCode.current = null
          void submitCode(code)
        }}
      />
      <EntryDialog
        entry={entry}
        busy={update.isPending || undo.isPending}
        onOpenChange={(open) => {
          if (!open) setEntry(null)
        }}
        onAdjust={(current, arrivedCount) =>
          update.mutate(
            { signupId: current.signupId, arrivedCount },
            {
              onSuccess: (result) =>
                setEntry({
                  ...current,
                  arrivedCount: result.arrivedCount ?? arrivedCount,
                }),
              onError: toastError,
            }
          )
        }
        onUndo={(current) =>
          undo.mutate(current.signupId, {
            onSuccess: () => {
              setEntry(null)
              toast.success(
                t("result.undone", { name: current.member.displayName })
              )
            },
            onError: toastError,
          })
        }
      />
      {shown ? (
        <ScanResultOverlay
          shown={shown}
          timezone={activity.timezone}
          busy={update.isPending || undo.isPending}
          onAdjust={adjustShown}
          onUndo={undoShown}
          onFindByName={() => {
            setShown(null)
            setManualOpen(true)
          }}
          onClose={closeResult}
        />
      ) : null}
    </Frame>
  )
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-svh flex-col bg-background">{children}</div>
}

function TopBar({
  title,
  subtitle,
  status,
}: {
  title: string
  subtitle?: React.ReactNode
  status?: React.ReactNode
}) {
  const { t } = useTranslation("checkin")
  return (
    <header className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background/95 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <Link
        to="/scan"
        className={buttonVariants({
          variant: "ghost",
          size: "icon-lg",
          className: "size-11 shrink-0",
        })}
        aria-label={t("scan.close")}
      >
        <X className="size-5" />
      </Link>
      <div className="min-w-0 flex-1 py-2">
        <h1 className="truncate font-heading text-base leading-tight font-semibold">
          {title}
        </h1>
        {subtitle ? (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {subtitle}
          </p>
        ) : null}
      </div>
      {status}
    </header>
  )
}

function QueueStatus({
  online,
  pending,
  onFlush,
}: {
  online: boolean
  pending: number
  onFlush: () => void
}) {
  const { t } = useTranslation("checkin")
  if (online && pending === 0) return null
  return (
    <button
      type="button"
      onClick={onFlush}
      disabled={!online}
      data-testid="queue-status"
      className={cn(
        "mr-1 inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium",
        online
          ? "bg-amber-100 text-amber-950 dark:bg-amber-900 dark:text-amber-50"
          : "bg-muted text-foreground"
      )}
      aria-label={
        online
          ? t("queue.sendNow", { count: pending })
          : t("queue.offlineLabel", { count: pending })
      }
    >
      {online ? (
        <CloudUpload className="size-4" aria-hidden />
      ) : (
        <CloudOff className="size-4" aria-hidden />
      )}
      {online
        ? t("queue.pending", { count: pending })
        : pending > 0
          ? t("queue.offlinePending", { count: pending })
          : t("queue.offline")}
    </button>
  )
}
