import { intlLocale } from "@/lib/i18n"

/** Date and time in the association's timezone; "—" when absent. */
export function formatStamp(iso: string | null, timezone: string): string {
  if (!iso) return "—"
  return new Intl.DateTimeFormat(intlLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  }).format(new Date(iso))
}

/** `members:read` -> `members`: scopes are grouped by their resource. */
export function groupScopes(
  scopes: readonly string[]
): Array<[string, string[]]> {
  const groups = new Map<string, string[]>()
  for (const scope of scopes) {
    const key = scope.split(":")[0] ?? scope
    groups.set(key, [...(groups.get(key) ?? []), scope])
  }
  return [...groups.entries()]
}

/** The host the public API lives on: this page's own origin. */
export function apiOrigin(): string {
  return window.location.origin
}
