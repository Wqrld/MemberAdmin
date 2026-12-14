import { intlLocale } from "@/lib/i18n"

/** A calendar day; finance dates are day-precision UTC. */
export function fmtDay(value: string | null | undefined): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date)
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
}

/** `YYYY-MM-DD` of a local date. */
export function dayInput(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${date.getFullYear()}-${month}-${day}`
}

/** The next weekday that is at least `days` ahead. */
export function nextBusinessDay(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  while (date.getDay() === 0 || date.getDay() === 6)
    date.setDate(date.getDate() + 1)
  return dayInput(date)
}

/**
 * "12,50", "12.50", "1.250,00" or "€ 12" → cents; undefined when it is not a
 * plain amount. Both separators are accepted because Dutch members type commas.
 */
export function parseMoney(input: string): number | undefined {
  const cleaned = input.replace(/[€\s]/g, "")
  if (!cleaned) return undefined
  let normalised = cleaned
  const lastComma = cleaned.lastIndexOf(",")
  const lastDot = cleaned.lastIndexOf(".")
  if (lastComma > -1 && lastDot > -1) {
    normalised =
      lastComma > lastDot
        ? cleaned.replaceAll(".", "").replace(",", ".")
        : cleaned.replaceAll(",", "")
  } else if (lastComma > -1) {
    normalised = cleaned.replace(",", ".")
  }
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return undefined
  return Math.round(Number(normalised) * 100)
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",")
}

export type BadgeVariant = "default" | "secondary" | "destructive" | "outline"

export function invoiceBadge(status: string, overdue: boolean): BadgeVariant {
  if (overdue && (status === "OPEN" || status === "PARTIALLY_PAID"))
    return "destructive"
  switch (status) {
    case "PAID":
      return "default"
    case "VOID":
    case "CREDITED":
      return "outline"
    default:
      return "secondary"
  }
}

export const INVOICE_STATUSES = [
  "OPEN",
  "PARTIALLY_PAID",
  "PAID",
  "VOID",
  "CREDITED",
] as const

export const DUES_PERIODS = [
  "YEARLY",
  "SEMESTER",
  "QUARTERLY",
  "MONTHLY",
  "ONE_TIME",
] as const

/** Period keys offered for a rule type, around the current year. */
export function periodOptions(kind: string, now = new Date()): string[] {
  const year = now.getFullYear()
  const years = [year - 1, year, year + 1]
  switch (kind) {
    case "YEARLY":
      return years.map(String)
    case "SEMESTER":
      return years.flatMap((y) => [`${y}-S1`, `${y}-S2`])
    case "QUARTERLY":
      return years.flatMap((y) => [1, 2, 3, 4].map((q) => `${y}-Q${q}`))
    case "MONTHLY":
      return [year].flatMap((y) =>
        Array.from(
          { length: 12 },
          (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`
        )
      )
    default:
      return ["once"]
  }
}

/** The period key that contains today, for pre-selecting. */
export function currentPeriod(kind: string, now = new Date()): string {
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  switch (kind) {
    case "YEARLY":
      return String(year)
    case "SEMESTER":
      return `${year}-S${month <= 6 ? 1 : 2}`
    case "QUARTERLY":
      return `${year}-Q${Math.ceil(month / 3)}`
    case "MONTHLY":
      return `${year}-${String(month).padStart(2, "0")}`
    default:
      return "once"
  }
}

/** Compact creditor-id shape check mirroring the contract (full mod-97 is on the server). */
export function cleanCreditorId(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase()
}
