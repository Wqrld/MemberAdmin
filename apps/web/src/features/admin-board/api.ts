import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  AuditEntry,
  CreateHandoverInput,
  CreateInviteInput,
  CreateRoleInput,
  DpaStatus,
  ExportJobView,
  HandoverView,
  InviteView,
  Page,
  Permission,
  SignDpaInput,
  UpdateRoleInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"

export interface RoleItem {
  id: string
  key: string
  name: string
  description: string | null
  permissions: Permission[]
  isSystem: boolean
  isDefault: boolean
  createdAt: string
}

const bk = (tenantId: string, ...rest: unknown[]) =>
  ["t", tenantId, "board", ...rest] as const

function useRefresh() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: bk(tenantId) })
}

// --- Roles ------------------------------------------------------------------------

export function useRoleList() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.structure.roles(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<RoleItem>>("/roles", {
          query: { limit: 100 },
          signal,
        })
      ).items,
  })
}

export function useRoleMutations() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const refresh = () => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.structure.roles(tenantId),
    })
    // Permissions of the signed-in member may have changed with their role.
    void queryClient.invalidateQueries({ queryKey: queryKeys.me(tenantId) })
  }
  return {
    create: useMutation({
      mutationFn: (body: CreateRoleInput | Record<string, unknown>) =>
        api.post<RoleItem>("/roles", body),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        ...body
      }: { id: string } & (UpdateRoleInput | Record<string, unknown>)) =>
        api.patch<RoleItem>(`/roles/${id}`, body),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/roles/${id}`),
      onSuccess: refresh,
      onError: toastError,
    }),
  }
}

/** Assigning or removing one role on one member: the API takes the full role list. */
export function useMemberRoleChange() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({
      memberId,
      roleId,
      grant,
    }: {
      memberId: string
      roleId: string
      grant: boolean
    }) => {
      const detail = await api.get<{ roleIds: string[] }>(
        `/members/${memberId}`
      )
      const current = new Set(detail.roleIds)
      if (grant) current.add(roleId)
      else current.delete(roleId)
      return api.patch(`/members/${memberId}`, { roleIds: [...current] })
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.members.all(tenantId),
      }),
    onError: toastError,
  })
}

// --- Invites and handovers --------------------------------------------------------

export function useInvites(status: string | undefined) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: bk(tenantId, "invites", status ?? "all"),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<InviteView>>("/invites", {
        query: { limit: 25, cursor: pageParam, status },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

export function useInviteMutations() {
  const refresh = useRefresh()
  return {
    create: useMutation({
      mutationFn: (body: CreateInviteInput | Record<string, unknown>) =>
        api.post<InviteView>("/invites", body),
      onSuccess: refresh,
    }),
    revoke: useMutation({
      mutationFn: (id: string) => api.delete(`/invites/${id}`),
      onSuccess: refresh,
      onError: toastError,
    }),
  }
}

export function useHandovers() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: bk(tenantId, "handovers"),
    queryFn: async ({ signal }) =>
      (await api.get<{ items: HandoverView[] }>("/handovers", { signal }))
        .items,
  })
}

export function useHandoverMutations() {
  const refresh = useRefresh()
  return {
    create: useMutation({
      mutationFn: (body: CreateHandoverInput | Record<string, unknown>) =>
        api.post<HandoverView>("/handovers", body),
      onSuccess: refresh,
    }),
    complete: useMutation({
      mutationFn: (id: string) =>
        api.post<HandoverView>(`/handovers/${id}/complete`),
      onSuccess: refresh,
    }),
    cancel: useMutation({
      mutationFn: (id: string) =>
        api.post<HandoverView>(`/handovers/${id}/cancel`),
      onSuccess: refresh,
    }),
  }
}

// --- Audit ------------------------------------------------------------------------

export interface AuditFilters {
  action?: string
  entityType?: string
  entityId?: string
  actorId?: string
  from?: string
  to?: string
}

export function useAudit(filters: AuditFilters) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: bk(tenantId, "audit", filters),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<AuditEntry>>("/audit", {
        query: { limit: 50, cursor: pageParam, ...filters },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

// --- Exports ----------------------------------------------------------------------

export function useExports() {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: bk(tenantId, "exports"),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<ExportJobView>>("/exports", {
        query: { limit: 25, cursor: pageParam },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // Poll while anything is still being built.
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.items.some(
          (job) => job.status === "PENDING" || job.status === "RUNNING"
        )
      )
        ? 2500
        : false,
  })
}

export function useCreateExport() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (body: { kind: string; params?: Record<string, unknown> }) =>
      api.post<ExportJobView>("/exports", { params: {}, ...body }),
    onSuccess: refresh,
    onError: toastError,
  })
}

// --- DPA --------------------------------------------------------------------------

export function useDpa(locale: "en" | "nl") {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: bk(tenantId, "dpa", locale),
    queryFn: ({ signal }) =>
      api.get<DpaStatus>("/settings/dpa", { query: { locale }, signal }),
  })
}

export function useSignDpa() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (body: SignDpaInput) => api.post("/settings/dpa/sign", body),
    onSuccess: refresh,
  })
}
