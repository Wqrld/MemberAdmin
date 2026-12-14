import * as React from "react"
import { ChevronRight, LogIn } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { BrandMark } from "@/components/brand-mark"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { useActivityList } from "@/features/activities/api"
import { ActivityCard } from "@/features/activities/components/activity-card"
import { SponsorTile } from "@/components/sponsor-tile"
import { formatMoney } from "@/lib/format"

function Sponsors({
  placement,
  className,
}: {
  placement: "header" | "sidebar" | "footer"
  className?: string
}) {
  const { t } = useTranslation("home")
  const { sponsors } = useTenant()
  const list = sponsors.filter((sponsor) => sponsor.placement === placement)
  if (list.length === 0) return null
  return (
    <section className={className} aria-label={t("sponsors")}>
      <h2 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {t("sponsors")}
      </h2>
      <ul className="flex flex-wrap items-center gap-3">
        {list.map((sponsor) => (
          <li key={sponsor.id}>
            <SponsorTile sponsor={sponsor} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function UpcomingPublic() {
  const { t } = useTranslation("home")
  // Stable: a fresh Date per render would be a fresh query key per render.
  const filters = React.useMemo(() => ({ from: new Date() }), [])
  const upcoming = useActivityList(filters, { pageSize: 5 })

  return (
    <section className="flex flex-col gap-4" aria-labelledby="upcoming-h">
      <div className="flex items-end justify-between gap-3">
        <h2
          id="upcoming-h"
          className="font-heading text-xl font-semibold tracking-tight"
        >
          {t("upcoming.title")}
        </h2>
        <ButtonLink to="/activities" variant="ghost" size="sm">
          {t("upcoming.all")}
          <ChevronRight data-icon="inline-end" />
        </ButtonLink>
      </div>

      {upcoming.isError ? (
        <ErrorState
          error={upcoming.error}
          onRetry={() => void upcoming.refetch()}
        />
      ) : upcoming.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : upcoming.items.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
          {t("upcoming.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {upcoming.items.slice(0, 5).map((activity) => (
            <ActivityCard
              key={activity.id}
              activity={activity}
              signedIn={false}
            />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * The association's public face. Identity comes from the association's own
 * logo, colours and words; the banner is a band above the heading rather than
 * a backdrop, because text over an arbitrary uploaded photo is a contrast bug
 * waiting to happen.
 */
export function LandingPage() {
  const { t } = useTranslation("home")
  const tenant = useTenant()
  const { branding, signupTiers, features } = tenant

  return (
    <div className="flex flex-col">
      {branding.bannerUrl ? (
        <img
          src={branding.bannerUrl}
          alt=""
          className="h-40 w-full object-cover sm:h-56 lg:h-72"
        />
      ) : null}

      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 p-4 py-8 md:p-6 md:py-12">
        <header className="flex flex-col gap-5">
          <div className="flex items-center gap-4">
            <BrandMark
              name={tenant.name}
              logoUrl={branding.logoUrl}
              className="size-16 text-2xl"
            />
            <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance md:text-5xl">
              {tenant.name}
            </h1>
          </div>
          {branding.welcomeText ? (
            <p className="max-w-prose text-lg text-pretty whitespace-pre-line text-muted-foreground">
              {branding.welcomeText}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <ButtonLink to="/join" size="lg">
              {t("hero.join")}
            </ButtonLink>
            <ButtonLink to="/login" size="lg" variant="outline">
              <LogIn data-icon="inline-start" />
              {t("hero.signIn")}
            </ButtonLink>
          </div>
        </header>

        <Sponsors placement="header" />

        <div className="grid gap-10 lg:grid-cols-[1fr_16rem]">
          <div className="flex flex-col gap-10">
            {features.publicActivities ? <UpcomingPublic /> : null}

            {signupTiers.length > 0 ? (
              <section
                className="flex flex-col gap-4"
                aria-labelledby="tiers-h"
              >
                <h2
                  id="tiers-h"
                  className="font-heading text-xl font-semibold tracking-tight"
                >
                  {t("tiers.title")}
                </h2>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {signupTiers.map((tier) => (
                    <li
                      key={tier.id}
                      className="flex flex-col gap-1 rounded-xl border bg-card p-4"
                    >
                      <span className="font-medium">{tier.name}</span>
                      <span className="text-lg font-semibold tabular-nums">
                        {formatMoney(tier.priceCents, tier.currency)}
                        <span className="text-sm font-normal text-muted-foreground">
                          {" "}
                          /{" "}
                          {t(`tiers.interval.${tier.billingInterval}`, {
                            defaultValue: tier.billingInterval.toLowerCase(),
                          })}
                        </span>
                      </span>
                      {tier.description ? (
                        <span className="text-sm text-muted-foreground">
                          {tier.description}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                <div>
                  <ButtonLink to="/join">{t("tiers.cta")}</ButtonLink>
                </div>
              </section>
            ) : null}
          </div>

          <aside className="flex flex-col gap-6">
            <Sponsors placement="sidebar" />
          </aside>
        </div>

        <Sponsors placement="footer" className="border-t pt-6" />
      </div>
    </div>
  )
}
