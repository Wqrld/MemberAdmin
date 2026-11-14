import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import type {
  CampaignComposerInfo,
  CampaignDetail,
  CampaignMessageView,
  CampaignPreview,
  CampaignPreviewInput,
  CampaignSendResult,
  CampaignView,
  CreateCampaignInput,
  EmailTemplatePreview,
  EmailTemplateView,
  MergeVariable,
  Page,
  PutEmailTemplateInput,
  SuppressionView,
  UpdateCampaignInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"

export type Campaign = CampaignView
export type CampaignFull = CampaignDetail
export type Suppression = SuppressionView
export type EmailTemplate = EmailTemplateView
export type { CampaignPreview, CampaignSendResult }

export const CAMPAIGN_STATUSES = [
  "DRAFT",
  "SCHEDULED",
  "SENDING",
  "SENT",
  "FAILED",
] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

/** Everything the board can still edit; SENDING and SENT are frozen by the API. */
export const EDITABLE_STATUSES = ["DRAFT", "SCHEDULED", "FAILED"]

const ek = (tenantId: string, ...rest: unknown[]) =>
  ["t", tenantId, "email", ...rest] as const

function useRefresh() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: ek(tenantId) })
}

// --- Campaigns ------------------------------------------------------------------

export function useCampaigns(status: CampaignStatus | undefined) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: ek(tenantId, "campaigns", status ?? "all"),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<Campaign>>("/campaigns", {
        query: { limit: 25, cursor: pageParam, status },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // A SENDING campaign finishes on its own.
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) =>
        page.items.some((item) => item.status === "SENDING")
      )
        ? 5000
        : false,
  })
}

export function useCampaign(id: string | undefined) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "campaign", id),
    queryFn: ({ signal }) =>
      api.get<CampaignFull>(`/campaigns/${id}`, { signal }),
    enabled: !!id,
    // Delivery counts move while it is sending.
    refetchInterval: (query) =>
      query.state.data?.status === "SENDING" ? 4000 : false,
  })
}

/** Merge variables plus the composer defaults (reply-to, attachment limit). */
export function useComposerInfo() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "composer-info"),
    queryFn: ({ signal }) =>
      api.get<CampaignComposerInfo>("/campaigns/variables", { signal }),
    staleTime: 300_000,
  })
}

export function useCampaignVariables() {
  const info = useComposerInfo()
  return { ...info, data: info.data?.items as MergeVariable[] | undefined }
}

export type CampaignMessage = CampaignMessageView

export function useCampaignMessages(
  id: string,
  params: { status?: string; q?: string },
  live: boolean
) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: ek(tenantId, "campaign", id, "messages", params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<CampaignMessage>>(`/campaigns/${id}/messages`, {
        query: { limit: 50, cursor: pageParam, ...params },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: live ? 5000 : false,
  })
}

export function useCampaignMutations() {
  const refresh = useRefresh()
  return {
    create: useMutation({
      mutationFn: (body: CreateCampaignInput | Record<string, unknown>) =>
        api.post<Campaign>("/campaigns", body),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        ...body
      }: { id: string } & (UpdateCampaignInput | Record<string, unknown>)) =>
        api.patch<Campaign>(`/campaigns/${id}`, body),
      onSuccess: refresh,
    }),
    send: useMutation({
      mutationFn: (id: string) =>
        api.post<CampaignSendResult>(`/campaigns/${id}/send`),
      onSuccess: refresh,
    }),
    schedule: useMutation({
      mutationFn: ({ id, scheduledAt }: { id: string; scheduledAt: string }) =>
        api.post<Campaign>(`/campaigns/${id}/schedule`, { scheduledAt }),
      onSuccess: refresh,
    }),
    unschedule: useMutation({
      mutationFn: (id: string) =>
        api.post<Campaign>(`/campaigns/${id}/unschedule`),
      onSuccess: refresh,
    }),
    duplicate: useMutation({
      mutationFn: (id: string) =>
        api.post<Campaign>(`/campaigns/${id}/duplicate`),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/campaigns/${id}`),
      onSuccess: refresh,
    }),
    test: useMutation({
      mutationFn: ({ id, emails }: { id: string; emails?: string[] }) =>
        api.post<{ sentTo: string[] }>(
          `/campaigns/${id}/test`,
          emails ? { emails } : {}
        ),
    }),
  }
}

export function usePreviewCampaign() {
  return useMutation({
    mutationFn: (body: CampaignPreviewInput | Record<string, unknown>) =>
      api.post<CampaignPreview>("/campaigns/preview", body),
  })
}

// --- Suppressions ---------------------------------------------------------------

export function useSuppressions(params: { reason?: string; q?: string }) {
  const { tenantId } = useTenant()
  return useInfiniteQuery({
    queryKey: ek(tenantId, "suppressions", params),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      api.get<Page<Suppression>>("/email/suppressions", {
        query: { limit: 25, cursor: pageParam, ...params },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

export function useSuppressionMutations() {
  const refresh = useRefresh()
  return {
    add: useMutation({
      mutationFn: (body: { email: string; detail?: string }) =>
        api.post("/email/suppressions", body),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api.delete(`/email/suppressions/${id}`),
      onSuccess: refresh,
      onError: toastError,
    }),
  }
}

// --- System email templates -----------------------------------------------------

export function useEmailTemplates() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ek(tenantId, "templates"),
    queryFn: ({ signal }) =>
      api
        .get<{ items: EmailTemplate[] }>("/settings/email-templates", {
          signal,
        })
        .then((r) => r.items),
  })
}

export function useTemplateMutations() {
  const refresh = useRefresh()
  return {
    put: useMutation({
      mutationFn: ({ key, ...body }: { key: string } & PutEmailTemplateInput) =>
        api.put(`/settings/email-templates/${key}`, body),
      onSuccess: refresh,
    }),
    reset: useMutation({
      mutationFn: ({ key, locale }: { key: string; locale?: "en" | "nl" }) =>
        api.delete(`/settings/email-templates/${key}`, {
          query: { locale },
        }),
      onSuccess: refresh,
      onError: toastError,
    }),
    preview: useMutation({
      mutationFn: ({
        key,
        ...body
      }: {
        key: string
        locale: "en" | "nl"
        subject?: string
        heading?: string | null
        bodyHtml?: string
      }) =>
        api.post<EmailTemplatePreview>(
          `/settings/email-templates/${key}/preview`,
          body
        ),
    }),
  }
}
