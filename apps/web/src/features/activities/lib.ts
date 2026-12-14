import type { Activity } from "./api"
import { intlLocale } from "@/lib/i18n"

export type SignupAvailability =
  | { kind: "open"; spotsLeft: number | null }
  | { kind: "waitlist" }
  | { kind: "full" }
  | { kind: "notOpen"; opensAt: Date }
  | { kind: "closed" }
  | { kind: "past" }
  | { kind: "cancelled" }
  | { kind: "unavailable" }

/** Whether a member could sign up right now, and if not, why. */
export function signupAvailability(
  activity: Activity,
  now = new Date()
): SignupAvailability {
  if (activity.status === "CANCELLED") return { kind: "cancelled" }
  if (activity.status !== "PUBLISHED") return { kind: "unavailable" }
  if (activity.endsAt < now) return { kind: "past" }
  if (activity.signupOpensAt && activity.signupOpensAt > now)
    return { kind: "notOpen", opensAt: activity.signupOpensAt }
  if (activity.signupClosesAt && activity.signupClosesAt < now)
    return { kind: "closed" }
  if (
    activity.capacity !== null &&
    activity.registeredCount >= activity.capacity
  )
    return activity.waitlistEnabled ? { kind: "waitlist" } : { kind: "full" }
  return {
    kind: "open",
    spotsLeft:
      activity.capacity === null
        ? null
        : activity.capacity - activity.registeredCount,
  }
}

export function canCancelSignup(activity: Activity, now = new Date()): boolean {
  if (activity.endsAt < now) return false
  return !activity.cancellationDeadline || activity.cancellationDeadline > now
}

/** `YYYY-MM-DD` of the instant in a timezone: the key activities are grouped by. */
export function dayKey(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}

export function formatDayHeading(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: timezone,
  }).format(date)
}

export function formatFullWhen(activity: Activity): string {
  const { startsAt, endsAt, timezone, allDay } = activity
  const day = new Intl.DateTimeFormat(intlLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: timezone,
  })
  const time = new Intl.DateTimeFormat(intlLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  })
  if (allDay) return day.format(startsAt)
  if (dayKey(startsAt, timezone) === dayKey(endsAt, timezone))
    return `${day.format(startsAt)}, ${time.format(startsAt)}–${time.format(endsAt)}`
  return `${day.format(startsAt)} ${time.format(startsAt)} – ${day.format(endsAt)} ${time.format(endsAt)}`
}

export function formatDateTime(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  }).format(date)
}

/** "YYYY-MM" for a month cursor in the browser's calendar. */
export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
}

export function parseMonthKey(key: string | undefined): Date {
  const match = key ? /^(\d{4})-(\d{2})$/.exec(key) : null
  if (!match) {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  }
  return new Date(Number(match[1]), Number(match[2]) - 1, 1)
}

export function shiftMonth(key: string, delta: number): string {
  const date = parseMonthKey(key)
  return monthKey(new Date(date.getFullYear(), date.getMonth() + delta, 1))
}

/** Group by local day in each activity's own timezone, keeping order. */
export function groupByDay(
  activities: Activity[]
): { key: string; date: Date; timezone: string; items: Activity[] }[] {
  const groups = new Map<
    string,
    { key: string; date: Date; timezone: string; items: Activity[] }
  >()
  for (const activity of activities) {
    const key = dayKey(activity.startsAt, activity.timezone)
    const group = groups.get(key)
    if (group) group.items.push(activity)
    else
      groups.set(key, {
        key,
        date: activity.startsAt,
        timezone: activity.timezone,
        items: [activity],
      })
  }
  return [...groups.values()]
}
