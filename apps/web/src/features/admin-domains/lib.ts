import type {
  DomainFailureReason,
  TenantDomainView,
} from "@memberadmin/contracts"

/** What the page should show a domain as; collapses status + primary into one decision. */
export type DomainPhase = "active" | "waiting" | "attention"

export function phaseOf(
  domain: Pick<TenantDomainView, "status" | "failureReason">
): DomainPhase {
  if (domain.status === "VERIFIED") return "active"
  // A waiting domain that failed its last check still waits, unless we gave up or lost it.
  return domain.status === "FAILED" ? "attention" : "waiting"
}

export const FAILURE_KEYS: Record<DomainFailureReason, string> = {
  ownership_missing: "ownership_missing",
  ownership_mismatch: "ownership_mismatch",
  routing_missing: "routing_missing",
  dns_unavailable: "dns_unavailable",
  taken: "taken",
}
