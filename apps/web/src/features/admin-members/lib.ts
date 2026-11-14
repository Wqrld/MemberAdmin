import { intlLocale } from "@/lib/i18n"

export const MEMBER_STATUSES = [
  "PROSPECT",
  "PENDING_APPROVAL",
  "ACTIVE",
  "INACTIVE",
  "ALUMNUS",
  "REJECTED",
  "BLOCKED",
] as const
export type MemberStatus = (typeof MEMBER_STATUSES)[number]

/** `YYYY-MM-DD` for `<input type=date>`, from an ISO string (UTC calendar day, as the API compares). */
export function toDateInput(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : ""
}

/** Today as `YYYY-MM-DD` in UTC, the calendar the API compares dates in (a start of "today" must never be in the future). */
export function todayInput(): string {
  return new Date().toISOString().slice(0, 10)
}

/** A calendar date with year; dates in the register are day-precision UTC. */
export function fmtDate(value: string | null | undefined): string {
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

export function statusVariant(
  status: string
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "ACTIVE":
      return "default"
    case "PENDING_APPROVAL":
    case "PROSPECT":
      return "outline"
    case "REJECTED":
    case "BLOCKED":
      return "destructive"
    default:
      return "secondary"
  }
}

export function memberFullName(member: {
  firstName: string
  namePrefix: string | null
  lastName: string
}): string {
  return [member.firstName, member.namePrefix, member.lastName]
    .filter(Boolean)
    .join(" ")
}

export function csv(value: string | undefined): string[] {
  return value ? value.split(",").filter(Boolean) : []
}
