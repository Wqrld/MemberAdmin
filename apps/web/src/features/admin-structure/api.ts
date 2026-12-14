import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type { Page } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import type { CommitteeItem, GroupItem } from "@/features/admin-members/api"

export type { CommitteeItem, GroupItem }

export interface GroupMemberRow {
  memberId: string
  displayName: string
  startedAt: string
  endedAt: string | null
}
export interface CommitteeSeat {
  memberId: string
  role: "CHAIR" | "SECRETARY" | "TREASURER" | "MEMBER"
  startedAt: string
  endedAt: string | null
  firstName: string
  lastName: string
}
export interface CommitteeDetail extends CommitteeItem {
  members: CommitteeSeat[]
  /** Privacy mode: the roster is for the board and the committee itself. */
  membersHidden?: boolean
  memberCount?: number
}

export function useGroupList() {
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
  })
}

function useRefresh() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: ["t", tenantId] })
}

export function useGroupMutations() {
  const refresh = useRefresh()
  const opts = { onSuccess: refresh }
  return {
    create: useMutation({
      mutationFn: (body: Record<string, unknown>) =>
        api.post<GroupItem>("/groups", body),
      ...opts,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
        api.patch<GroupItem>(`/groups/${id}`, body),
      ...opts,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/groups/${id}`),
      ...opts,
      onError: toastError,
    }),
  }
}

export function useGroupMembers(
  groupId: string | undefined,
  includeEnded: boolean
) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: ["t", tenantId, "groups", "members", groupId, includeEnded],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<GroupMemberRow>>(`/groups/${groupId}/members`, {
        query: {
          limit: 50,
          cursor: pageParam,
          includeEnded: includeEnded ? true : undefined,
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: !!groupId,
  })
}

export function useGroupMemberMutations(groupId: string) {
  const refresh = useRefresh()
  const opts = { onSuccess: refresh, onError: toastError }
  return {
    add: useMutation({
      mutationFn: (body: {
        memberId: string
        startedAt?: string
        endedAt?: string | null
      }) => api.post(`/groups/${groupId}/members`, body),
      ...opts,
    }),
    end: useMutation({
      mutationFn: (input: { memberId: string; endedAt: string }) =>
        api.patch(`/groups/${groupId}/members/${input.memberId}`, {
          endedAt: input.endedAt,
        }),
      ...opts,
    }),
    remove: useMutation({
      mutationFn: (memberId: string) =>
        api.delete(`/groups/${groupId}/members/${memberId}`),
      ...opts,
    }),
  }
}

export function useCommitteeList(includeArchived: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [
      ...queryKeys.structure.committees(tenantId),
      "list",
      includeArchived,
    ],
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<CommitteeItem>>("/committees", {
          query: {
            limit: 100,
            includeArchived: includeArchived ? true : undefined,
          },
          signal,
        })
      ).items,
  })
}

export function useCommittee(id: string) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.structure.committees(tenantId), "detail", id],
    queryFn: ({ signal }) =>
      api.get<CommitteeDetail>(`/committees/${id}`, { signal }),
  })
}

export function useCommitteeMutations() {
  const refresh = useRefresh()
  const opts = { onSuccess: refresh }
  return {
    create: useMutation({
      mutationFn: (body: Record<string, unknown>) =>
        api.post<CommitteeItem>("/committees", body),
      ...opts,
    }),
    update: useMutation({
      mutationFn: ({ id, ...body }: { id: string } & Record<string, unknown>) =>
        api.patch<CommitteeItem>(`/committees/${id}`, body),
      ...opts,
    }),
    archive: useMutation({
      mutationFn: (id: string) => api.delete(`/committees/${id}`),
      ...opts,
      onError: toastError,
    }),
    addMember: useMutation({
      mutationFn: (input: { id: string; memberId: string; role: string }) =>
        api.post(`/committees/${input.id}/members`, {
          memberId: input.memberId,
          role: input.role,
        }),
      ...opts,
      onError: toastError,
    }),
    removeMember: useMutation({
      mutationFn: (input: { id: string; memberId: string }) =>
        api.delete(`/committees/${input.id}/members/${input.memberId}`),
      ...opts,
      onError: toastError,
    }),
  }
}
