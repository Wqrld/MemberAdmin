import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import type {
  CheckInActivityItem,
  CheckInResult,
  CheckInSearchHit,
  CheckInSummary,
  CheckInTotals,
  PublicTicketView,
  TicketView,
} from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"

export type {
  CheckInActivityItem,
  CheckInResult,
  CheckInSearchHit,
  CheckInSummary,
  CheckInTotals,
  PublicTicketView,
  TicketView,
}

/** Every check-in query hangs under this prefix. */
const root = (tenantId: string) => ["t", tenantId, "checkin"] as const
export const checkinKeys = {
  all: root,
  myTickets: (tenantId: string, activityId?: string) =>
    [...root(tenantId), "tickets", "me", activityId ?? "all"] as const,
  publicTicket: (tenantId: string, token: string) =>
    [...root(tenantId), "tickets", "public", token] as const,
  activities: (tenantId: string) => [...root(tenantId), "activities"] as const,
  summary: (tenantId: string, id: string) =>
    [...root(tenantId), "summary", id] as const,
  search: (tenantId: string, id: string, q: string) =>
    [...root(tenantId), "search", id, q] as const,
}

// --- member side ------------------------------------------------------------------

/** Own tickets, soonest first. Saved for offline use: people open it at the door. */
export function useMyTickets(
  options: { activityId?: string; enabled?: boolean } = {}
) {
  const { tenantId } = useTenant()
  const on = useModule("activities")
  return useQuery({
    queryKey: checkinKeys.myTickets(tenantId, options.activityId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: TicketView[] }>("/checkin/tickets/me", {
          query: { activityId: options.activityId },
          signal,
          offline: true,
        })
      ).items,
    enabled: on && (options.enabled ?? true),
    staleTime: 60_000,
  })
}

export function usePublicTicket(token: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: checkinKeys.publicTicket(tenantId, token),
    queryFn: ({ signal }) =>
      api.get<PublicTicketView>(
        `/checkin/tickets/public/${encodeURIComponent(token)}`,
        { signal, offline: true, intercept: false }
      ),
    // A check-in at the door should show up when the holder looks again.
    refetchInterval: 30_000,
  })
}

// --- staff side -------------------------------------------------------------------

/** Activities the caller may run the door for (now-ish: -6 h .. +36 h). */
export function useCheckInActivities(enabled = true) {
  const { tenantId } = useTenant()
  const on = useModule("activities")
  return useQuery({
    queryKey: checkinKeys.activities(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: CheckInActivityItem[] }>("/checkin/activities", {
          signal,
        })
      ).items,
    enabled: on && enabled,
    staleTime: 60_000,
  })
}

/** Totals + the newest check-ins. Polled so two doors see each other's work. */
export function useCheckInSummary(
  activityId: string,
  options: { enabled?: boolean; poll?: number | false } = {}
) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: checkinKeys.summary(tenantId, activityId),
    queryFn: ({ signal }) =>
      api.get<CheckInSummary>(`/checkin/activities/${activityId}`, { signal }),
    enabled: (options.enabled ?? true) && !!activityId,
    refetchInterval: options.poll ?? 10_000,
    retry: false,
  })
}

export function useCheckInSearch(activityId: string, q: string) {
  const { tenantId } = useTenant()
  const term = q.trim()
  return useQuery({
    queryKey: checkinKeys.search(tenantId, activityId, term),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: CheckInSearchHit[] }>(
          `/checkin/activities/${activityId}/search`,
          { query: { q: term }, signal }
        )
      ).items,
    enabled: term.length >= 2,
    staleTime: 5_000,
    placeholderData: (previous) => previous,
  })
}

/** Puts fresh totals into the summary and the activity list without a round trip. */
export function applyTotals(
  queryClient: QueryClient,
  tenantId: string,
  activityId: string,
  totals: CheckInTotals
) {
  queryClient.setQueryData<CheckInSummary>(
    checkinKeys.summary(tenantId, activityId),
    (previous) => (previous ? { ...previous, totals } : previous)
  )
  queryClient.setQueryData<CheckInActivityItem[]>(
    checkinKeys.activities(tenantId),
    (previous) =>
      previous?.map((item) =>
        item.id === activityId ? { ...item, totals } : item
      )
  )
}

function useAfterChange(activityId: string) {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return (totals: CheckInTotals) => {
    applyTotals(queryClient, tenantId, activityId, totals)
    void queryClient.invalidateQueries({
      queryKey: checkinKeys.summary(tenantId, activityId),
    })
    void queryClient.invalidateQueries({
      queryKey: [...checkinKeys.all(tenantId), "search", activityId],
    })
    // The run page's participant list shows ATTENDED too.
    void queryClient.invalidateQueries({
      queryKey: ["t", tenantId, "activities", "signups", activityId],
    })
  }
}

export function scanRequest(
  activityId: string,
  input: { code: string; arrivedCount?: number },
  options: { intercept?: boolean } = {}
) {
  return api.post<CheckInResult>(
    `/checkin/activities/${activityId}/scan`,
    input,
    options
  )
}

export function walkInRequest(
  activityId: string,
  delta: number,
  options: { intercept?: boolean } = {}
) {
  return api.post<CheckInTotals>(
    `/checkin/activities/${activityId}/walk-in-guests`,
    { delta },
    options
  )
}

/** Errors are handled by the caller: a network failure queues, others show. */
export function useScan(activityId: string) {
  const after = useAfterChange(activityId)
  return useMutation({
    mutationFn: (input: { code: string; arrivedCount?: number }) =>
      scanRequest(activityId, input),
    onSuccess: (result) => after(result.totals),
  })
}

export function useManualCheckIn(activityId: string) {
  const after = useAfterChange(activityId)
  return useMutation({
    mutationFn: (input: { memberId: string; arrivedCount?: number }) =>
      api.post<CheckInResult>(
        `/checkin/activities/${activityId}/manual`,
        input
      ),
    onSuccess: (result) => after(result.totals),
  })
}

export function useUpdateCheckIn(activityId: string) {
  const after = useAfterChange(activityId)
  return useMutation({
    mutationFn: (input: { signupId: string; arrivedCount: number }) =>
      api.patch<CheckInResult>(
        `/checkin/activities/${activityId}/signups/${input.signupId}`,
        { arrivedCount: input.arrivedCount }
      ),
    onSuccess: (result) => after(result.totals),
  })
}

export function useUndoCheckIn(activityId: string) {
  const after = useAfterChange(activityId)
  return useMutation({
    mutationFn: (signupId: string) =>
      api.delete<CheckInTotals>(
        `/checkin/activities/${activityId}/signups/${signupId}`
      ),
    onSuccess: (totals) => after(totals),
  })
}

export function useWalkInGuests(activityId: string) {
  const after = useAfterChange(activityId)
  return useMutation({
    mutationFn: (delta: number) => walkInRequest(activityId, delta),
    onSuccess: (totals) => after(totals),
  })
}

// --- navigation -------------------------------------------------------------------

/**
 * Whether to show "Tickets" and "Scan tickets" in the navigation. Both come
 * from the API (own signups; activities the check-in rules allow), so a
 * committee seat or a custom role counts without the client knowing why.
 */
export function useCheckInNavFlags(enabled = true) {
  const tickets = useMyTickets({ enabled })
  const activities = useCheckInActivities(enabled)
  return {
    hasTickets: (tickets.data?.length ?? 0) > 0,
    canCheckIn: (activities.data?.length ?? 0) > 0,
  }
}
