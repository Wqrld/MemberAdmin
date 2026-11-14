/**
 * Client-side RRULE composition and preview. Mirrors the subset the backend
 * expands (FREQ with INTERVAL, BYDAY for weekly) so the preview shows what the
 * server will create. Works on wall-clock components, so DST never shifts a
 * 20:00 training to 19:00 in the preview.
 */
export type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"
export const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const

export interface Recurrence {
  frequency: Frequency
  interval: number
  weekdays: string[]
}

export function buildRrule(recurrence: Recurrence): string {
  const parts = [`FREQ=${recurrence.frequency}`]
  if (recurrence.interval > 1) parts.push(`INTERVAL=${recurrence.interval}`)
  if (recurrence.frequency === "WEEKLY" && recurrence.weekdays.length > 0) {
    parts.push(
      `BYDAY=${WEEKDAY_CODES.filter((code) => recurrence.weekdays.includes(code)).join(",")}`
    )
  }
  return parts.join(";")
}

export const HORIZON_DAYS = 120

export interface Occurrence {
  /** Wall-clock start: `YYYY-MM-DDTHH:mm`. */
  local: string
  /** Day of week, Monday = 0. */
  weekday: number
}

/**
 * Occurrences from `startLocal` (wall-clock `YYYY-MM-DDTHH:mm`) up to the
 * earlier of `untilDay` (`YYYY-MM-DD`, inclusive) and the server's horizon.
 */
export function previewOccurrences(
  startLocal: string,
  recurrence: Recurrence,
  untilDay: string | undefined,
  now = new Date()
): Occurrence[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(startLocal)
  if (!match) return []
  const [, y, m, d, time] = match
  const start = Date.UTC(Number(y), Number(m) - 1, Number(d))
  const horizonEnd = now.getTime() + HORIZON_DAYS * 86_400_000
  const untilEnd = untilDay ? Date.parse(`${untilDay}T23:59:59Z`) : Infinity
  const limit = Math.min(horizonEnd, untilEnd)
  const interval = Math.max(1, recurrence.interval)
  const out: Occurrence[] = []
  const DAY = 86_400_000

  const push = (ms: number) => {
    const date = new Date(ms)
    out.push({
      local: `${date.toISOString().slice(0, 10)}T${time}`,
      weekday: (date.getUTCDay() + 6) % 7,
    })
  }

  if (recurrence.frequency === "DAILY") {
    for (let ms = start; ms <= limit && out.length < 400; ms += interval * DAY)
      push(ms)
  } else if (recurrence.frequency === "WEEKLY") {
    const days = recurrence.weekdays.length
      ? recurrence.weekdays.map((code) => WEEKDAY_CODES.indexOf(code as never))
      : [(new Date(start).getUTCDay() + 6) % 7]
    const startWeekday = (new Date(start).getUTCDay() + 6) % 7
    const weekStart = start - startWeekday * DAY
    for (let week = 0; out.length < 400; week += interval) {
      const base = weekStart + week * 7 * DAY
      if (base > limit) break
      for (const day of [...days].sort((a, b) => a - b)) {
        const ms = base + day * DAY
        if (ms >= start && ms <= limit) push(ms)
      }
    }
  } else if (recurrence.frequency === "MONTHLY") {
    const base = new Date(start)
    for (let k = 0; out.length < 400; k += interval) {
      const ms = Date.UTC(
        base.getUTCFullYear(),
        base.getUTCMonth() + k,
        base.getUTCDate()
      )
      if (ms > limit) break
      push(ms)
    }
  } else {
    const base = new Date(start)
    for (let k = 0; out.length < 400; k += interval) {
      const ms = Date.UTC(
        base.getUTCFullYear() + k,
        base.getUTCMonth(),
        base.getUTCDate()
      )
      if (ms > limit) break
      push(ms)
    }
  }
  return out
}
