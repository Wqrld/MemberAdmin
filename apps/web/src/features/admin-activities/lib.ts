/**
 * Wall-clock <-> instant conversion in an explicit IANA timezone. Activities
 * carry their own timezone, so `<input type="datetime-local">` values must not
 * be read in the browser's zone: a trainer abroad planning a Tuesday 20:00
 * session in Amsterdam still means 20:00 in Amsterdam.
 */

function wallClock(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date)
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0)
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  }
}

/** Milliseconds the timezone is ahead of UTC at that instant. */
function offsetMs(date: Date, timezone: string): number {
  const w = wallClock(date, timezone)
  return (
    Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) -
    Math.floor(date.getTime() / 1000) * 1000
  )
}

/** `2026-11-05T19:30` as wall-clock time in `timezone` -> the instant it names. */
export function zonedToDate(local: string, timezone: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local)
  if (!match) return undefined
  const [, y, mo, d, h, mi] = match.map(Number) as number[]
  const asUtc = Date.UTC(y!, mo! - 1, d!, h!, mi!)
  // Two passes settle the offset across a DST boundary.
  let guess = new Date(asUtc - offsetMs(new Date(asUtc), timezone))
  guess = new Date(asUtc - offsetMs(guess, timezone))
  return guess
}

/** An instant as `YYYY-MM-DDTHH:mm` wall-clock time in `timezone`. */
export function dateToZoned(
  date: Date | null | undefined,
  timezone: string
): string {
  if (!date) return ""
  const w = wallClock(date, timezone)
  const p = (value: number) => String(value).padStart(2, "0")
  return `${w.year}-${p(w.month)}-${p(w.day)}T${p(w.hour)}:${p(w.minute)}`
}

export function centsToInput(cents: number | null | undefined): string {
  return cents ? (cents / 100).toFixed(2) : ""
}

export function inputToCents(value: string): number | null {
  const normalised = value.trim().replace(",", ".")
  if (!normalised) return null
  const amount = Number(normalised)
  return Number.isFinite(amount) ? Math.round(amount * 100) : Number.NaN
}

export function timezones(extra: string): string[] {
  const supported =
    typeof Intl.supportedValuesOf === "function"
      ? Intl.supportedValuesOf("timeZone")
      : []
  return supported.includes(extra) ? supported : [extra, ...supported]
}
