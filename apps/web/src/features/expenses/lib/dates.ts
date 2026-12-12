import { intlLocale } from "@/lib/i18n"

const pad = (n: number) => String(n).padStart(2, "0")

/** The member's own calendar day as YYYY-MM-DD: the `max` of a purchase date. */
export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/**
 * A calendar day ("2026-12-03", or a timestamp stored at midnight UTC such as
 * a manual `paidAt`): formatted in UTC so no time zone can shift it a day.
 */
export function formatDay(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value.length === 10 ? `${value}T00:00:00Z` : value))
}

/** A moment (submitted, decided) in the viewer's own zone. */
export function formatMoment(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value))
}

/** A moment as a day only, in the viewer's zone. */
export function formatMomentDay(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value))
}
