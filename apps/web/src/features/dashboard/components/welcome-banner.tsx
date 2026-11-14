import { CalendarPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useSession } from "@/app/session"
import { BrandMark } from "@/components/brand-mark"
import { ButtonLink } from "@/components/button-link"
import { Separator } from "@/components/ui/separator"
import { greetingKey } from "@/lib/format"

/**
 * Page header.
 *
 * Deliberately plain: the association's identity comes from its logo, its
 * colours on the controls below, and the text its board wrote — not from
 * decoration wrapped around the greeting. `branding.bannerUrl` is the one
 * image this page carries, and it stays a band above the greeting rather than
 * a hero behind it: an association uploads whatever photo it likes, and text
 * laid over an arbitrary photo is a contrast bug waiting to happen.
 */
export function WelcomeBanner({ subtitle }: { subtitle?: React.ReactNode }) {
  const { t } = useTranslation("dashboard")
  const { user, tenant } = useSession()

  return (
    <header className="flex flex-col gap-4">
      {tenant.branding.bannerUrl ? (
        <img
          src={tenant.branding.bannerUrl}
          alt=""
          // Fixed height with object-cover rather than an aspect ratio: banners
          // arrive at whatever proportions the association had lying around,
          // and the page needs the greeting to stay above the fold regardless.
          className="h-24 w-full rounded-lg object-cover md:h-36"
        />
      ) : null}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <BrandMark
              name={tenant.name}
              logoUrl={tenant.branding.logoUrl}
              className="size-5"
            />
            <span className="truncate">{tenant.name}</span>
          </div>

          <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">
            {t("welcome.title", {
              greeting: t(greetingKey()),
              name: user.firstName,
            })}
          </h1>

          {subtitle ? (
            <p className="text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>

        <ButtonLink
          to="/agenda"
          size="lg"
          variant="outline"
          className="shrink-0 max-sm:w-full"
        >
          <CalendarPlus data-icon="inline-start" />
          {t("welcome.browse")}
        </ButtonLink>
      </div>

      {tenant.branding.welcomeText ? (
        <p className="max-w-prose border-l-2 border-l-[var(--brand-solid)] pl-3 text-sm text-muted-foreground">
          {tenant.branding.welcomeText}
        </p>
      ) : null}

      <Separator />
    </header>
  )
}
