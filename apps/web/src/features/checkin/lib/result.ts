/**
 * Reading a scan result without assuming who it is about.
 *
 * Today every result is about a member's signup. Public tickets for outsiders
 * (bought without an account) are being added to the same endpoint and come
 * with their own fields, so everything here reads the result defensively:
 * the outcome and tone decide the colour, a name is looked for in the usual
 * places, and actions that need a signup are offered only when there is one.
 */
import {
  CHECK_IN_TONES,
  type CheckInOutcome,
  type CheckInResult,
  type CheckInTone,
} from "@memberadmin/contracts"

/** A result as it may arrive: the known shape plus whatever newer servers add. */
export type AnyCheckInResult = Omit<CheckInResult, "outcome" | "tone"> & {
  outcome: CheckInOutcome | (string & {})
  tone?: CheckInTone | (string & {})
} & Record<string, unknown>

const TONES = new Set<CheckInTone>(["success", "warning", "error"])

export function toneOf(
  result: Pick<AnyCheckInResult, "outcome" | "tone">
): CheckInTone {
  if (result.tone && TONES.has(result.tone as CheckInTone))
    return result.tone as CheckInTone
  return CHECK_IN_TONES[result.outcome as CheckInOutcome] ?? "warning"
}

function nameIn(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim()
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>
    for (const key of ["displayName", "name", "fullName", "firstName"]) {
      const candidate = record[key]
      if (typeof candidate === "string" && candidate.trim())
        return candidate.trim()
    }
  }
  return null
}

/** The person (member or ticket holder) the result is about, if it names one. */
export function personName(result: AnyCheckInResult): string | null {
  const fromMember = nameIn(result.member)
  if (fromMember) return fromMember
  const ticket = result.ticket as unknown
  if (ticket && typeof ticket === "object") {
    const holder = (ticket as Record<string, unknown>).holderFirstName
    if (typeof holder === "string" && holder.trim()) return holder.trim()
  }
  for (const key of [
    "holder",
    "ticketHolder",
    "buyer",
    "guest",
    "attendee",
    "ticket",
    "holderName",
    "buyerName",
    "name",
    "displayName",
  ]) {
    const found = nameIn(result[key])
    if (found) return found
  }
  return null
}

/** A label for kinds of tickets the server may add (e.g. "Non-member"). */
export function ticketKind(result: AnyCheckInResult): string | null {
  for (const key of ["ticketTypeName", "ticketType", "kind"]) {
    const value = result[key]
    if (typeof value === "string" && value.trim()) return value.trim()
    const nested = nameIn(value)
    if (nested) return nested
  }
  const ticket = result.ticket as unknown
  if (ticket && typeof ticket === "object") {
    const record = ticket as Record<string, unknown>
    const label = nameIn(
      record.ticketTypeName ?? record.typeName ?? record.type
    )
    if (label) return label
  }
  return null
}

/** Headcount correction and undo work on a check-in the server can point at. */
export function isAdjustable(result: AnyCheckInResult): boolean {
  return (
    !!result.signupId &&
    result.arrivedCount !== null &&
    (result.outcome === "CHECKED_IN" || result.outcome === "ALREADY_CHECKED_IN")
  )
}

/** Readable fallback for an outcome code this build does not know yet. */
export function humanize(code: string): string {
  const words = code.toLowerCase().replace(/_/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}
