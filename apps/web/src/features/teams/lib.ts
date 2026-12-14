import { Check, CircleHelp, Minus, X, type LucideIcon } from "lucide-react"
import type {
  TeamAttendanceStatus,
  TeamMyRole,
  TeamTrainingView,
} from "@memberadmin/contracts"
import { formatDayLabel, formatTime } from "@/lib/format"
import type { Availability } from "./api"

/** Answers share their colours everywhere (cards, rows, the attendance sheet). */
export const ANSWERS: Array<{
  value: Availability
  icon: LucideIcon
  key: "yes" | "maybe" | "no"
  active: string
  dot: string
}> = [
  {
    value: "YES",
    icon: Check,
    key: "yes",
    active:
      "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-600/90 dark:border-emerald-500 dark:bg-emerald-500 dark:text-emerald-950",
    dot: "bg-emerald-600 dark:bg-emerald-500",
  },
  {
    value: "MAYBE",
    icon: CircleHelp,
    key: "maybe",
    active:
      "border-amber-500 bg-amber-500 text-amber-950 hover:bg-amber-500/90",
    dot: "bg-amber-500",
  },
  {
    value: "NO",
    icon: X,
    key: "no",
    active:
      "border-red-600 bg-red-600 text-white hover:bg-red-600/90 dark:border-red-500 dark:bg-red-500 dark:text-red-950",
    dot: "bg-red-600 dark:bg-red-500",
  },
]

export const ATTENDANCE: Array<{
  value: TeamAttendanceStatus
  icon: LucideIcon
  key: "present" | "absent" | "excused"
  active: string
}> = [
  {
    value: "PRESENT",
    icon: Check,
    key: "present",
    active:
      "border-emerald-600 bg-emerald-600 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-emerald-950",
  },
  {
    value: "ABSENT",
    icon: X,
    key: "absent",
    active:
      "border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-500 dark:text-red-950",
  },
  {
    value: "EXCUSED",
    icon: Minus,
    key: "excused",
    active:
      "border-foreground/70 bg-foreground/80 text-background dark:border-foreground/60",
  },
]

export const ROLE_ORDER: Record<TeamMyRole, number> = {
  TRAINER: 0,
  CAPTAIN: 1,
  PLAYER: 2,
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/)
  const first = parts[0]?.[0] ?? ""
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : ""
  return (first + last).toUpperCase()
}

/** Attendance opens two hours before the whistle, so the trainer is never locked out at the door. */
export function attendanceOpen(
  training: Pick<TeamTrainingView, "startsAt" | "status">,
  now = Date.now()
): boolean {
  return (
    training.status !== "CANCELLED" &&
    now >= new Date(training.startsAt).getTime() - 2 * 3_600_000
  )
}

export const trainingDate = (training: Pick<TeamTrainingView, "startsAt">) =>
  new Date(training.startsAt)
export const trainingEnd = (training: Pick<TeamTrainingView, "endsAt">) =>
  new Date(training.endsAt)

/** `YYYY-MM-DD` in the viewer's calendar, for date inputs. */
export function dateInput(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The academic year a date falls in: Sep–Aug, "2026-27". */
export function academicYear(date = new Date()): {
  name: string
  startsOn: string
  endsOn: string
} {
  const start =
    date.getMonth() >= 8 ? date.getFullYear() : date.getFullYear() - 1
  return {
    name: `${start}-${String(start + 1).slice(2)}`,
    startsOn: `${start}-09-01`,
    endsOn: `${start + 1}-08-31`,
  }
}

/** "Today, 20:00–21:30" in the training's own time zone. */
export function whenText(
  training: Pick<TeamTrainingView, "startsAt" | "endsAt" | "timezone">
): string {
  const start = trainingDate(training)
  return `${formatDayLabel(start, training.timezone)}, ${formatTime(start, training.timezone)}–${formatTime(trainingEnd(training), training.timezone)}`
}
