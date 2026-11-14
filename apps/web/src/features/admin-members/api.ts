import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  BulkRequest,
  BulkResult,
  ApplicationPaymentView,
  ConsentOverview,
  MemberDetail,
  MemberFilter,
  Page,
  ResignationStatus,
  ResignationView,
  SavedFilterView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { useModule } from "@/app/modules"

/** `Date` becomes the ISO string it travels as. */
type Wire<T> = T extends Date
  ? string
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T

export type MemberDetailDto = Wire<MemberDetail>
export type ApplicationPaymentDto = Wire<ApplicationPaymentView>

/** One row of `GET /api/members` (base columns only). */
export interface MemberRow {
  id: string
  email: string
  status: string
  firstName: string
  namePrefix: string | null
  lastName: string
  displayName: string
  studentNumber: string | null
  institution: string | null
  phone: string | null
  joinedAt: string | null
  createdAt: string
  deletedAt: string | null
}

/** Cache keys, rooted at the tenant like every other key. */
export const memberKeys = {
  all: (tenantId: string) => queryKeys.members.all(tenantId),
  list: (tenantId: string, params: object) =>
    [...queryKeys.members.all(tenantId), "admin", "list", params] as const,
  count: (tenantId: string, params: object) =>
    [...queryKeys.members.all(tenantId), "admin", "count", params] as const,
  detail: (tenantId: string, id: string) =>
    [...queryKeys.members.all(tenantId), "admin", "detail", id] as const,
  sub: (tenantId: string, id: string, what: string) =>
    [...queryKeys.members.all(tenantId), "admin", "detail", id, what] as const,
  savedFilters: (tenantId: string) =>
    [...queryKeys.members.all(tenantId), "admin", "saved-filters"] as const,
  tiers: (tenantId: string) =>
    [...queryKeys.members.all(tenantId), "admin", "tiers"] as const,
  resignations: (tenantId: string, status: string) =>
    [
      ...queryKeys.members.all(tenantId),
      "admin",
      "resignations",
      status,
    ] as const,
}

function useInvalidateMembers() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({ queryKey: memberKeys.all(tenantId) })
}

// --- List ---------------------------------------------------------------------

export interface ListParams {
  filter: MemberFilter | undefined
  asOf: string | undefined
  trashed?: boolean
  pageSize?: number
}

export function useMemberList(params: ListParams, enabled = true) {
  const { tenantId } = useTenant()
  const { filter, asOf, trashed, pageSize = 25 } = params
  return useInfiniteQuery({
    queryKey: memberKeys.list(tenantId, params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<MemberRow>>("/members", {
        query: {
          limit: pageSize,
          cursor: pageParam,
          filter: filter ? JSON.stringify(filter) : undefined,
          as_of: asOf,
          trashed: trashed ? true : undefined,
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  })
}

/** Live count of everyone the filter matches (not just the loaded pages). */
export function useFilterCount(
  filter: MemberFilter | undefined,
  asOf?: string
) {
  const { tenantId } = useTenant()
  const definition = filter ?? { and: [] }
  return useQuery({
    queryKey: memberKeys.count(tenantId, { definition, asOf }),
    queryFn: ({ signal }) =>
      api.post<{ count: number }>(
        "/saved-filters/preview",
        { definition, ...(asOf ? { asOf } : {}) },
        { signal }
      ),
    select: (data) => data.count,
    placeholderData: (previous) => previous,
    staleTime: 15_000,
  })
}

// --- Pickers --------------------------------------------------------------------

export interface GroupItem {
  id: string
  kind: "GROUP" | "TAG"
  name: string
  slug: string
  color: string | null
  description: string | null
}
export interface CommitteeItem {
  id: string
  name: string
  slug: string
  description: string | null
  email: string | null
  archivedAt: string | null
}
export interface TierItem {
  id: string
  name: string
}

export function useGroupOptions(enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.structure.groups(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<GroupItem>>("/groups", {
          query: { limit: 100 },
          signal,
        })
      ).items,
    enabled,
    staleTime: 60_000,
  })
}

export function useCommitteeOptions(enabled = true) {
  const { tenantId } = useTenant()
  const on = useModule("committees")
  return useQuery({
    queryKey: queryKeys.structure.committees(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<CommitteeItem>>("/committees", {
          query: { limit: 100 },
          signal,
        })
      ).items,
    enabled: enabled && on,
    staleTime: 60_000,
  })
}

/**
 * Tiers: the full list needs `memberships:manage`; everyone else gets the
 * self-serve tiers from the public bootstrap. Both are `{ id, name }` here.
 */
export function useTierOptions(canManage: boolean) {
  const { tenantId, signupTiers } = useTenant()
  return useQuery({
    queryKey: memberKeys.tiers(tenantId),
    queryFn: async ({ signal }): Promise<TierItem[]> => {
      if (!canManage)
        return signupTiers.map((tier) => ({ id: tier.id, name: tier.name }))
      const page = await api.get<Page<TierItem>>("/tiers", {
        query: { limit: 100 },
        signal,
      })
      return page.items
    },
    staleTime: 60_000,
  })
}

// --- Saved filters ----------------------------------------------------------------

export function useSavedFilters() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: memberKeys.savedFilters(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<{ items: SavedFilterView[] }>("/saved-filters", {
          signal,
        })
      ).items,
  })
}

export function useSaveFilter() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: memberKeys.savedFilters(tenantId),
    })
  return {
    create: useMutation({
      mutationFn: (body: {
        name: string
        description?: string | null
        definition: MemberFilter
        shared: boolean
      }) => api.post<SavedFilterView>("/saved-filters", body),
      onSuccess: refresh,
      onError: toastError,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        ...body
      }: {
        id: string
        name?: string
        description?: string | null
        definition?: MemberFilter
        shared?: boolean
      }) => api.patch<SavedFilterView>(`/saved-filters/${id}`, body),
      onSuccess: refresh,
      onError: toastError,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/saved-filters/${id}`),
      onSuccess: refresh,
      onError: toastError,
    }),
  }
}

// --- One member -----------------------------------------------------------------

export function useMember(id: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: memberKeys.detail(tenantId, id),
    queryFn: ({ signal }) =>
      api.get<MemberDetailDto>(`/members/${id}`, { signal }),
  })
}

export interface StatusChange {
  id: string
  fromStatus: string | null
  toStatus: string
  effectiveAt: string
  changedBy: string | null
  changedByLabel: string | null
  reason: string | null
}
export interface MemberNote {
  id: string
  authorId: string | null
  authorLabel: string
  body: string
  createdAt: string
}
export interface Verification {
  id: string
  provider: string
  status: string
  evidence: unknown
  failureReason: string | null
  checkedAt: string | null
  expiresAt: string | null
  createdAt: string
}

function useSub<T>(id: string, what: string, path: string, enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: memberKeys.sub(tenantId, id, what),
    queryFn: ({ signal }) => api.get<T>(`/members/${id}${path}`, { signal }),
    enabled,
  })
}

export const useStatusHistory = (id: string, enabled: boolean) =>
  useSub<{ items: StatusChange[] }>(id, "history", "/status-history", enabled)
export const useNotes = (id: string, enabled: boolean) =>
  useSub<{ items: MemberNote[] }>(id, "notes", "/notes", enabled)
export const useConsents = (id: string, enabled: boolean) =>
  useSub<ConsentOverview>(id, "consents", "/consents", enabled)
export const useVerifications = (id: string, enabled: boolean) =>
  useSub<{ items: Verification[] }>(
    id,
    "verifications",
    "/verifications",
    enabled
  )

export function useMemberMutations(id: string) {
  const invalidate = useInvalidateMembers()
  const opts = { onSuccess: invalidate, onError: toastError }
  return {
    update: useMutation({
      mutationFn: (body: Record<string, unknown>) =>
        api.patch<MemberDetailDto>(`/members/${id}`, body),
      onSuccess: invalidate,
    }),
    addNote: useMutation({
      mutationFn: (body: string) => api.post(`/members/${id}/notes`, { body }),
      ...opts,
    }),
    deleteNote: useMutation({
      mutationFn: (noteId: string) =>
        api.delete(`/members/${id}/notes/${noteId}`),
      ...opts,
    }),
    trash: useMutation({
      mutationFn: (reason?: string) =>
        api.post(`/members/${id}/trash`, reason ? { reason } : {}),
      ...opts,
    }),
    restore: useMutation({
      mutationFn: () => api.post(`/members/${id}/restore`),
      ...opts,
    }),
    anonymise: useMutation({
      mutationFn: () => api.delete(`/members/${id}`),
      ...opts,
    }),
    startMembership: useMutation({
      mutationFn: (body: {
        tierId: string
        startsAt?: string
        openCharge: boolean
      }) => api.post(`/members/${id}/memberships`, body),
      onSuccess: invalidate,
    }),
    verify: useMutation({
      mutationFn: () => api.post(`/members/${id}/verifications`),
      ...opts,
    }),
  }
}

/** Mutations that act on a member id chosen at call time (lists, queues). */
export function useMemberActions() {
  const invalidate = useInvalidateMembers()
  return {
    restore: useMutation({
      mutationFn: (id: string) => api.post(`/members/${id}/restore`),
      onSuccess: invalidate,
      onError: toastError,
    }),
    decide: useMutation({
      mutationFn: (input: {
        id: string
        decision: "APPROVED" | "REJECTED"
        reason?: string
        tierId?: string
      }) => {
        const { id, ...body } = input
        return api.post(`/members/${id}/decision`, body)
      },
      onSuccess: invalidate,
      onError: toastError,
    }),
    /** Spam clean-up: silent reject or trash, no email to the applicant. */
    dismiss: useMutation({
      mutationFn: (body: { ids: string[]; action: "REJECT" | "DELETE" }) =>
        api.post<{ dismissed: number; skipped: number }>(
          "/members/applications/dismiss",
          body
        ),
      onSuccess: invalidate,
      onError: toastError,
    }),
    create: useMutation({
      mutationFn: (body: Record<string, unknown>) =>
        api.post<{ id: string }>("/members", body),
      onSuccess: invalidate,
    }),
  }
}

/** What applicants paid on the form (iDEAL), for the approval queue; also unrefunded rejections. */
export function useApplicationPayments(enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [
      ...queryKeys.members.all(tenantId),
      "admin",
      "application-payments",
    ],
    queryFn: ({ signal }) =>
      api.get<{ items: ApplicationPaymentDto[] }>(
        "/members/application-payments",
        { signal }
      ),
    select: (data) => data.items,
    enabled,
  })
}

export function useRefundApplicationPayment() {
  const invalidate = useInvalidateMembers()
  return useMutation({
    mutationFn: (input: { memberId: string; manual: boolean }) =>
      api.post(`/members/${input.memberId}/application-payment/refund`, {
        manual: input.manual,
      }),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export function useBulk() {
  const invalidate = useInvalidateMembers()
  return useMutation({
    mutationFn: (request: Omit<BulkRequest, "dryRun"> & { dryRun: boolean }) =>
      api.post<BulkResult>("/members/bulk", request),
    onSuccess: (result) => {
      if (!result.dryRun) void invalidate()
    },
  })
}

// --- Resignations -------------------------------------------------------------------

export function useResignations(status: ResignationStatus | "ALL") {
  const { tenantId } = useTenant()
  const enabled = useModule("resignations")
  return useInfiniteQuery({
    enabled,
    queryKey: memberKeys.resignations(tenantId, status),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<ResignationView>>("/resignations", {
        query: {
          limit: 25,
          cursor: pageParam,
          status: status === "ALL" ? undefined : status,
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

export function useDecideResignation() {
  const invalidate = useInvalidateMembers()
  return useMutation({
    mutationFn: (input: {
      id: string
      decision: "APPROVED" | "REJECTED"
      effectiveAt?: string
      note?: string
    }) => {
      const { id, ...body } = input
      return api.post(`/resignations/${id}/decision`, body)
    },
    onSuccess: invalidate,
    onError: toastError,
  })
}

// --- Member search (pickers) ---------------------------------------------------------

export function useMemberPicker(q: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members_search(tenantId, `admin:${q}`),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<MemberRow>>("/members", {
          query: { q, limit: 8 },
          signal,
        })
      ).items,
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  })
}
