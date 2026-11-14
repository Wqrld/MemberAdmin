/**
 * Formatting helpers.
 *
 * Money is always minor units plus an ISO currency code, and activities carry
 * their own IANA timezone — never the browser's. Both rules come from the data
 * model, and both are easy to get wrong once and then everywhere.
 */

import { i18n, intlLocale } from "@/lib/i18n"

const t = (key: string) => i18n.t(key, { ns: "common" })

export function formatMoney(cents: number, currency = "EUR"): string {
  return new Intl.NumberFormat(intlLocale(), {
    style: "currency",
    currency,
  }).format(cents / 100)
}

export function formatTime(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  }).format(date)
}

export function formatDate(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  }).format(date)
}

const DAY = 24 * 60 * 60 * 1000

function startOfDay(date: Date): number {
  const copy = new Date(date)
  copy.setHours(0, 0, 0, 0)
  return copy.getTime()
}

/** "Today", "Tomorrow", "Thu 12 Feb" — the phrasing people actually use. */
export function formatDayLabel(date: Date, timezone: string): string {
  const days = Math.round((startOfDay(date) - startOfDay(new Date())) / DAY)
  if (days === 0) return t("time.today")
  if (days === 1) return t("time.tomorrow")
  if (days === -1) return t("time.yesterday")
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat(intlLocale(), {
      weekday: "long",
      timeZone: timezone,
    }).format(date)
  }
  return formatDate(date, timezone)
}

export function formatWhen(start: Date, end: Date, timezone: string): string {
  return `${formatDayLabel(start, timezone)}, ${formatTime(start, timezone)}–${formatTime(end, timezone)}`
}

/** "in 3 days" / "4 days ago", for due dates. */
export function formatRelativeDays(date: Date): string {
  const days = Math.round((startOfDay(date) - startOfDay(new Date())) / DAY)
  if (days === 0) return t("time.todayLower")
  const formatter = new Intl.RelativeTimeFormat(intlLocale(), {
    numeric: "auto",
  })
  return formatter.format(days, "day")
}

/** Key into the `dashboard` namespace for the time-of-day greeting. */
export function greetingKey(now = new Date()): string {
  const hour = now.getHours()
  if (hour < 6) return "greeting.night"
  if (hour < 12) return "greeting.morning"
  if (hour < 18) return "greeting.afternoon"
  return "greeting.evening"
}

export function initials(firstName: string, lastName: string): string {
  return `${firstName.at(0) ?? ""}${lastName.at(0) ?? ""}`.toUpperCase()
}
