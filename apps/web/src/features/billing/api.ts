import { useQuery } from "@tanstack/react-query"
import type { MemberTabView } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { useModule } from "@/app/modules"

interface ChargeDto {
  id: string
  description: string
  amountCents: number
  paidCents: number
  currency: string
  dueAt: string | null
  status: "OPEN" | "PARTIALLY_PAID"
  source: string
}

export interface Charge extends Omit<ChargeDto, "dueAt"> {
  dueAt: Date | null
  /**
   * Derived at the data boundary rather than during render: "is it late?"
   * depends on the clock, and a component that reads the clock while rendering
   * is impure.
   */
  isOverdue: boolean
}

/** `GET /api/billing/charges/me` — the signed-in member's open charges. */
export function useMyCharges(enabled = true) {
  const { tenantId } = useTenant()
  const on = useModule("invoicing")
  return useQuery({
    queryKey: queryKeys.billing.myCharges(tenantId),
    queryFn: ({ signal }) =>
      api.get<{ items: ChargeDto[] }>("/billing/charges/me", { signal }),
    select: ({ items }): Charge[] => {
      const now = Date.now()
      return items.map((charge) => {
        const dueAt = charge.dueAt ? new Date(charge.dueAt) : null
        return {
          ...charge,
          dueAt,
          isOverdue: dueAt !== null && dueAt.getTime() < now,
        }
      })
    },
    enabled: enabled && on,
  })
}

export type MyTab = MemberTabView

/**
 * `GET /api/billing/tab/me` — what the member owes for activities that is not
 * invoiced yet, plus the association's tab mode (OFF = no tab).
 */
export function useMyTab(enabled = true) {
  const { tenantId } = useTenant()
  const on = useModule("invoicing")
  return useQuery({
    queryKey: [...queryKeys.billing.all(tenantId), "tab", "me"],
    queryFn: ({ signal }) => api.get<MyTab>("/billing/tab/me", { signal }),
    enabled: enabled && on,
    staleTime: 30_000,
  })
}
