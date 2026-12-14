import type { AuditFilters } from "./api"

const KEYS = [
  "action",
  "entityType",
  "entityId",
  "actorId",
  "from",
  "to",
] as const

/** Audit filters live in the URL so an investigation can be shared as a link. */
export function auditSearch(search: Record<string, unknown>): AuditFilters {
  const out: Record<string, string> = {}
  for (const key of KEYS) {
    const value = search[key]
    if (typeof value === "string" && value) out[key] = value
  }
  return out
}
