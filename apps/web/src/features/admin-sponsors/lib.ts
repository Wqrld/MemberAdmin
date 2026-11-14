import type { SponsorPlacement, SponsorView } from "@memberadmin/contracts"

export const PLACEMENTS: SponsorPlacement[] = ["footer", "header", "sidebar"]

/**
 * `weight` is a sort key (higher is shown first). Board members get three
 * plain choices instead of a number; a value set through the API still shows
 * up as "custom" and survives an edit untouched.
 */
export const ORDER_PRESETS = { first: 100, normal: 50, later: 0 } as const
export type OrderPreset = keyof typeof ORDER_PRESETS

export function orderFromWeight(weight: number): OrderPreset | "custom" {
  const match = (Object.entries(ORDER_PRESETS) as [OrderPreset, number][]).find(
    ([, value]) => value === weight
  )
  return match ? match[0] : "custom"
}

export type SponsorState = "active" | "scheduled" | "ended"

/** Where "now" sits against the contract window; both ends are optional and inclusive. */
export function sponsorState(
  sponsor: Pick<SponsorView, "startsAt" | "endsAt">,
  now = new Date()
): SponsorState {
  if (sponsor.startsAt && new Date(sponsor.startsAt) > now) return "scheduled"
  if (sponsor.endsAt && new Date(sponsor.endsAt) < now) return "ended"
  return "active"
}

/** `<input type=date>` value (UTC calendar day, as the rest of the register) from an ISO string. */
export function toDateInput(value: string | null): string {
  return value ? value.slice(0, 10) : ""
}

/** A contract runs from the start of its first day to the end of its last day. */
export function startOfDay(date: string): string | null {
  return date ? `${date}T00:00:00.000Z` : null
}
export function endOfDay(date: string): string | null {
  return date ? `${date}T23:59:59.999Z` : null
}

/** "example.com" is what people type; the API wants a full web address. */
export function normaliseUrl(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ""
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
}
