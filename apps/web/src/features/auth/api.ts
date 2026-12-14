import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { z } from "zod"
import type {
  passwordLoginSchema,
  RequestLoginLinkInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import {
  ANONYMOUS,
  clearSessionCache,
  sessionQuery,
  setSession,
  type SessionState,
} from "@/features/auth/session"
import { api } from "@/lib/api-client"

type PasswordLoginInput = z.input<typeof passwordLoginSchema>

/** The sign-in calls opt out of 401 interception: there, 401 means "wrong credentials". */
const SIGN_IN = { intercept: false } as const

/** Re-reads `GET /auth/me` after a step that changes who the session is. */
function refreshSession(
  queryClient: QueryClient,
  tenantId: string
): Promise<SessionState> {
  return queryClient.fetchQuery({ ...sessionQuery(tenantId), staleTime: 0 })
}

export function useRequestLoginLink() {
  return useMutation({
    mutationFn: (input: { email: string; redirectTo?: string | undefined }) =>
      api.post(
        "/auth/login/link",
        input satisfies RequestLoginLinkInput,
        SIGN_IN
      ),
  })
}

export function usePasswordLogin() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: PasswordLoginInput) => {
      await api.post("/auth/login/password", input, SIGN_IN)
      return refreshSession(queryClient, tenantId)
    },
  })
}

/**
 * Redeems the emailed token. A query rather than a mutation because it runs on
 * mount: React StrictMode remounts the component, which detaches a mutation's
 * observer from its result, whereas a query is deduplicated by key. The token
 * is single-use, so it must never be retried or refetched.
 */
export function useRedeemLoginToken(token: string | undefined) {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useQuery({
    queryKey: ["t", tenantId, "auth", "redeem", token] as const,
    queryFn: async () => {
      const result = await api.post<{
        memberId: string
        redirectTo: string | null
      }>("/auth/login/token", { token }, SIGN_IN)
      const session = await refreshSession(queryClient, tenantId)
      return { ...result, session }
    },
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

export function useVerifyTotp() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { code: string; recovery: boolean }) => {
      await api.post(
        input.recovery ? "/auth/mfa/recovery" : "/auth/mfa/verify",
        { code: input.code },
        SIGN_IN
      )
      return refreshSession(queryClient, tenantId)
    },
  })
}

export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: (input: RequestPasswordResetInput) =>
      api.post("/auth/password-reset/request", input, SIGN_IN),
  })
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: ResetPasswordInput) =>
      api.post("/auth/password-reset/redeem", input, SIGN_IN),
  })
}

/**
 * Sign out: revoke the session, drop everything cached about the member, and
 * land on /login.
 */
export function useLogout() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: async () => {
      try {
        await api.post("/auth/logout", undefined, SIGN_IN)
      } catch {
        // Already signed out server-side (expired cookie): the goal is met.
      }
      // Session first: /login bounces signed-in visitors back to "/". The shell
      // renders nothing for the instant between this and the navigation.
      setSession(queryClient, tenantId, ANONYMOUS)
      clearSessionCache(queryClient)
      await navigate({ to: "/login", search: {} })
    },
  })
}

// --- Invitations (public) and unsubscribe ------------------------------------------

export interface InvitePreviewDto {
  associationName: string
  email: string
  firstName: string | null
  lastName: string | null
  roleNames: string[]
  expiresAt: string
  existingMember: boolean
}

export function useInvitePreview(token: string | undefined) {
  return useQuery({
    queryKey: ["invite-preview", token] as const,
    queryFn: ({ signal }) =>
      api.get<InvitePreviewDto>(
        `/invites/accept/${encodeURIComponent(token ?? "")}`,
        {
          signal,
          intercept: false,
        }
      ),
    enabled: !!token,
    retry: false,
  })
}

/** Accepting signs the person in (cookie), so the session is re-read afterwards. */
export function useAcceptInvite() {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      token: string
      firstName?: string
      lastName?: string
    }) => {
      await api.post("/invites/accept", input, SIGN_IN)
      return refreshSession(queryClient, tenantId)
    },
  })
}

export interface UnsubscribeInfo {
  associationName: string
  email: string
  alreadyUnsubscribed: boolean
}

export function useUnsubscribeInfo(token: string) {
  return useQuery({
    queryKey: ["unsubscribe", token] as const,
    queryFn: ({ signal }) =>
      api.get<UnsubscribeInfo>(
        `/email/unsubscribe/${encodeURIComponent(token)}`,
        {
          signal,
          intercept: false,
        }
      ),
    retry: false,
  })
}

export function useUnsubscribe(token: string) {
  return useMutation({
    mutationFn: () =>
      api.post(
        `/email/unsubscribe/${encodeURIComponent(token)}`,
        undefined,
        SIGN_IN
      ),
  })
}
