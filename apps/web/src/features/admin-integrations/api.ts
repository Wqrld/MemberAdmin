import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  ApiKeyView,
  CreateApiKeyInput,
  CreatedApiKey,
  CreateWebhookEndpointInput,
  Page,
  UpdateWebhookEndpointInput,
  WebhookDeliveryView,
  WebhookEndpointView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"

export type DeliveryStatus = WebhookDeliveryView["status"]

function useInvalidate(scope: "api-keys" | "webhooks") {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      queryKey:
        queryKeys.integrations[scope === "api-keys" ? "apiKeys" : "webhooks"](
          tenantId
        ),
    })
}

// --- API keys ----------------------------------------------------------------

export function useApiKeys(includeRevoked: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.integrations.apiKeys(tenantId), { includeRevoked }],
    queryFn: ({ signal }) =>
      api.get<Page<ApiKeyView>>("/api-keys", {
        signal,
        query: { limit: 100, includeRevoked },
      }),
  })
}

export function useCreateApiKey() {
  const invalidate = useInvalidate("api-keys")
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) =>
      api.post<CreatedApiKey>("/api-keys", input),
    onSuccess: () => void invalidate(),
  })
}

export function useRevokeApiKey() {
  const invalidate = useInvalidate("api-keys")
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/api-keys/${id}`),
    onSuccess: () => void invalidate(),
  })
}

export interface Named {
  id: string
  name: string
}

/** Needs `roles:manage`; callers pass `enabled` from the session. */
export function useRoleOptions(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.structure.roles(tenantId),
    enabled,
    queryFn: async ({ signal }) =>
      (await api.get<Page<Named>>("/roles", { query: { limit: 100 }, signal }))
        .items,
  })
}

/** Needs `members:read`; callers pass `enabled` from the session. */
export function useTierNames(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.integrations.apiKeys(tenantId), "tiers"],
    enabled,
    queryFn: async ({ signal }) =>
      (await api.get<Page<Named>>("/tiers", { query: { limit: 100 }, signal }))
        .items,
  })
}

// --- Webhooks ----------------------------------------------------------------

export function useWebhookEndpoints() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.integrations.webhooks(tenantId),
    queryFn: ({ signal }) =>
      api.get<Page<WebhookEndpointView>>("/webhooks", { signal }),
  })
}

export function useCreateWebhook() {
  const invalidate = useInvalidate("webhooks")
  return useMutation({
    mutationFn: (input: CreateWebhookEndpointInput) =>
      api.post<{ id: string; secret: string }>("/webhooks", input),
    onSuccess: () => void invalidate(),
  })
}

export function useUpdateWebhook() {
  const invalidate = useInvalidate("webhooks")
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string
      input: UpdateWebhookEndpointInput
    }) => api.patch<WebhookEndpointView>(`/webhooks/${id}`, input),
    onSuccess: () => void invalidate(),
  })
}

export function useDeleteWebhook() {
  const invalidate = useInvalidate("webhooks")
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/webhooks/${id}`),
    onSuccess: () => void invalidate(),
  })
}

export function useDeliveries(
  endpointId: string,
  filters: { status?: DeliveryStatus; eventType?: string }
) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: [
      ...queryKeys.integrations.webhooks(tenantId),
      "deliveries",
      endpointId,
      filters,
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<WebhookDeliveryView>>(`/webhooks/${endpointId}/deliveries`, {
        signal,
        query: { limit: 25, cursor: pageParam, ...filters },
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

export function useRedeliver(endpointId: string) {
  const invalidate = useInvalidate("webhooks")
  return useMutation({
    mutationFn: (deliveryId: string) =>
      api.post<WebhookDeliveryView>(
        `/webhooks/${endpointId}/deliveries/${deliveryId}/redeliver`
      ),
    onSuccess: () => void invalidate(),
  })
}
