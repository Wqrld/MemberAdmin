import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type {
  CreateSponsorInput,
  Page,
  SponsorView,
  UpdateSponsorInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { bootstrapQuery } from "@/features/auth/session"
import { api } from "@/lib/api-client"

const sponsorKey = (tenantId: string) => ["t", tenantId, "sponsors"] as const

export function useSponsors() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: sponsorKey(tenantId),
    queryFn: async ({ signal }) =>
      (
        await api.get<Page<SponsorView>>("/sponsors", {
          query: { limit: 100 },
          signal,
        })
      ).items,
  })
}

/**
 * Members see sponsors through the tenant bootstrap, so every change refetches
 * it (the endpoint answers `no-cache`, so this is a cheap revalidation).
 */
function useRefresh() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: sponsorKey(tenantId) }),
      queryClient.invalidateQueries({ queryKey: bootstrapQuery.queryKey }),
    ])
}

type SponsorBody = Omit<CreateSponsorInput, "startsAt" | "endsAt"> & {
  startsAt: string | null
  endsAt: string | null
}

export function useSponsorMutations() {
  const onSuccess = useRefresh()
  return {
    create: useMutation({
      mutationFn: (body: SponsorBody) =>
        api.post<SponsorView>("/sponsors", body),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        ...body
      }: { id: string } & Omit<UpdateSponsorInput, "startsAt" | "endsAt"> & {
          startsAt?: string | null
          endsAt?: string | null
        }) => api.patch<SponsorView>(`/sponsors/${id}`, body),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/sponsors/${id}`),
      onSuccess,
    }),
  }
}

/** Best effort: an upload the user abandoned must not linger in storage. */
export function discardUpload(fileId: string): void {
  void api.delete(`/files/${fileId}`).catch(() => undefined)
}
