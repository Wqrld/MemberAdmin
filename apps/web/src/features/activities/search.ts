export interface AgendaSearch {
  view?: "list" | "month" | undefined
  category?: string | undefined
  mine?: boolean | undefined
  month?: string | undefined
  day?: string | undefined
}

export function validateAgendaSearch(
  search: Record<string, unknown>
): AgendaSearch {
  return {
    view: search.view === "month" ? "month" : undefined,
    category:
      typeof search.category === "string" && search.category
        ? search.category
        : undefined,
    mine: search.mine === true || search.mine === "true" ? true : undefined,
    month:
      typeof search.month === "string" && /^\d{4}-\d{2}$/.test(search.month)
        ? search.month
        : undefined,
    day:
      typeof search.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.day)
        ? search.day
        : undefined,
  }
}

