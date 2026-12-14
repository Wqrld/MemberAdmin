import { CalendarDays, Mail, Users, Wallet } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"

const FEATURES = [
  { key: "members", icon: Users },
  { key: "activities", icon: CalendarDays },
  { key: "payments", icon: Wallet },
  { key: "email", icon: Mail },
] as const

export function LandingPage() {
  const { t } = useTranslation("platform")
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-14 p-4 py-12 md:py-20">
      <section className="flex flex-col gap-6">
        <h1 className="max-w-3xl font-heading text-4xl font-semibold tracking-tight text-balance md:text-6xl">
          {t("hero.title")}
        </h1>
        <p className="max-w-2xl text-lg text-pretty text-muted-foreground">
          {t("hero.body")}
        </p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink to="/start" size="lg">
            {t("hero.cta")}
          </ButtonLink>
        </div>
        <p className="text-sm text-muted-foreground">{t("hero.hint")}</p>
      </section>

      <section aria-labelledby="what-h" className="flex flex-col gap-5">
        <h2
          id="what-h"
          className="font-heading text-2xl font-semibold tracking-tight"
        >
          {t("features.title")}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2">
          {FEATURES.map(({ key, icon: Icon }) => (
            <li key={key} className="flex gap-4 rounded-xl border bg-card p-5">
              <Icon
                className="mt-0.5 size-6 shrink-0 text-[var(--brand-ink)]"
                aria-hidden
              />
              <div className="flex flex-col gap-1">
                <h3 className="font-medium">{t(`features.${key}.title`)}</h3>
                <p className="text-sm text-muted-foreground">
                  {t(`features.${key}.body`)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col items-start gap-4 rounded-2xl bg-muted p-6 md:p-8">
        <h2 className="font-heading text-2xl font-semibold tracking-tight">
          {t("closing.title")}
        </h2>
        <p className="max-w-xl text-muted-foreground">{t("closing.body")}</p>
        <ButtonLink to="/start" size="lg">
          {t("hero.cta")}
        </ButtonLink>
      </section>
    </div>
  )
}
