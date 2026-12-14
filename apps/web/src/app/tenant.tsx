/* eslint-disable react-refresh/only-export-components */
/**
 * The association this page belongs to.
 *
 * The hostname decides the tenant, so bootstrap is fetched once, before
 * anything renders (`<HostGate>` makes the request). An unknown host fails
 * here with a clear page rather than halfway through a login.
 */
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { TenantBootstrap } from "@memberadmin/contracts"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { Spinner } from "@/components/ui/spinner"
import { bootstrapQuery, hostQuery } from "@/features/auth/session"
import { isApiError } from "@/lib/api-client"
import {
  hasExplicitLanguage,
  loadNamespaces,
  resolveLanguage,
  setLanguage,
} from "@/lib/i18n"
import { setRootDomain } from "@/lib/platform"
import { applyBranding } from "@/lib/theme"

/** Public demo (template picker + sandbox banner), loaded only when the tenant is a demo. */
const DemoGate = React.lazy(async () => {
  await loadNamespaces(["demo"])
  return import("@/features/demo/demo-gate")
})
const DemoBanner = React.lazy(async () => {
  await loadNamespaces(["demo"])
  return import("@/features/demo/demo-banner")
})

const TenantContext = React.createContext<TenantBootstrap | undefined>(
  undefined
)

export function useTenant(): TenantBootstrap {
  const tenant = React.useContext(TenantContext)
  if (!tenant) throw new Error("useTenant must be used inside <BootstrapGate>")
  return tenant
}

/** `<meta name=...>` is created on demand so a page without the tag still gets it. */
function setMeta(name: string, content: string) {
  let meta = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)
  if (!meta) {
    meta = document.createElement("meta")
    meta.name = name
    document.head.append(meta)
  }
  meta.content = content
}

function setFavicon(url: string | null) {
  if (!url) return
  let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']")
  if (!link) {
    link = document.createElement("link")
    link.rel = "icon"
    document.head.append(link)
  }
  link.removeAttribute("type")
  link.href = url
}

/** Branding becomes CSS tokens before the first paint that needs them. */
function TenantEffects({ tenant }: { tenant: TenantBootstrap }) {
  React.useLayoutEffect(() => {
    applyBranding(tenant.branding)
    document.title = tenant.name
    // Browser chrome and the installed app's title bar follow the brand colour.
    setMeta("theme-color", tenant.branding.primaryColor.slice(0, 7))
    setMeta("apple-mobile-web-app-title", tenant.name)
    setFavicon(tenant.branding.faviconUrl)
  }, [tenant])

  React.useEffect(() => {
    if (!hasExplicitLanguage()) {
      void setLanguage(resolveLanguage({ tenantLocale: tenant.locale }), {
        remember: false,
      })
    }
  }, [tenant.locale])

  return null
}

function CenteredScreen({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      {children}
    </div>
  )
}

/** Unbranded: nothing is known about the association yet, so nothing is faked. */
function BootstrapPending() {
  const { t } = useTranslation()
  return (
    <CenteredScreen>
      <Spinner
        className="size-6 text-muted-foreground"
        aria-label={t("loading")}
      />
    </CenteredScreen>
  )
}

function BootstrapFailed({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const unknownHost = isApiError(error) && error.code === "unknown_host"
  return (
    <CenteredScreen>
      {unknownHost ? (
        <ErrorState
          title={t("unknownHost.title")}
          description={t("unknownHost.body", { host: window.location.host })}
        />
      ) : (
        <ErrorState
          title={t("bootstrapError.title")}
          description={t("bootstrapError.body")}
          error={error}
          onRetry={onRetry}
        />
      )}
    </CenteredScreen>
  )
}

/**
 * Platform or association? The API answers from the hostname (it owns the root
 * domain and the custom domains), together with the root domain that
 * cross-host links are built from. On an association host the same response
 * is the bootstrap, so `<BootstrapGate>` below renders without a second request.
 */
export function HostGate({
  platform,
  children,
}: {
  platform: React.ReactNode
  children: React.ReactNode
}) {
  const queryClient = useQueryClient()
  const host = useQuery(hostQuery(queryClient))

  if (host.isPending) return <BootstrapPending />
  if (host.isError)
    return (
      <BootstrapFailed error={host.error} onRetry={() => void host.refetch()} />
    )

  // Idempotent, and must happen before any child builds a cross-host link.
  setRootDomain(host.data.rootDomain)
  return host.data.kind === "platform" ? platform : children
}

export function BootstrapGate({ children }: { children: React.ReactNode }) {
  const bootstrap = useQuery(bootstrapQuery)

  if (bootstrap.isPending) return <BootstrapPending />
  if (bootstrap.isError)
    return (
      <BootstrapFailed
        error={bootstrap.error}
        onRetry={() => void bootstrap.refetch()}
      />
    )

  return (
    <TenantContext.Provider value={bootstrap.data}>
      <TenantEffects tenant={bootstrap.data} />
      {/* The demo entry is a release feature (`publicDemo`); without it a template is a plain read-only page. */}
      {bootstrap.data.demo?.kind === "TEMPLATE" &&
      bootstrap.data.features.publicDemo ? (
        <React.Suspense fallback={null}>
          <DemoGate />
        </React.Suspense>
      ) : bootstrap.data.demo?.kind === "SANDBOX" ? (
        <>
          <React.Suspense fallback={null}>
            <DemoBanner />
          </React.Suspense>
          {children}
        </>
      ) : (
        children
      )}
    </TenantContext.Provider>
  )
}
