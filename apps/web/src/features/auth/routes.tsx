import {
  createRoute,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router"
import { authRoute, rootRoute } from "@/app/route-tree/parents"
import type { RouterContext } from "@/app/guards"
import {
  ensureSession,
  ensureTenant,
  safeRedirect,
} from "@/features/auth/session"

/** Signed-in visitors have no business on the sign-in pages. */
async function leaveIfSignedIn(
  queryClient: RouterContext["queryClient"],
  redirectTo?: string
) {
  const session = await ensureSession(queryClient)
  if (session.status === "authenticated")
    throw redirect({ href: safeRedirect(redirectTo) ?? "/" })
}

/** Password pages do not exist while the association has password sign-in off. */
async function requirePasswordLogin(queryClient: RouterContext["queryClient"]) {
  const tenant = await ensureTenant(queryClient)
  if (!tenant.features.passwordLogin) throw redirect({ to: "/login" })
}

const redirectSearch = (search: Record<string, unknown>) => ({
  redirectTo:
    typeof search.redirectTo === "string" ? search.redirectTo : undefined,
})

const tokenSearch = (search: Record<string, unknown>) => ({
  token: typeof search.token === "string" ? search.token : undefined,
})

const loginRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/login",
  validateSearch: redirectSearch,
  beforeLoad: ({ context, search }) =>
    leaveIfSignedIn(context.queryClient, search.redirectTo),
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/login-page"),
    "LoginPage"
  ),
})

const mfaRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/login/mfa",
  validateSearch: redirectSearch,
  beforeLoad: async ({ context, search }) => {
    const session = await ensureSession(context.queryClient)
    if (session.status === "anonymous") {
      throw redirect({
        to: "/login",
        search: { redirectTo: search.redirectTo },
      })
    }
    if (session.status === "authenticated")
      throw redirect({ href: safeRedirect(search.redirectTo) ?? "/" })
  },
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/mfa-page"),
    "MfaPage"
  ),
})

const callbackRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/auth/callback",
  validateSearch: tokenSearch,
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/callback-page"),
    "CallbackPage"
  ),
})

const forgotPasswordRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/forgot-password",
  beforeLoad: ({ context }) => requirePasswordLogin(context.queryClient),
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/forgot-password-page"),
    "ForgotPasswordPage"
  ),
})

const resetPasswordRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/auth/reset-password",
  beforeLoad: ({ context }) => requirePasswordLogin(context.queryClient),
  validateSearch: tokenSearch,
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/reset-password-page"),
    "ResetPasswordPage"
  ),
})

/** The reset email links to `/auth/reset-password`; `/reset-password` is the friendlier alias. */
const resetPasswordAliasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  validateSearch: tokenSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/auth/reset-password", search, replace: true })
  },
})

const inviteRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/invite/accept",
  validateSearch: tokenSearch,
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/invite-page"),
    "InvitePage"
  ),
})

const unsubscribeRoute = createRoute({
  getParentRoute: () => authRoute,
  path: "/unsubscribe/$token",
  component: lazyRouteComponent(
    () => import("@/features/auth/pages/unsubscribe-page"),
    "UnsubscribePage"
  ),
})

export const authRoutes = [
  inviteRoute,
  unsubscribeRoute,
  loginRoute,
  mfaRoute,
  callbackRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  resetPasswordAliasRoute,
]
