import { redirect } from "@tanstack/react-router"
import type { QueryClient } from "@tanstack/react-query"
import type { CurrentUser, Permission } from "@memberadmin/contracts"
import { ensureSession } from "@/features/auth/session"

export interface RouterContext {
  queryClient: QueryClient
}

/** Thrown by permission guards; the default error component renders the 403 page. */
export class ForbiddenRouteError extends Error {
  constructor() {
    super("Forbidden")
    this.name = "ForbiddenRouteError"
  }
}

/**
 * Guard for everything behind a login. Resolves before the route renders, so
 * there is no flash of member UI for an anonymous visitor.
 *
 * 1. no session            → /login, remembering where to come back to
 * 2. second factor pending → /login/mfa
 */
export async function requireSession(
  queryClient: QueryClient,
  href: string
): Promise<{ user: CurrentUser }> {
  const session = await ensureSession(queryClient)
  if (session.status === "anonymous") {
    throw redirect({ to: "/login", search: { redirectTo: href } })
  }
  if (session.status === "mfa") {
    throw redirect({ to: "/login/mfa", search: { redirectTo: href } })
  }
  return { user: session.user }
}

/** Throws the 403 route unless the member holds at least one of the permissions. */
export function requirePermission(
  user: CurrentUser,
  permission: Permission | Permission[] | undefined
): void {
  if (!permission) return
  const wanted = Array.isArray(permission) ? permission : [permission]
  if (!wanted.some((candidate) => user.permissions.includes(candidate))) {
    throw new ForbiddenRouteError()
  }
}
