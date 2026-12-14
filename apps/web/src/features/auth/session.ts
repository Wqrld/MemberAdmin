/**
 * Bootstrap and session state, as TanStack Query options.
 *
 * The session cookie is `httpOnly`, so the SPA cannot observe its own auth
 * state: `GET /api/auth/me` is the single source of truth. It is cached with
 * `staleTime: Infinity` and replaced explicitly by login, logout and MFA.
 */
import { queryOptions, type QueryClient } from "@tanstack/react-query"
import type {
  CurrentUser,
  HostBootstrap,
  TenantBootstrap,
} from "@memberadmin/contracts"
import { api, isApiError } from "@/lib/api-client"
import { bindOfflineData, clearOfflineData } from "@/lib/pwa"
import { queryKeys } from "@/lib/query-keys"

export type SessionState =
  | { status: "anonymous" }
  /** Signed in with a password or link, second factor still pending. */
  | { status: "mfa" }
  | { status: "authenticated"; user: CurrentUser }

export const ANONYMOUS: SessionState = { status: "anonymous" }

function fetchHostBootstrap(signal: AbortSignal): Promise<HostBootstrap> {
  return api.get<HostBootstrap>("/tenant/bootstrap", {
    signal,
    intercept: false,
    offline: true,
  })
}

/** The association this page belongs to. Only used below `<HostGate>`, on association hosts. */
export const bootstrapQuery = queryOptions({
  queryKey: queryKeys.bootstrap,
  queryFn: async ({ signal }): Promise<TenantBootstrap> => {
    const host = await fetchHostBootstrap(signal)
    if (host.kind === "platform")
      throw new Error("This address is the platform, not an association")
    return host
  },
  staleTime: Infinity,
})

/**
 * The first request on every page: is this host the platform or an
 * association? The API decides (it owns the root domain and custom domains).
 * On an association host the answer is also stored as the bootstrap, so the
 * page still makes one request.
 */
export function hostQuery(queryClient: QueryClient) {
  return queryOptions({
    queryKey: queryKeys.host,
    queryFn: async ({ signal }): Promise<HostBootstrap> => {
      const host = await fetchHostBootstrap(signal)
      if (host.kind !== "platform")
        queryClient.setQueryData(bootstrapQuery.queryKey, host)
      return host
    },
    staleTime: Infinity,
  })
}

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
