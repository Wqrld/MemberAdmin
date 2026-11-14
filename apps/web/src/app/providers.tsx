import * as React from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider } from "@tanstack/react-router"
import { toast } from "sonner"
import { BootstrapGate } from "@/app/tenant"
import { router } from "@/app/routes"
// Dark mode is disabled for now — see theme-provider.tsx.
// import { ThemeProvider } from "@/components/theme-provider"
import { TooltipProvider } from "@/components/ui/tooltip"
import {
  ANONYMOUS,
  bootstrapQuery,
  sessionQuery,
  setSession,
} from "@/features/auth/session"
import { setApiHandlers } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { isPlatformHost } from "@/lib/platform"
import { queryClient } from "@/lib/query-client"

/** Root domain: the platform app, which has no association and no bootstrap. */
const PlatformApp = React.lazy(() => import("@/features/platform/platform-app"))

/** Auth pages must not bounce into themselves when a background call gets a 401. */
function onAuthPage(): boolean {
  const { pathname } = router.state.location
  return (
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname.startsWith("/auth/")
  )
}

function currentTenantId(): string | undefined {
  return queryClient.getQueryData(bootstrapQuery.queryKey)?.tenantId
}

setApiHandlers({
  onUnauthenticated: () => {
    const tenantId = currentTenantId()
    if (!tenantId) return
    const wasAuthenticated =
      queryClient.getQueryData(sessionQuery(tenantId).queryKey)?.status ===
      "authenticated"
    setSession(queryClient, tenantId, ANONYMOUS)
    if (wasAuthenticated && !onAuthPage()) {
      void router.navigate({
        to: "/login",
        search: { redirectTo: router.state.location.href },
      })
    }
  },
  onMfaRequired: () => {
    const tenantId = currentTenantId()
    if (!tenantId) return
    setSession(queryClient, tenantId, { status: "mfa" })
    if (!onAuthPage()) {
      void router.navigate({
        to: "/login/mfa",
        search: { redirectTo: router.state.location.href },
      })
    }
  },
  onRateLimited: (error) => toast.error(errorMessage(error)),
})

router.update({ context: { queryClient } })

export function Providers() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        {isPlatformHost() ? (
          <React.Suspense fallback={null}>
            <PlatformApp />
          </React.Suspense>
        ) : (
          <BootstrapGate>
            <RouterProvider router={router} />
          </BootstrapGate>
        )}
      </TooltipProvider>
    </QueryClientProvider>
  )
}
