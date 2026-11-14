import { QueryClient } from "@tanstack/react-query"
import { isApiError } from "@/lib/api-client"

const MINUTE = 60_000

/**
 * Defaults per `docs/frontend-architecture.md` §4. No persistence: the cache
 * holds other members' personal data and must never reach disk.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Fire the request even when the browser says it is offline: the service
      // worker may hold a saved answer (the agenda, own tickets). Without this,
      // queries pause and the page spins forever.
      networkMode: "offlineFirst",
      staleTime: 30_000,
      gcTime: 5 * MINUTE,
      // Boards leave tabs open for days; a stale member list is worse than a refetch.
      refetchOnWindowFocus: true,
      // A 4xx is an answer, not a hiccup — a 403 must never be retried.
      retry: (failureCount, error) => {
        if (isApiError(error) && error.status > 0 && error.status < 500)
          return false
        return failureCount < 2
      },
    },
  },
})

/** Slow-moving reference data (roles, groups, tiers) read by many pages. */
export const STRUCTURE_STALE_TIME = 5 * MINUTE
