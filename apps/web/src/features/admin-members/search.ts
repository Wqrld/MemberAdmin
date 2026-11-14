import { memberFilterSchema, type MemberFilter } from "@memberadmin/contracts"

export interface MembersSearch {
  q?: string | undefined
  status?: string[] | undefined
  tier?: string[] | undefined
  group?: string[] | undefined
  committee?: string[] | undefined
  overdue?: true | undefined
  asOf?: string | undefined
  /** The advanced builder, as filter-language JSON. */
  f?: MemberFilter | undefined
  /** The saved filter the current filters were loaded from. */
  sf?: string | undefined
}

function strings(value: unknown): string[] | undefined {
  const list = (Array.isArray(value) ? value : value === undefined ? [] : [value])
    .map(String)
    .filter(Boolean)
  return list.length > 0 ? list : undefined
}

export function validateMembersSearch(
  search: Record<string, unknown>
): MembersSearch {
  const f = search.f
    ? memberFilterSchema.safeParse(
        search.f
      )
    : undefined
  return {
    q: search.q !== undefined && String(search.q) ? String(search.q) : undefined,
    status: strings(search.status),
    tier: strings(search.tier),
    group: strings(search.group),
    committee: strings(search.committee),
    overdue: search.overdue === true || search.overdue === "true" ? true : undefined,
    asOf:
      typeof search.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(search.asOf)
        ? search.asOf
        : undefined,
    f: f?.success ? (search.f as MemberFilter) : undefined,
    sf: typeof search.sf === "string" && search.sf ? search.sf : undefined,
  }
}

export interface ApprovalsSearch {
  tab?: "resignations" | undefined
}
export function validateApprovalsSearch(
  search: Record<string, unknown>
): ApprovalsSearch {
  return { tab: search.tab === "resignations" ? "resignations" : undefined }
}
