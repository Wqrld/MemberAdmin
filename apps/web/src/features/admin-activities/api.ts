import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Page } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { useModule } from "@/app/modules"

function useInvalidateActivities() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.activities.all(tenantId),
    })
}

/** Body for create/update/series: the shape the contract schemas parse. */
export type ActivityPayload = Record<string, unknown>

export function useCreateActivity() {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (body: ActivityPayload) =>
      api.post<{ id: string }>("/activities", body),
    onSuccess: invalidate,
  })
}

export function useUpdateActivity(id: string) {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (body: ActivityPayload) =>
      api.patch<{ id: string }>(`/activities/${id}`, body),
    onSuccess: invalidate,
  })
}

export function useCreateSeries() {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (body: ActivityPayload) =>
      api.post<{ seriesId: string; created: number }>(
        "/activities/series",
        body
      ),
    onSuccess: invalidate,
  })
}

export function usePublishActivity() {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (id: string) => api.post(`/activities/${id}/publish`),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export function useCancelActivity() {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (input: {
      id: string
      reason?: string
      notifyParticipants: boolean
    }) =>
      api.post(`/activities/${input.id}/cancel`, {
        notifyParticipants: input.notifyParticipants,
        ...(input.reason ? { reason: input.reason } : {}),
      }),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export interface SignupRow {
  id: string
  status: "REGISTERED" | "WAITLISTED" | "ATTENDED" | "NO_SHOW"
  waitlistPosition: number | null
  guestCount: number
  comment: string | null
  registeredAt: string
  attendedAt: string | null
  member: {
    id: string
    firstName: string
    namePrefix: string | null
    lastName: string
    email: string
  }
}

export function memberName(member: SignupRow["member"]): string {
  return [member.firstName, member.namePrefix, member.lastName]
    .filter(Boolean)
    .join(" ")
}

export function useSignups(activityId: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.activities.signups(tenantId, activityId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: SignupRow[] }>(
          `/activities/${activityId}/signups`,
          { signal }
        )
      ).items,
  })
}

export interface AvailabilityEntry {
  memberId: string
  displayName: string
  response: "YES" | "NO" | "MAYBE"
  comment: string | null
  respondedAt: string
}

/** The "can you make it?" answers, with totals (needs `signups:read`). */
export function useAvailability(activityId: string, enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [
      ...queryKeys.activities.signups(tenantId, activityId),
      "availability",
    ],
    enabled,
    queryFn: ({ signal }) =>
      api.get<{
        items: AvailabilityEntry[]
        counts: Record<"YES" | "NO" | "MAYBE", number>
      }>(`/activities/${activityId}/availability`, { signal }),
  })
}

export function useAddSignup(activityId: string) {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (memberId: string) =>
      api.post<{ status: "REGISTERED" | "WAITLISTED" }>(
        `/activities/${activityId}/signups`,
        { memberId, guestCount: 0 }
      ),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export function useRemoveSignup(activityId: string) {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (memberId: string) =>
      api.delete(`/activities/${activityId}/signups/${memberId}`),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export function useMarkAttendance(activityId: string) {
  const invalidate = useInvalidateActivities()
  return useMutation({
    mutationFn: (entries: { memberId: string; attended: boolean }[]) =>
      api.post(`/activities/${activityId}/attendance`, { entries }),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export interface MemberHit {
  id: string
  firstName: string
  namePrefix: string | null
  lastName: string
  displayName: string
  email: string
  status: string
}

export function useMemberSearch(q: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members_search(tenantId, q),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<MemberHit>>("/members", {
          query: { q, limit: 8, status: "ACTIVE" },
          signal,
        })
      ).items,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  })
}

export interface Named {
  id: string
  name: string
}

/** Pickers for the audience and organising committee. Each needs its own read permission. */
export function useCommittees(enabled: boolean) {
  const { tenantId } = useTenant()
  const on = useModule("committees")
  return useQuery({
    queryKey: queryKeys.structure.committees(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<Named>>("/committees", {
          query: { limit: 100 },
          signal,
        })
      ).items,
    enabled: enabled && on,
    staleTime: 60_000,
  })
}

export function useGroups(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.structure.groups(tenantId),
    queryFn: async ({ signal }) =>
      (await api.get<Page<Named>>("/groups", { query: { limit: 100 }, signal }))
        .items,
    enabled,
    staleTime: 60_000,
  })
}

export function useRoles(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.structure.roles(tenantId),
    queryFn: async ({ signal }) =>
      (await api.get<Page<Named>>("/roles", { query: { limit: 100 }, signal }))
        .items,
    enabled,
    staleTime: 60_000,
  })
}
