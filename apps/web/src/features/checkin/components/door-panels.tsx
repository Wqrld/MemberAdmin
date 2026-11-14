import * as React from "react"
import { Minus, Plus, Undo2, UserRoundPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { CheckInEntry, CheckInTotals } from "@memberadmin/contracts"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"

/**
 * The number the door is about: who is inside. Members checked in plus the
 * nameless guests counted at the door, against what was booked.
 */
export function CounterBar({
  totals,
  pendingGuests = 0,
  className,
}: {
  totals: CheckInTotals
  pendingGuests?: number
  className?: string
}) {
  const { t } = useTranslation("checkin")
  const guests = Math.max(0, totals.walkInGuests + pendingGuests)
  const inside = totals.arrivedPeople + guests
  return (
    <section
      aria-label={t("counter.label")}
      className={cn("flex items-end justify-between gap-3", className)}
    >
      <div className="flex flex-col">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t("counter.inside")}
        </span>
        <span className="flex items-baseline gap-1.5">
          <output
            aria-live="polite"
            data-testid="inside-count"
            className="font-heading text-5xl leading-none font-bold tabular-nums"
          >
            {inside}
          </output>
          <span className="text-lg text-muted-foreground tabular-nums">
            {t("counter.ofExpected", { count: totals.expectedPeople })}
          </span>
        </span>
      </div>
      <dl className="flex flex-col items-end gap-0.5 text-right text-sm text-muted-foreground">
        <div className="flex gap-1">
          <dt className="sr-only">{t("counter.signups")}</dt>
          <dd className="tabular-nums">
            {t("counter.signupsValue", {
              done: totals.checkedInSignups,
              total: totals.totalSignups,
            })}
          </dd>
        </div>
        {guests > 0 ? (
          <div className="flex gap-1">
            <dt className="sr-only">{t("counter.guests")}</dt>
            <dd className="tabular-nums">
              {t("counter.guestsValue", { count: guests })}
            </dd>
          </div>
        ) : null}
      </dl>
    </section>
  )
}

/** People without a name or a ticket (a friend at the door): a tally, nothing more. */
export function WalkInGuests({
  value,
  busy,
  onChange,
}: {
  value: number
  busy: boolean
  onChange: (delta: number) => void
}) {
  const { t } = useTranslation("checkin")
  return (
    <section
      aria-labelledby="walk-in-guests"
      className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3"
    >
      <div className="flex min-w-0 items-center gap-3">
        <UserRoundPlus
          className="size-5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <div className="min-w-0">
          <h2 id="walk-in-guests" className="text-sm font-medium">
            {t("guests.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("guests.hint")}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="outline"
          size="icon-lg"
          className="size-12 rounded-full"
          disabled={busy || value <= 0}
          onClick={() => onChange(-1)}
          aria-label={t("guests.remove")}
        >
          <Minus />
        </Button>
        <output
          aria-live="polite"
          data-testid="walk-in-guests"
          className="min-w-8 text-center font-heading text-2xl font-semibold tabular-nums"
        >
          {value}
        </output>
        <Button
          size="icon-lg"
          className="size-12 rounded-full"
          disabled={busy}
          onClick={() => onChange(1)}
          aria-label={t("guests.add")}
        >
          <Plus />
        </Button>
      </div>
    </section>
  )
}

/** The latest check-ins at this activity (any door), each one correctable. */
export function RecentCheckIns({
  entries,
  timezone,
  onSelect,
}: {
  entries: CheckInEntry[]
  timezone: string
  onSelect: (entry: CheckInEntry) => void
}) {
  const { t } = useTranslation("checkin")
  return (
    <section aria-labelledby="recent-checkins" className="flex flex-col gap-2">
      <h2
        id="recent-checkins"
        className="text-sm font-medium text-muted-foreground"
      >
        {t("recent.title")}
      </h2>
      {entries.length === 0 ? (
        <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
          {t("recent.empty")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border bg-card">
          {entries.map((entry) => (
            <li key={entry.signupId}>
              <button
                type="button"
                className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none"
                onClick={() => onSelect(entry)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {entry.member.displayName}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {formatTime(new Date(entry.checkedInAt), timezone)}
                    {" · "}
                    {t(`method.${entry.method}`)}
                    {entry.checkedInByName ? ` · ${entry.checkedInByName}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                  {entry.expectedCount > 1
                    ? t("result.ofExpected", {
                        arrived: entry.arrivedCount,
                        expected: entry.expectedCount,
                      })
                    : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Correct the party size of an earlier check-in, or take it back. */
export function EntryDialog({
  entry,
  busy,
  onOpenChange,
  onAdjust,
  onUndo,
}: {
  entry: CheckInEntry | null
  busy: boolean
  onOpenChange: (open: boolean) => void
  onAdjust: (entry: CheckInEntry, arrivedCount: number) => void
  onUndo: (entry: CheckInEntry) => void
}) {
  const { t } = useTranslation("checkin")
  return (
    <Dialog open={!!entry} onOpenChange={onOpenChange}>
      <DialogContent>
        {entry ? (
          <>
            <DialogHeader>
              <DialogTitle>{entry.member.displayName}</DialogTitle>
              <DialogDescription>
                {entry.method === "WALKIN"
                  ? t("entry.walkInUndo")
                  : t("entry.undoHint")}
              </DialogDescription>
            </DialogHeader>
            {entry.expectedCount > 1 ? (
              <div className="flex items-center justify-center gap-4">
                <Button
                  variant="outline"
                  size="icon-lg"
                  className="size-12 rounded-full"
                  disabled={busy || entry.arrivedCount <= 1}
                  onClick={() => onAdjust(entry, entry.arrivedCount - 1)}
                  aria-label={t("result.fewer")}
                >
                  <Minus />
                </Button>
                <output
                  className="font-heading text-3xl font-semibold tabular-nums"
                  aria-live="polite"
                >
                  {t("result.ofExpected", {
                    arrived: entry.arrivedCount,
                    expected: entry.expectedCount,
                  })}
                </output>
                <Button
                  variant="outline"
                  size="icon-lg"
                  className="size-12 rounded-full"
                  disabled={busy || entry.arrivedCount >= entry.expectedCount}
                  onClick={() => onAdjust(entry, entry.arrivedCount + 1)}
                  aria-label={t("result.more")}
                >
                  <Plus />
                </Button>
              </div>
            ) : null}
            <DialogFooter>
              <Button
                variant="destructive"
                className="min-h-11"
                disabled={busy}
                onClick={() => onUndo(entry)}
              >
                {busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Undo2 data-icon="inline-start" />
                )}
                {t("result.undo")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** The code printed under a QR, or a pasted ticket link, typed in by hand. */
export function TypeCodeDialog({
  open,
  busy,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  busy: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (code: string) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Mounted only while open, so the field starts empty every time. */}
        <TypeCodeForm busy={busy} onSubmit={onSubmit} />
      </DialogContent>
    </Dialog>
  )
}

function TypeCodeForm({
  busy,
  onSubmit,
}: {
  busy: boolean
  onSubmit: (code: string) => void
}) {
  const { t } = useTranslation("checkin")
  const [code, setCode] = React.useState("")
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (code.trim()) onSubmit(code.trim())
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("typeCode.title")}</DialogTitle>
        <DialogDescription>{t("typeCode.description")}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="checkin-code">{t("typeCode.label")}</Label>
        <Input
          id="checkin-code"
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="h-12 text-base"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button
          type="submit"
          className="min-h-11"
          disabled={busy || code.trim().length === 0}
        >
          {busy ? <Spinner data-icon="inline-start" /> : null}
          {t("typeCode.submit")}
        </Button>
      </DialogFooter>
    </form>
  )
}
