import { Outlet } from "@tanstack/react-router"
import { BrandMark } from "@/components/brand-mark"
import { LanguageSwitch } from "@/components/language-switch"
import { useTenant } from "@/app/tenant"

/** Centered card on a quiet background: sign-in, MFA, password reset. */
export function AuthLayout() {
  const tenant = useTenant()

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <div className="flex justify-end p-3">
        <LanguageSwitch />
      </div>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 pb-16">
        <div className="flex flex-col items-center gap-2 text-center">
          <BrandMark
            name={tenant.name}
            logoUrl={tenant.branding.logoUrl}
            className="size-12"
          />
          <span className="font-heading text-lg font-semibold">
            {tenant.name}
          </span>
        </div>
        <div className="w-full max-w-sm">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
