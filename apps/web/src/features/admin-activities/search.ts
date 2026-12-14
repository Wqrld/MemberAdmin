import type { ActivityStatus } from "@/features/activities/api"

export interface AdminSearch {
  status?: ActivityStatus | undefined
  scope?: "all" | undefined
  view?: "month" | undefined
  month?: string | undefined
  day?: string | undefined
  q?: string | undefined
}

const STATUSES: ActivityStatus[] = ["DRAFT", "PUBLISHED", "CANCELLED"]
export function validateAdminSearch(
  search: Record<string, unknown>
): AdminSearch {
  return {
    status: STATUSES.includes(search.status as ActivityStatus)
      ? (search.status as ActivityStatus)
      : undefined,
    scope: search.scope === "all" ? "all" : undefined,
    view: search.view === "month" ? "month" : undefined,
    month:
      typeof search.month === "string" && /^\d{4}-\d{2}$/.test(search.month)
        ? search.month
        : undefined,
    day:
      typeof search.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.day)
        ? search.day
        : undefined,
    q: typeof search.q === "string" && search.q ? search.q : undefined,
  }
}
