import { Check, Circle, Clock, Undo2, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import type {
  ExpenseClaimDetail,
  ExpenseClaimHistoryEntry,
} from "@memberadmin/contracts"
import { cn } from "@/lib/utils"
import { formatDay, formatMoment } from "../lib/dates"

type StepState = "done" | "current" | "attention" | "stopped" | "todo"

interface Step {
  key: string
  label: string
  when?: string
  note?: string | null
  state: StepState
}

const EVENT_STATE: Record<ExpenseClaimHistoryEntry["event"], StepState> = {
  submitted: "done",
  updated: "done",
  returned: "attention",
  resubmitted: "done",
  approved: "done",
  rejected: "stopped",
  withdrawn: "stopped",
  payout_started: "done",
  paid: "done",
  payout_returned: "attention",
  payout_cancelled: "attention",
}

/** One finished step per history entry. Others' names stay out: "the treasurer" did it. */
function pastStep(
  entry: ExpenseClaimHistoryEntry,
  t: (key: string) => string
): Step {
  const step: Step = {
    key: entry.id,
    label: t(`timeline.${entry.event}`),
    when: formatMoment(entry.at),
    state: EVENT_STATE[entry.event],
  }
  switch (entry.event) {
    case "returned":
    case "rejected":
      return { ...step, note: entry.reason }
    case "paid":
      return {
        ...step,
        // A manual payment is a day, not a moment.
        when:
          entry.paidVia === "MANUAL" && entry.paidOn
            ? formatDay(entry.paidOn)
            : step.when,
        note:
          entry.paidVia === "MANUAL"
            ? t("timeline.paidManual")
            : entry.paidVia === "BATCH"
              ? t("timeline.paidBatch")
              : null,
      }
    case "payout_returned":
    case "payout_cancelled":
      return { ...step, note: t(`timeline.${entry.event}Note`) }
    default:
      return step
  }
}

/** What has happened (from the claim's history), then what comes next. */
function steps(claim: ExpenseClaimDetail, t: (key: string) => string): Step[] {
  const past = claim.history.map((entry) => pastStep(entry, t))
  const review: Step = {
    key: "review",
    label: t("timeline.review"),
    state: "todo",
  }
  const payout: Step = {
    key: "payout",
    label: t("timeline.payout"),
    state: "todo",
  }
  switch (claim.status) {
    case "SUBMITTED":
      return [...past, { ...review, state: "current" }, payout]
    case "RETURNED":
      return [...past, review, payout]
    case "APPROVED":
      return [...past, { ...payout, state: "current" }]
    case "PAYING":
      return [
        ...past,
        { key: "paying", label: t("timeline.paying"), state: "current" },
      ]
    default:
      return past
  }
}

const ICON: Record<StepState, React.ComponentType<{ className?: string }>> = {
  done: Check,
  current: Clock,
  attention: Undo2,
  stopped: X,
  todo: Circle,
}

export function StatusTimeline({ claim }: { claim: ExpenseClaimDetail }) {
  const { t } = useTranslation("expenses")
  const list = steps(claim, t)
  return (
    <ol className="flex flex-col" data-testid="claim-timeline">
      {list.map((step, index) => {
        const Icon = ICON[step.state]
        const last = index === list.length - 1
        return (
          <li
            key={step.key}
            className="relative flex gap-3 pb-5 last:pb-0"
            data-state={step.state}
          >
            {!last ? (
              <span
                aria-hidden
                className="absolute top-7 bottom-1 left-3.5 w-px -translate-x-1/2 bg-border"
              />
            ) : null}
            <span
              aria-hidden
              className={cn(
                "relative flex size-7 shrink-0 items-center justify-center rounded-full border",
                step.state === "done" &&
                  "border-transparent bg-primary text-primary-foreground",
                step.state === "current" &&
                  "border-primary bg-background text-foreground",
                step.state === "attention" &&
                  "border-transparent bg-foreground text-background",
                step.state === "stopped" &&
                  "border-transparent bg-destructive/10 text-destructive",
                step.state === "todo" &&
                  "border-dashed bg-background text-muted-foreground"
              )}
            >
              <Icon className="size-3.5" />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5 pt-1">
              <span
                className={cn(
                  "text-sm font-medium",
                  step.state === "todo" && "font-normal text-muted-foreground"
                )}
              >
                {step.label}
              </span>
              {step.when ? (
                <span className="text-sm text-muted-foreground tabular-nums">
                  {step.when}
                </span>
              ) : null}
              {step.note ? (
                <span className="text-sm whitespace-pre-line">{step.note}</span>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
