import { Link, Outlet } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { BrandMark } from "@/components/brand-mark"
import { ButtonLink } from "@/components/button-link"
import { LanguageSwitch } from "@/components/language-switch"
import { OfflineBanner } from "@/components/offline-banner"
import { useSessionState } from "@/app/session"
import { useTenant } from "@/app/tenant"

/** For anonymous visitors: the association's name, a way in, and the page. */
export function PublicLayout({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation()
  const tenant = useTenant()
  const signedIn = useSessionState().status === "authenticated"

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 items-center gap-3 border-b px-4">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <BrandMark name={tenant.name} logoUrl={tenant.branding.logoUrl} />
          <span className="truncate font-medium">{tenant.name}</span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <LanguageSwitch />
          {signedIn ? (
            <ButtonLink to="/" size="sm">
              {t("actions.home")}
            </ButtonLink>
          ) : (
            <ButtonLink to="/login" size="sm">
              {t("actions.signIn")}
            </ButtonLink>
          )}
        </div>
      </header>
      <OfflineBanner />
      <main className="flex flex-1 flex-col">{children ?? <Outlet />}</main>
    </div>
  )
}
