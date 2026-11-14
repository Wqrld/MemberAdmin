/**
 * Bootstrap and session state, as TanStack Query options.
 *
 * The session cookie is `httpOnly`, so the SPA cannot observe its own auth
 * state: `GET /api/auth/me` is the single source of truth. It is cached with
 * `staleTime: Infinity` and replaced explicitly by login, logout and MFA.
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query"
import type { CurrentUser, TenantBootstrap } from "@memberadmin/contracts"
import { api, isApiError } from "@/lib/api-client"
import { bindOfflineData, clearOfflineData } from "@/lib/pwa"
import { queryKeys } from "@/lib/query-keys"

export type SessionState =
  | { status: "anonymous" }
  /** Signed in with a password or link, second factor still pending. */
  | { status: "mfa" }
  | { status: "authenticated"; user: CurrentUser }

export const ANONYMOUS: SessionState = { status: "anonymous" }

export const bootstrapQuery = queryOptions({
  queryKey: queryKeys.bootstrap,
  queryFn: ({ signal }) =>
    api.get<TenantBootstrap>("/tenant/bootstrap", {
      signal,
      intercept: false,
      offline: true,
    }),
  staleTime: Infinity,
})

export function sessionQuery(tenantId: string) {
  return queryOptions({
    queryKey: queryKeys.me(tenantId),
    queryFn: async ({ signal }): Promise<SessionState> => {
      try {
        const { user } = await api.get<{ user: CurrentUser }>("/auth/me", {
          signal,
          intercept: false,
          offline: true,
        })
        bindOfflineData(`${user.tenantId}:${user.memberId}`)
        // A half-open session answers 200 with `mfaSatisfied: false` and no permissions.
        if (user.mfaEnabled && !user.mfaSatisfied) return { status: "mfa" }
        return { status: "authenticated", user }
      } catch (error) {
        if (isApiError(error) && error.status === 401) {
          void clearOfflineData() // the server ended it: do not keep the saved copy of that session
          return ANONYMOUS
        }
        throw error
      }
    },
    staleTime: Infinity,
  })
}

export function ensureTenant(
  queryClient: QueryClient
): Promise<TenantBootstrap> {
  return queryClient.ensureQueryData(bootstrapQuery)
}

export async function ensureSession(
  queryClient: QueryClient
): Promise<SessionState> {
  const tenant = await ensureTenant(queryClient)
  return queryClient.ensureQueryData(sessionQuery(tenant.tenantId))
}

export function setSession(
  queryClient: QueryClient,
  tenantId: string,
  state: SessionState
): void {
  queryClient.setQueryData(sessionQuery(tenantId).queryKey, state)
  // Signed out (or the session ended): the saved agenda and tickets go with it.
  if (state.status === "anonymous") void clearOfflineData()
}

/**
 * Drops everything cached about the signed-in member. Cleared rather than
 * invalidated: the cache holds other members' personal data. The session
 * entry and bootstrap stay: the association does not change when a member signs out.
 */
export function clearSessionCache(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) =>
      query.queryKey[0] === "t" && query.queryKey[2] !== "me",
  })
}

/** Only same-origin paths: `redirectTo` comes from a query string and from the server. */
export function safeRedirect(
  target: string | null | undefined
): string | undefined {
  if (
    !target ||
    !target.startsWith("/") ||
    target.startsWith("//") ||
    target.startsWith("/\\")
  ) {
    return undefined
  }
  return target
}
