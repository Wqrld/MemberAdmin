/* eslint-disable react-refresh/only-export-components */
/**
 * The signed-in member, for components below a guarded layout.
 *
 * Route guards (`app/guards.ts`) decide who gets in; by the time a component
 * calls `useSession()` a session is guaranteed. The provider renders nothing
 * while the session is being torn down (logout, expiry) — the router is
 * already redirecting, and a half-rendered shell with no user is worse than
 * a blank frame.
 */
import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import type {
  CurrentUser,
  Permission,
  TenantBootstrap,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import {
  ANONYMOUS,
  sessionQuery,
  type SessionState,
} from "@/features/auth/session"
import { useOwnProfile } from "@/features/members/api"
import { hasExplicitLanguage, resolveLanguage, setLanguage } from "@/lib/i18n"

interface SessionValue {
  tenant: TenantBootstrap
  user: CurrentUser
  /** True when the signed-in member holds the permission. */
  can: (permission: Permission) => boolean
  canAny: (...permissions: Permission[]) => boolean
}

const SessionContext = React.createContext<SessionValue | undefined>(undefined)

export function useSessionState(): SessionState {
  const tenant = useTenant()
  return useQuery(sessionQuery(tenant.tenantId)).data ?? ANONYMOUS
}

/** Applies the member's own locale, which outranks the association's. */
function MemberLocale({ tenant }: { tenant: TenantBootstrap }) {
  const { data: profile } = useOwnProfile()
  const memberLocale = profile?.locale
  React.useEffect(() => {
    if (memberLocale && !hasExplicitLanguage()) {
      void setLanguage(
        resolveLanguage({ memberLocale, tenantLocale: tenant.locale }),
        {
          remember: false,
        }
      )
    }
  }, [memberLocale, tenant.locale])
  return null
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const tenant = useTenant()
  const state = useSessionState()
  const user = state.status === "authenticated" ? state.user : undefined

  const value = React.useMemo<SessionValue | undefined>(() => {
    if (!user) return undefined
    const permissions = new Set<Permission>(user.permissions)
    return {
      tenant,
      user,
      can: (permission) => permissions.has(permission),
      canAny: (...wanted) =>
        wanted.some((permission) => permissions.has(permission)),
    }
  }, [tenant, user])

  if (!value) return null
  return (
    <SessionContext.Provider value={value}>
      <MemberLocale tenant={tenant} />
      {children}
    </SessionContext.Provider>
  )
}

/** The session when below a `SessionProvider`, else undefined: for pages that serve visitors and members alike. */
export function useOptionalSession(): SessionValue | undefined {
  return React.useContext(SessionContext)
}

export function useSession(): SessionValue {
  const context = React.useContext(SessionContext)
  if (!context)
    throw new Error("useSession must be used inside <SessionProvider>")
  return context
}

/** Hides UI a member may not use. Route guards are the router's job; this is for buttons. */
export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: Permission | Permission[]
  children: React.ReactNode
  fallback?: React.ReactNode
}) {
  const { canAny } = useSession()
  const wanted = Array.isArray(permission) ? permission : [permission]
  return canAny(...wanted) ? <>{children}</> : <>{fallback}</>
}
