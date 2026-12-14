import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type {
  CalendarLinkScope,
  CalendarLinksView,
  CalendarLinkView,
  ConsentOverview,
  ConsentView,
  MemberSelfEditInput,
  NotificationPreferencesInput,
  ResignationView,
  SessionView,
  TotpEnrollment,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"

/** `GET /api/members/me` on the wire: dates are ISO strings. */
export interface OwnDetail {
  id: string
  email: string
  firstName: string
  namePrefix: string | null
  lastName: string
  preferredName: string | null
  pronouns: string | null
  phone: string | null
  dateOfBirth: string | null
  addressLine1: string | null
  addressLine2: string | null
  postalCode: string | null
  city: string | null
  country: string | null
  studentNumber: string | null
  institution: string | null
  emergencyContactName: string | null
  emergencyContactPhone: string | null
  photoConsent: boolean
  locale: string | null
  iban: string | null
  bic: string | null
  accountHolder: string | null
  customFields: Record<string, unknown>
}

export function useOwnDetail() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members.me(tenantId),
    queryFn: ({ signal }) => api.get<OwnDetail>("/members/me", { signal }),
  })
}

export function useUpdateOwnProfile() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    // The body is the validated, normalised output of the contract schema.
    mutationFn: (values: Partial<MemberSelfEditInput>) =>
      api.patch<OwnDetail>("/members/me", values),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.members.me(tenantId),
      }),
  })
}

export function useNotificationPreferences() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.account.notifications(tenantId),
    queryFn: ({ signal }) =>
      api.get<NotificationPreferencesInput>("/me/notifications", { signal }),
  })
}

/** Optimistic: a switch that waits for the network feels broken. Rolls back on failure. */
export function useUpdateNotificationPreferences() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const key = queryKeys.account.notifications(tenantId)
  return useMutation({
    mutationFn: (values: NotificationPreferencesInput) =>
      api.put<NotificationPreferencesInput>("/me/notifications", values),
    onMutate: async (values) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous =
        queryClient.getQueryData<NotificationPreferencesInput>(key)
      queryClient.setQueryData(key, values)
      return { previous }
    },
    onError: (error, _values, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous)
      toastError(error)
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: key }),
  })
}

export function useCalendarLinks() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ["t", tenantId, "account", "calendar-links"] as const,
    queryFn: ({ signal }) =>
      api.get<CalendarLinksView>("/calendar/links", { signal }),
  })
}

export function useResetCalendarLink() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (scope: CalendarLinkScope) =>
      api.post<CalendarLinkView>(`/calendar/links/${scope}/reset`, {}),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["t", tenantId, "account", "calendar-links"],
      }),
    onError: toastError,
  })
}

// --- Security -------------------------------------------------------------------

export function useOwnSessions() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: ["t", tenantId, "account", "sessions"] as const,
    queryFn: async ({ signal }) =>
      (await api.get<{ items: SessionView[] }>("/auth/sessions", { signal }))
        .items,
  })
}

export function useSessionActions() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ["t", tenantId, "account", "sessions"],
    })
  return {
    revoke: useMutation({
      mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`),
      onSuccess: refresh,
      onError: toastError,
    }),
    revokeOthers: useMutation({
      mutationFn: () =>
        api.post<{ revoked: number }>("/auth/sessions/revoke-others"),
      onSuccess: refresh,
      onError: toastError,
    }),
  }
}

/** Other devices are signed out after a password change; this session stays. */
export function useChangePassword() {
  return useMutation({
    mutationFn: (input: { newPassword: string; currentPassword?: string }) =>
      api.post("/auth/password", input),
  })
}

export function useMfa() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const refreshSession = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.me(tenantId) })
  return {
    enroll: useMutation({
      mutationFn: (label?: string) =>
        api.post<TotpEnrollment>("/auth/mfa/enroll", label ? { label } : {}),
    }),
    confirm: useMutation({
      mutationFn: (input: { mfaId: string; code: string }) =>
        api.post("/auth/mfa/confirm", input),
      onSuccess: refreshSession,
    }),
    disable: useMutation({
      // A TOTP code or a recovery code proves it is really the owner turning this off.
      mutationFn: (code: string) => api.delete("/auth/mfa", { body: { code } }),
      onSuccess: refreshSession,
      onError: toastError,
    }),
  }
}

// --- Consents ----------------------------------------------------------------

export function useConsents() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.consents.mine(tenantId),
    queryFn: ({ signal }) =>
      api.get<ConsentOverview>("/members/me/consents", { signal }),
  })
}

/** Newsletter and photo consent mirror other settings, so those caches refresh too. */
function useConsentInvalidation() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.consents.mine(tenantId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.account.notifications(tenantId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.members.me(tenantId),
      }),
    ])
}

export function useGiveConsent() {
  const invalidate = useConsentInvalidation()
  return useMutation({
    mutationFn: (purpose: string) =>
      api.post<ConsentView>("/members/me/consents", { purpose }),
    onSuccess: invalidate,
    onError: toastError,
  })
}

export function useWithdrawConsent() {
  const invalidate = useConsentInvalidation()
  return useMutation({
    mutationFn: (purpose: string) =>
      api.post<ConsentView>(
        `/members/me/consents/${encodeURIComponent(purpose)}/withdraw`
      ),
    onSuccess: invalidate,
    onError: toastError,
  })
}

// --- Resignation -------------------------------------------------------------

export function useOwnResignation() {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.resignation.mine(tenantId),
    queryFn: ({ signal }) =>
      api.get<{ resignation: ResignationView | null }>(
        "/members/me/resignation",
        { signal }
      ),
  })
}

export function useRequestResignation() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { desiredEndDate: string; reason?: string }) =>
      api.post<ResignationView>("/members/me/resignation", input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.resignation.mine(tenantId),
      }),
  })
}

export function useWithdrawResignation() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<ResignationView>("/members/me/resignation"),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.resignation.mine(tenantId),
      }),
    onError: toastError,
  })
}
