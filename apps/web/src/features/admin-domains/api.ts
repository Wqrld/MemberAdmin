import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type {
  AddCustomDomainInput,
  TenantDomainList,
  TenantDomainView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"

/** Poll while a domain waits for DNS: the worker may verify it between visits. */
const PENDING_REFETCH_MS = 30_000

export function useDomains() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.settings.domains(tenantId),
    queryFn: ({ signal }) =>
      api.get<TenantDomainList>("/tenant/domains", { signal }),
    refetchInterval: (query) =>
      query.state.data?.domains.some((d) => d.status === "PENDING")
        ? PENDING_REFETCH_MS
        : false,
  })
}

function useDomainMutation<TInput, TResult = TenantDomainView>(
  run: (input: TInput) => Promise<TResult>
) {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.domains(tenantId),
      }),
  })
}

export const useAddDomain = () =>
  useDomainMutation((input: AddCustomDomainInput) =>
    api.post<TenantDomainView>("/tenant/domains", input)
  )

export const useVerifyDomain = () =>
  useDomainMutation((id: string) =>
    api.post<TenantDomainView>(`/tenant/domains/${id}/verify`)
  )

export const useMakePrimary = () =>
  useDomainMutation((id: string) =>
    api.patch<TenantDomainView>(`/tenant/domains/${id}`, { isPrimary: true })
  )

export const useRemoveDomain = () =>
  useDomainMutation((id: string) => api.delete<void>(`/tenant/domains/${id}`))
