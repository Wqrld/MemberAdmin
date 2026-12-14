import * as React from "react"
import { useMutation } from "@tanstack/react-query"
import { Banknote, Loader2, ShieldCheck, UserRound } from "lucide-react"
import { useTranslation } from "react-i18next"
import { LanguageSwitch } from "@/components/language-switch"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useTenant } from "@/app/tenant"
import { isApiError } from "@/lib/api-client"
import { platformUrl } from "@/lib/platform"
import { startDemo, type DemoRole } from "./api"

const ROLES = [
  { role: "board", icon: ShieldCheck },
  { role: "treasurer", icon: Banknote },
  { role: "member", icon: UserRound },
] as const

/**
 * What a visitor sees on the demo template's address: pick a role, get a
 * private sandbox. Nothing on this page (or in the template) can be changed.
 */
export default function DemoGate() {
  const { t, i18n } = useTranslation("demo")
  const tenant = useTenant()
  const start = useMutation({
    mutationFn: (role: DemoRole) =>
      startDemo({
        role,
        locale: i18n.language.startsWith("nl") ? "nl-NL" : "en-GB",
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  })
  const [chosen, setChosen] = React.useState<DemoRole | null>(null)

  const error = start.error
  const message = isApiError(error)
    ? error.code === "demo_capacity"
      ? t("gate.busy")
      : error.status === 429
        ? t("gate.rateLimited")
        : t("gate.failed")
    : error
      ? t("gate.failed")
      : null

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex h-14 items-center gap-3 border-b px-4">
        <span className="font-heading font-semibold">{tenant.name}</span>
        <div className="ml-auto">
          <LanguageSwitch />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 p-4 py-10 md:py-16">
        <div className="flex flex-col gap-3">
          <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance md:text-5xl">
            {t("gate.title")}
          </h1>
          <p className="max-w-2xl text-lg text-pretty text-muted-foreground">
            {t("gate.body", {
              hours: Math.round((tenant.demo?.ttlMinutes ?? 240) / 60),
            })}
          </p>
        </div>

        {message ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        ) : null}

        <ul className="grid gap-4 md:grid-cols-3">
          {ROLES.map(({ role, icon: Icon }) => (
            <li
              key={role}
              className="flex flex-col gap-4 rounded-xl border bg-card p-5"
            >
              <span className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="flex flex-1 flex-col gap-1">
                <h2 className="font-heading text-lg font-semibold">
                  {t(`roles.${role}.title`)}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {t(`roles.${role}.body`)}
                </p>
              </div>
              <Button
                size="lg"
                disabled={start.isPending || start.isSuccess}
                onClick={() => {
                  setChosen(role)
                  start.mutate(role)
                }}
              >
                {(start.isPending || start.isSuccess) && chosen === role ? (
                  <Loader2 className="animate-spin" data-icon="inline-start" />
                ) : null}
                {(start.isPending || start.isSuccess) && chosen === role
                  ? t("gate.preparing")
                  : t("gate.start", { role: t(`roles.${role}.title`) })}
              </Button>
            </li>
          ))}
        </ul>

        <p className="text-sm text-muted-foreground">{t("gate.note")}</p>
        <p className="text-sm">
          <a
            className="font-medium text-primary underline-offset-4 hover:underline"
            href={platformUrl("/start")}
          >
            {t("cta")}
          </a>
        </p>
      </main>
    </div>
  )
}
