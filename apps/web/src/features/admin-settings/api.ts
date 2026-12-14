import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import type {
  AttentionCounts,
  AuditEntry,
  CreateCustomFieldInput,
  CreateSignupFormInput,
  FieldPolicyView,
  ModulesView,
  PrivacyModeView,
  Page,
  SetupStatus,
  SetupStepKey,
  SignupFormView,
  TenantBootstrap,
  TenantSettingsView,
  UpdateBrandingInput,
  UpdateCustomFieldInput,
  UpdateFieldPolicyInput,
  UpdateModulesInput,
  UpdatePrivacyModeInput,
  UpdateSignupFormInput,
  UpdateTenantSettingsInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { bootstrapQuery } from "@/features/auth/session"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { applyBranding } from "@/lib/theme"

// --- Settings ----------------------------------------------------------------

export function useSettings() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.settings.view(tenantId),
    queryFn: ({ signal }) =>
      api.get<TenantSettingsView>("/settings", { signal }),
  })
}

/** Merge into the cached bootstrap: the endpoint is browser-cached for a minute, so a refetch would show stale data. */
function patchBootstrap(
  queryClient: QueryClient,
  patch: (current: TenantBootstrap) => TenantBootstrap
) {
  const current = queryClient.getQueryData<TenantBootstrap>(
    bootstrapQuery.queryKey
  )
  if (current) queryClient.setQueryData(bootstrapQuery.queryKey, patch(current))
}

export function useUpdateSettings() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: UpdateTenantSettingsInput) =>
      api.patch<void>("/settings", values),
    onSuccess: (_data, values) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.settings.view(tenantId),
      })
      patchBootstrap(queryClient, (current) => ({
        ...current,
        ...(values.name !== undefined ? { name: values.name } : {}),
        ...(values.locale !== undefined ? { locale: values.locale } : {}),
        ...(values.timezone !== undefined ? { timezone: values.timezone } : {}),
        ...(values.requiresApproval !== undefined
          ? { requiresApproval: values.requiresApproval }
          : {}),
        ...(values.passwordLoginEnabled !== undefined
          ? {
              features: {
                ...current.features,
                passwordLogin: values.passwordLoginEnabled,
              },
            }
          : {}),
      }))
    },
  })
}

/** Which personal details the association asks for, with how many members hold a value per field. */
export function useMemberFieldPolicy() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.settings.view(tenantId), "member-fields"],
    queryFn: ({ signal }) =>
      api.get<FieldPolicyView>("/settings/member-fields", { signal }),
  })
}

export function useUpdateMemberFieldPolicy() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateFieldPolicyInput) =>
      api.put<FieldPolicyView>("/settings/member-fields", input),
    onSuccess: (view) => {
      queryClient.setQueryData(
        [...queryKeys.settings.view(tenantId), "member-fields"],
        view
      )
      // Sign-up, profile and member screens render from the bootstrap copy.
      patchBootstrap(queryClient, (current) => ({
        ...current,
        memberFields: view.fields,
      }))
    },
    onError: toastError,
  })
}

export interface BrandingChange {
  input: UpdateBrandingInput
  /** What the page will look like: the new URLs for any uploaded images. */
  result: TenantBootstrap["branding"]
}

export function useUpdateBranding() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ input }: BrandingChange) =>
      api.patch<void>("/settings/branding", input),
    onSuccess: (_data, { result }) => {
      patchBootstrap(queryClient, (current) => ({
        ...current,
        branding: result,
      }))
      applyBranding(result)
    },
  })
}

// --- Sign-up forms -----------------------------------------------------------

export function useSignupForms() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.signupForms.admin(tenantId),
    queryFn: ({ signal }) =>
      api.get<{ items: SignupFormView[]; creditorReady: boolean }>(
        "/signup-forms",
        { signal }
      ),
  })
}

function useSignupFormInvalidation() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.signupForms.admin(tenantId),
    })
}

export function useCreateSignupForm() {
  const invalidate = useSignupFormInvalidation()
  return useMutation({
    mutationFn: (input: CreateSignupFormInput) =>
      api.post<SignupFormView>("/signup-forms", input),
    onSuccess: invalidate,
  })
}

export function useUpdateSignupForm() {
  const invalidate = useSignupFormInvalidation()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateSignupFormInput }) =>
      api.patch<SignupFormView>(`/signup-forms/${id}`, input),
    onSuccess: invalidate,
  })
}

export function useDeleteSignupForm() {
  const invalidate = useSignupFormInvalidation()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/signup-forms/${id}`),
    onSuccess: invalidate,
    onError: toastError,
  })
}

// --- Custom fields -----------------------------------------------------------

export interface CustomFieldRecord {
  id: string
  key: string
  label: string
  type: string
  options: string[]
  required: boolean
  onSignupForm: boolean
  memberEditable: boolean
  position: number
  archivedAt: string | null
}

export function useCustomFields() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.settings.customFields(tenantId),
    queryFn: ({ signal }) =>
      api.get<Page<CustomFieldRecord>>("/custom-fields", {
        signal,
        query: { limit: 100 },
      }),
  })
}

function useCustomFieldInvalidation() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.settings.customFields(tenantId),
      }),
      // Definitions also reach the public bootstrap (signup form, profile).
      queryClient.invalidateQueries({ queryKey: bootstrapQuery.queryKey }),
    ])
}

export function useCreateCustomField() {
  const invalidate = useCustomFieldInvalidation()
  return useMutation({
    mutationFn: (input: CreateCustomFieldInput) =>
      api.post<CustomFieldRecord>("/custom-fields", input),
    onSuccess: invalidate,
  })
}

export function useUpdateCustomField() {
  const invalidate = useCustomFieldInvalidation()
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string
      input: UpdateCustomFieldInput
    }) => api.patch<CustomFieldRecord>(`/custom-fields/${id}`, input),
    onSuccess: invalidate,
  })
}

export function useArchiveCustomField() {
  const invalidate = useCustomFieldInvalidation()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/custom-fields/${id}`),
    onSuccess: invalidate,
    onError: toastError,
  })
}

// --- Overview ----------------------------------------------------------------

/** `GET /api/admin/attention`: keys are present only for queues the caller may act on. */
export function useAttention() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.admin.attention(tenantId),
    queryFn: ({ signal }) =>
      api.get<AttentionCounts>("/admin/attention", { signal }),
    refetchOnWindowFocus: true,
  })
}

export function useRecentAudit(enabled: boolean) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ["t", tenantId, "admin", "recent-audit"] as const,
    enabled,
    queryFn: ({ signal }) =>
      api.get<Page<AuditEntry>>("/audit", { signal, query: { limit: 5 } }),
  })
}

// --- Setup checklist ---------------------------------------------------------

/** `GET /api/admin/setup-status`: derived server-side; always refetched on mount so finished steps tick. */
export function useSetupStatus(enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.admin.setup(tenantId),
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: ({ signal }) =>
      api.get<SetupStatus>("/admin/setup-status", { signal }),
  })
}

function useSetupMutation<V>(fn: (values: V) => Promise<SetupStatus>) {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (status) =>
      queryClient.setQueryData(queryKeys.admin.setup(tenantId), status),
    onError: toastError,
  })
}

export function useSetSetupHidden() {
  return useSetupMutation((hidden: boolean) =>
    api.patch<SetupStatus>("/admin/setup", { hidden })
  )
}

export function useDismissSetupStep() {
  return useSetupMutation(
    ({ key, dismissed }: { key: SetupStepKey; dismissed: boolean }) =>
      dismissed
        ? api.put<SetupStatus>(`/admin/setup/steps/${key}/dismissed`, {})
        : api.delete<SetupStatus>(`/admin/setup/steps/${key}/dismissed`)
  )
}

export function useSendSetupTestEmail() {
  return useSetupMutation(() =>
    api.post<SetupStatus>("/admin/setup/test-email", {})
  )
}

/** Optional modules the association switched on (contracts `modules.ts`). */
export function useModulesView() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.settings.view(tenantId), "modules"],
    queryFn: ({ signal }) =>
      api.get<ModulesView>("/settings/modules", { signal }),
  })
}

export function useUpdateModules() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdateModulesInput) =>
      api.put<ModulesView>("/settings/modules", input),
    onSuccess: (view) => {
      queryClient.setQueryData(
        [...queryKeys.settings.view(tenantId), "modules"],
        view
      )
      // Navigation, routes and pages read the bootstrap copy: they follow at once.
      patchBootstrap(queryClient, (current) => ({
        ...current,
        modules: view.modules,
      }))
    },
    onError: toastError,
  })
}

// --- Privacy mode (docs/privacy-mode.md) ---------------------------------------

export function usePrivacyMode() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: [...queryKeys.settings.view(tenantId), "privacy"],
    queryFn: ({ signal }) =>
      api.get<PrivacyModeView>("/settings/privacy", { signal }),
  })
}

export function useUpdatePrivacyMode() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: UpdatePrivacyModeInput) =>
      api.put<PrivacyModeView>("/settings/privacy", input),
    onSuccess: (view) => {
      queryClient.setQueryData(
        [...queryKeys.settings.view(tenantId), "privacy"],
        view
      )
      // The sign-up form and member pages read the bootstrap copy.
      patchBootstrap(queryClient, (current) => ({
        ...current,
        privacy: { mode: view.enabled, strictConsent: view.strictConsent },
      }))
    },
    onError: toastError,
  })
}
