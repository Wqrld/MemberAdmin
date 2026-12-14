import * as React from "react"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { Building2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { LanguageSwitch } from "@/components/language-switch"
import { Toaster } from "@/components/ui/sonner"
import { loadNamespaces } from "@/lib/i18n"
import { applyBranding } from "@/lib/theme"
import { LandingPage } from "./pages/landing-page"
import { StartPage } from "./pages/start-page"

function Shell() {
  const { t } = useTranslation("platform")
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 items-center gap-3 border-b px-4">
        <Link
          to="/"
          className="flex items-center gap-2 font-heading font-semibold"
        >
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Building2 className="size-4" aria-hidden />
          </span>
          {t("brand")}
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <LanguageSwitch />
          <ButtonLink to="/start" size="sm">
            {t("nav.start")}
          </ButtonLink>
        </div>
      </header>
      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>
      <footer className="border-t p-4 text-center text-sm text-muted-foreground">
        {t("footer")}
      </footer>
      <Toaster position="top-center" richColors />
    </div>
  )
}

const rootRoute = createRootRoute({
  component: Shell,
  loader: () => loadNamespaces(["platform"]),
  notFoundComponent: LandingPage,
})
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: LandingPage,
})
const startRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/start",
  component: StartPage,
})

const platformRouter = createRouter({
  routeTree: rootRoute.addChildren([indexRoute, startRoute]),
  scrollRestoration: true,
})

/** The app on the root domain: marketing page and association creation, no tenant. */
export default function PlatformApp() {
  // No association, so a neutral palette; the tokens components rely on still need values.
  React.useLayoutEffect(() => {
    applyBranding({
      primaryColor: "#3b4fc4",
      secondaryColor: "#475569",
      accentColor: "#f59e0b",
    })
    document.title = "MemberAdmin"
  }, [])
  return <RouterProvider router={platformRouter} />
}
