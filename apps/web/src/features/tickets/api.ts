import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type {
  CreateTicketTypeInput,
  SignupChallengeResponse,
  TicketCheckoutResult,
  TicketOfferView,
  TicketOrderPublicView,
  TicketSalesView,
  TicketTypeView,
  UpdateTicketTypeInput,
} from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { useOptionalSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { solve } from "@/features/join/protection"

export type {
  TicketCheckoutResult,
  TicketOfferView,
  TicketOrderPublicView,
  TicketSalesView,
  TicketTypeView,
}

/** Every ticketing query hangs under this prefix. */
const root = (tenantId: string) => ["t", tenantId, "tickets"] as const
export const ticketKeys = {
  all: root,
  offer: (tenantId: string, activityId: string, audience: string) =>
    [...root(tenantId), "offer", activityId, audience] as const,
  order: (tenantId: string, token: string) =>
    [...root(tenantId), "order", token] as const,
  types: (tenantId: string, activityId: string) =>
    [...root(tenantId), "types", activityId] as const,
  sales: (tenantId: string, activityId: string) =>
    [...root(tenantId), "sales", activityId] as const,
}

// --- public ----------------------------------------------------------------------

/** What is on sale for an activity; off when the association has no ticketing. */
export function useTicketOffer(activityId: string) {
  const { tenantId } = useTenant()
  const on = useModule("ticketing")
  const session = useOptionalSession()
  return useQuery({
    queryKey: ticketKeys.offer(
      tenantId,
      activityId,
      session ? "member" : "anon"
    ),
    queryFn: ({ signal }) =>
      api.get<TicketOfferView>(`/tickets/activities/${activityId}/offer`, {
        signal,
        intercept: false,
      }),
    enabled: on && !!activityId,
    staleTime: 15_000,
  })
}

/**
 * The buyer's order. While it waits for payment it polls every 2 s for
 * `pollForMs`, then stops (the page offers "check again" and a retry).
 */
export function useTicketOrder(token: string, polling: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ticketKeys.order(tenantId, token),
    queryFn: ({ signal }) =>
      api.get<TicketOrderPublicView>(
        `/tickets/orders/${encodeURIComponent(token)}`,
        { signal, intercept: false }
      ),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      if (status === "PENDING" && polling) return 2_000
      // A check-in at the door shows up when the buyer looks again.
      return status === "PAID" ? 30_000 : false
    },
  })
}

export function useRetryTicketPayment(token: string) {
  return useMutation({
    mutationFn: () =>
      api.post<
        | { status: "checkout"; checkoutUrl: string }
        | { status: "paid" | "closed" }
      >(`/tickets/orders/${encodeURIComponent(token)}/pay`, undefined, {
        intercept: false,
      }),
  })
}

interface CheckoutBody {
  ticketTypeId: string
  quantity: number
  buyerName: string
  buyerEmail: string
  locale: "en" | "nl"
  website: string
}

/**
 * Bot protection for the checkout, the same scheme as the sign-up form: the
 * signed token and proof-of-work are fetched and solved (in a Web Worker) as
 * soon as the form is shown, so by the time a human has typed their name the
 * proof is ready.
 */
export function useTicketCheckout(activityId: string) {
  const proof = React.useRef<Promise<{ token: string; number: number }> | null>(
    null
  )
  const begin = React.useCallback(() => {
    proof.current = (async () => {
      const c = await api.post<SignupChallengeResponse>(
        `/tickets/activities/${activityId}/protection`,
        undefined,
        { intercept: false }
      )
      const receivedAt = Date.now()
      const number = await solve(c)
      if (number === null) throw new Error("pow unsolved")
      const wait = c.minFillMs + 250 - (Date.now() - receivedAt)
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      return { token: c.token, number }
    })()
    // Errors surface on submit.
    proof.current.catch(() => undefined)
  }, [activityId])

  React.useEffect(() => {
    begin()
  }, [begin])

  const mutation = useMutation({
    mutationFn: async ({ website, ...body }: CheckoutBody) => {
      const solved = await (proof.current ??
        Promise.reject(new Error("no proof")))
      return api.post<TicketCheckoutResult>(
        `/tickets/activities/${activityId}/checkout`,
        { ...body, proof: { ...solved, website } },
        { intercept: false }
      )
    },
    // A token is single use: whatever happened, the next try needs a fresh one.
    onSettled: (result) => {
      if (!result) begin()
    },
  })
  return mutation
}

// --- board -----------------------------------------------------------------------

export function useTicketTypes(activityId: string) {
  const { tenantId } = useTenant()
  const on = useModule("ticketing")
  return useQuery({
    queryKey: ticketKeys.types(tenantId, activityId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TicketTypeView[] }>(
          `/tickets/admin/activities/${activityId}/types`,
          { signal }
        )
      ).items,
    enabled: on && !!activityId,
  })
}

function useInvalidateTickets() {
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  return () =>
    queryClient.invalidateQueries({ queryKey: ticketKeys.all(tenantId) })
}

export function useCreateTicketType(activityId: string) {
  const invalidate = useInvalidateTickets()
  return useMutation({
    mutationFn: (input: CreateTicketTypeInput) =>
      api.post<TicketTypeView>(
        `/tickets/admin/activities/${activityId}/types`,
        input
      ),
    onSuccess: invalidate,
  })
}

export function useUpdateTicketType() {
  const invalidate = useInvalidateTickets()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTicketTypeInput }) =>
      api.patch<TicketTypeView>(`/tickets/admin/types/${id}`, input),
    onSuccess: invalidate,
  })
}

export function useDeleteTicketType() {
  const invalidate = useInvalidateTickets()
  return useMutation({
    mutationFn: (id: string) =>
      api.delete<{ archived: boolean }>(`/tickets/admin/types/${id}`),
    onSuccess: invalidate,
  })
}

export function useTicketSales(activityId: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ticketKeys.sales(tenantId, activityId),
    queryFn: ({ signal }) =>
      api.get<TicketSalesView>(
        `/tickets/admin/activities/${activityId}/sales`,
        {
          signal,
        }
      ),
    refetchOnWindowFocus: true,
  })
}

export function useRefundTicketOrder() {
  const invalidate = useInvalidateTickets()
  return useMutation({
    mutationFn: ({
      id,
      manual,
      reason,
    }: {
      id: string
      manual: boolean
      reason?: string
    }) => api.post(`/tickets/admin/orders/${id}/refund`, { manual, reason }),
    onSuccess: invalidate,
  })
}

export const salesCsvUrl = (activityId: string) =>
  `/api/tickets/admin/activities/${activityId}/sales.csv`
