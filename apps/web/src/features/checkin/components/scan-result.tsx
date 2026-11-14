import * as React from "react"
import {
  CircleAlert,
  CircleCheck,
  CircleX,
  CloudOff,
  Minus,
  Plus,
  Undo2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { formatMoney, formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  humanize,
  isAdjustable,
  personName,
  ticketKind,
  toneOf,
  type AnyCheckInResult,
} from "../lib/result"

export type ShownResult =
  | { kind: "result"; result: AnyCheckInResult }
  | { kind: "queued"; pending: number }
  | { kind: "failed"; message: string }

const TONE_CLASS = {
  success: "bg-emerald-600 text-white",
  warning: "bg-amber-400 text-amber-950",
  error: "bg-red-600 text-white",
} as const

const AUTO_CLOSE_MS = 2500

/**
 * The answer to a scan, filling the screen so it reads from arm's length in
 * a noisy hall: colour first (green in, amber look, red no), then the name and
 * the one fact that matters. The party size can be corrected right here, and
 * a mistaken check-in undone. A plain green for one person closes by itself.
 */
export function ScanResultOverlay({
  shown,
  timezone,
  busy,
  onAdjust,
  onUndo,
  onFindByName,
  onClose,
}: {
  shown: ShownResult
  timezone: string
  busy: boolean
  onAdjust: (arrivedCount: number) => void
  onUndo: () => void
  onFindByName: () => void
  onClose: () => void
}) {
  const { t } = useTranslation("checkin")
  const [touched, setTouched] = React.useState(false)
  const nextRef = React.useRef<HTMLButtonElement>(null)

  const result = shown.kind === "result" ? shown.result : null
  const tone =
    shown.kind === "result"
      ? toneOf(shown.result)
      : shown.kind === "queued"
        ? "warning"
        : "error"
  const autoClose =
    !touched &&
    !!result &&
    result.outcome === "CHECKED_IN" &&
    tone === "success" &&
    result.expectedCount <= 1

  React.useEffect(() => {
    nextRef.current?.focus()
  }, [shown])

  React.useEffect(() => {
    if (!autoClose) return
    const timer = window.setTimeout(onClose, AUTO_CLOSE_MS)
    return () => window.clearTimeout(timer)
  }, [autoClose, onClose, shown])

  const Icon =
    shown.kind === "queued"
      ? CloudOff
      : tone === "success"
        ? CircleCheck
        : tone === "warning"
          ? CircleAlert
          : CircleX

  const title =
    shown.kind === "queued"
      ? t("result.queued.title")
      : shown.kind === "failed"
        ? t("result.failed")
        : t(`outcome.${shown.result.outcome}.title`, {
            defaultValue: humanize(shown.result.outcome),
          })

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="scan-result-title"
      aria-describedby="scan-result-detail"
      data-testid="scan-result"
      data-outcome={result?.outcome ?? shown.kind}
      data-tone={tone}
      className={cn(
        "fixed inset-0 z-50 flex flex-col pt-[env(safe-area-inset-top)] pb-[max(1rem,env(safe-area-inset-bottom))]",
        TONE_CLASS[tone]
      )}
      onPointerDown={() => setTouched(true)}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 text-center">
        <Icon className="size-20 shrink-0" strokeWidth={2.25} aria-hidden />
        <h2
          id="scan-result-title"
          className="font-heading text-3xl leading-tight font-bold text-balance"
        >
          {title}
        </h2>
        <div
          id="scan-result-detail"
          className="flex flex-col items-center gap-3"
        >
          {result ? (
            <ResultDetail result={result} timezone={timezone} />
          ) : shown.kind === "queued" ? (
            <p className="text-lg text-pretty">
              {t("result.queued.body", { count: shown.pending })}
            </p>
          ) : (
            <p className="text-lg text-pretty">
              {shown.kind === "failed" ? shown.message : null}
            </p>
          )}
        </div>

        {result && isAdjustable(result) && result.expectedCount > 1 ? (
          <PartyStepper
            arrived={result.arrivedCount ?? result.expectedCount}
            expected={result.expectedCount}
            busy={busy}
            onChange={(value) => {
              setTouched(true)
              onAdjust(value)
            }}
          />
        ) : null}
      </div>

      <div className="flex flex-col gap-2 px-4">
        {result?.outcome === "NOT_REGISTERED" ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-14 border-current bg-transparent text-base text-inherit hover:bg-black/10"
            onClick={onFindByName}
          >
            {t("result.findByName")}
          </Button>
        ) : null}
        {result && isAdjustable(result) && result.outcome === "CHECKED_IN" ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            className="min-h-12 border-current bg-transparent text-base text-inherit hover:bg-black/10"
            onClick={() => {
              setTouched(true)
              onUndo()
            }}
          >
            {busy ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Undo2 data-icon="inline-start" />
            )}
            {t("result.undo")}
          </Button>
        ) : null}
        <Button
          ref={nextRef}
          type="button"
          className="min-h-16 bg-black/80 text-lg font-semibold text-white hover:bg-black"
          onClick={onClose}
        >
          {t("result.next")}
        </Button>
      </div>
    </div>
  )
}

function ResultDetail({
  result,
  timezone,
}: {
  result: AnyCheckInResult
  timezone: string
}) {
  const { t } = useTranslation("checkin")
  const name = personName(result)
  const kind = ticketKind(result)
  const payment = result.payment as AnyCheckInResult["payment"] | undefined
  const body =
    result.outcome === "CHECKED_IN" || result.outcome === "ALREADY_CHECKED_IN"
      ? ""
      : t(`outcome.${result.outcome}.body`, { defaultValue: "" })

  return (
    <>
      {name ? (
        <p
          className="text-2xl font-semibold text-balance"
          data-testid="scan-result-name"
        >
          {name}
        </p>
      ) : null}
      {kind ? (
        <p className="rounded-full border border-current px-3 py-0.5 text-sm font-medium">
          {kind}
        </p>
      ) : null}
      {result.outcome === "CHECKED_IN" && result.expectedCount > 0 ? (
        <p className="text-lg">
          {result.expectedCount > 1
            ? t("result.party", { count: result.expectedCount })
            : t("result.single")}
        </p>
      ) : null}
      {result.outcome === "ALREADY_CHECKED_IN" && result.checkedInAt ? (
        <p className="text-lg text-pretty">
          {result.checkedInByName
            ? t("result.alreadyBy", {
                time: formatTime(new Date(result.checkedInAt), timezone),
                name: result.checkedInByName,
              })
            : t("result.alreadyAt", {
                time: formatTime(new Date(result.checkedInAt), timezone),
              })}
        </p>
      ) : null}
      {result.outcome === "WRONG_ACTIVITY" && result.otherActivity ? (
        <p className="text-lg text-pretty">
          {t("result.otherActivity", { title: result.otherActivity.title })}
        </p>
      ) : body ? (
        <p className="text-lg text-pretty">{body}</p>
      ) : null}
      {payment?.status === "OPEN" && payment.openAmountCents > 0 ? (
        <p className="rounded-lg bg-black/15 px-3 py-1.5 text-base font-medium">
          {t("result.paymentOpen", {
            amount: formatMoney(payment.openAmountCents),
          })}
        </p>
      ) : payment?.status === "ON_TAB" ? (
        <p className="text-sm opacity-90">{t("result.onTab")}</p>
      ) : null}
    </>
  )
}

/** Fewer came than were booked: tap down, never above the booking. */
function PartyStepper({
  arrived,
  expected,
  busy,
  onChange,
}: {
  arrived: number
  expected: number
  busy: boolean
  onChange: (value: number) => void
}) {
  const { t } = useTranslation("checkin")
  return (
    <div className="flex flex-col items-center gap-2">
      <p className="text-sm font-medium opacity-90">{t("result.howMany")}</p>
      <div className="flex items-center gap-4">
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          className="size-14 rounded-full border-current bg-transparent text-inherit hover:bg-black/10"
          disabled={busy || arrived <= 1}
          onClick={() => onChange(arrived - 1)}
          aria-label={t("result.fewer")}
        >
          <Minus className="size-6" />
        </Button>
        <output
          aria-live="polite"
          className="min-w-24 font-heading text-4xl font-bold tabular-nums"
          data-testid="party-count"
        >
          {t("result.ofExpected", { arrived, expected })}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon-lg"
          className="size-14 rounded-full border-current bg-transparent text-inherit hover:bg-black/10"
          disabled={busy || arrived >= expected}
          onClick={() => onChange(arrived + 1)}
          aria-label={t("result.more")}
        >
          <Plus className="size-6" />
        </Button>
      </div>
    </div>
  )
}
