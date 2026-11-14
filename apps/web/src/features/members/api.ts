import { useQuery } from "@tanstack/react-query"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"

/** The fields of `GET /api/members/me` the shell relies on. */
export interface OwnProfile {
  id: string
  firstName: string
  lastName: string
  displayName: string
  email: string
  locale: string | null
  status: string
  /** Set while the member is inactive because their dues stayed unpaid. */
  unpaidExpiredAt: string | null
}

export function useOwnProfile(enabled = true) {
  const { tenantId } = useTenant()
  return useQuery({
    queryKey: queryKeys.members.me(tenantId),
    queryFn: ({ signal }) => api.get<OwnProfile>("/members/me", { signal }),
    enabled,
  })
}
