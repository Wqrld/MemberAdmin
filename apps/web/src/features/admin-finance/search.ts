const str = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined
const flag = (value: unknown): true | undefined =>
  value === true || value === "true" ? true : undefined

export interface InvoicesSearch {
  status?: string | undefined
  overdue?: true | undefined
  q?: string | undefined
  memberId?: string | undefined
  runId?: string | undefined
  /** The invoice open in the detail sheet. */
  id?: string | undefined
}

export function validateInvoicesSearch(
  search: Record<string, unknown>
): InvoicesSearch {
  return {
    status: str(search.status),
    overdue: flag(search.overdue),
    q: str(search.q),
    memberId: str(search.memberId),
    runId: str(search.runId),
    id: str(search.id),
  }
}

export interface DebtorsSearch {
  bucket?: string | undefined
  overdue?: true | undefined
  mandate?: "with" | "without" | undefined
  q?: string | undefined
  sort?: "openCents" | "oldest" | "name" | undefined
  dir?: "asc" | "desc" | undefined
}

export function validateDebtorsSearch(
  search: Record<string, unknown>
): DebtorsSearch {
  return {
    bucket: str(search.bucket),
    overdue: flag(search.overdue),
    mandate:
      search.mandate === "with" || search.mandate === "without"
        ? search.mandate
        : undefined,
    q: str(search.q),
    sort:
      search.sort === "oldest" || search.sort === "name"
        ? search.sort
        : undefined,
    dir: search.dir === "asc" || search.dir === "desc" ? search.dir : undefined,
  }
}

export interface BankSearch {
  tab?: "unmatched" | "lines" | "statements" | undefined
  statementId?: string | undefined
}

export function validateBankSearch(
  search: Record<string, unknown>
): BankSearch {
  return {
    tab:
      search.tab === "lines" || search.tab === "statements"
        ? search.tab
        : undefined,
    statementId: str(search.statementId),
  }
}

export interface MandatesSearch {
  status?: "ACTIVE" | "REVOKED" | undefined
  memberId?: string | undefined
  add?: true | undefined
}

export function validateMandatesSearch(
  search: Record<string, unknown>
): MandatesSearch {
  return {
    status:
      search.status === "ACTIVE" || search.status === "REVOKED"
        ? search.status
        : undefined,
    memberId: str(search.memberId),
    add: flag(search.add),
  }
}

export interface CollectionsSearch {
  id?: string | undefined
  new?: true | undefined
}

export function validateCollectionsSearch(
  search: Record<string, unknown>
): CollectionsSearch {
  return { id: str(search.id), new: flag(search.new) }
}

const CLAIM_STATUSES = [
  "SUBMITTED",
  "RETURNED",
  "APPROVED",
  "REJECTED",
  "WITHDRAWN",
  "PAYING",
  "PAID",
] as const
export type ClaimStatusFilter = (typeof CLAIM_STATUSES)[number] | "all"

export interface ExpensesSearch {
  /** Absent means the default queue: SUBMITTED ("Te beoordelen"). */
  status?: ClaimStatusFilter | undefined
  memberId?: string | undefined
  /** Display name for the member chip, so it reads right before any row loads. */
  memberName?: string | undefined
  committeeId?: string | undefined
  categoryId?: string | undefined
  from?: string | undefined
  to?: string | undefined
  /** The claim open in the detail sheet. */
  id?: string | undefined
}

const day = (value: unknown): string | undefined =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : undefined

export function validateExpensesSearch(
  search: Record<string, unknown>
): ExpensesSearch {
  const status = str(search.status)
  return {
    status:
      status === "all" ||
      (CLAIM_STATUSES as readonly string[]).includes(status ?? "")
        ? (status as ClaimStatusFilter)
        : undefined,
    memberId: str(search.memberId),
    memberName: str(search.memberName),
    committeeId: str(search.committeeId),
    categoryId: str(search.categoryId),
    from: day(search.from),
    to: day(search.to),
    id: str(search.id),
  }
}

export interface PayoutsSearch {
  id?: string | undefined
  new?: true | undefined
}

export function validatePayoutsSearch(
  search: Record<string, unknown>
): PayoutsSearch {
  return { id: str(search.id), new: flag(search.new) }
}
