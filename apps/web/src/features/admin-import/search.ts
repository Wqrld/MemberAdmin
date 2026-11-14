export interface ImportSearch {
  job?: string | undefined
}
export function validateImportSearch(
  search: Record<string, unknown>
): ImportSearch {
  return {
    job: typeof search.job === "string" && search.job ? search.job : undefined,
  }
}
