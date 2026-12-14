import { useTranslation } from "react-i18next"
import {
  KNOWN_CONSENT_PURPOSES,
  type ConsentView,
} from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { intlLocale } from "@/lib/i18n"
import { useConsents, useGiveConsent, useWithdrawConsent } from "../api"

function day(iso: string): string {
  return new Intl.DateTimeFormat(intlLocale(), { dateStyle: "long" }).format(
    new Date(iso)
  )
}

export function ConsentPage() {
  const { t } = useTranslation("profile")
  const consents = useConsents()
  const give = useGiveConsent()
  const withdraw = useWithdrawConsent()

  const sourceLabel = (view: ConsentView) =>
    t(`consent.source.${view.source}`, { defaultValue: view.source })
  const purposeLabel = (purpose: string) =>
    t(`consent.purpose.${purpose}`, {
      defaultValue: purpose.replaceAll("_", " ").toLowerCase(),
    })

  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("consent.title")}
        description={t("consent.description")}
      />

      {consents.isError ? (
        <ErrorState
          error={consents.error}
          onRetry={() => void consents.refetch()}
        />
      ) : consents.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        (() => {
          const current = new Map(
            consents.data.current.map((c) => [c.purpose, c])
          )
          const latest = new Map<string, ConsentView>()
          // History is newest first: the first record per purpose is the latest.
          for (const record of consents.data.history)
            if (!latest.has(record.purpose)) latest.set(record.purpose, record)
          const purposes = [
            ...new Set<string>([...KNOWN_CONSENT_PURPOSES, ...latest.keys()]),
          ]
          return (
            <>
              <ul className="flex flex-col gap-3">
                {purposes.map((purpose) => {
                  const active = current.get(purpose)
                  const last = latest.get(purpose)
                  const busy =
                    (give.isPending && give.variables === purpose) ||
                    (withdraw.isPending && withdraw.variables === purpose)
                  return (
                    <li
                      key={purpose}
                      className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">
                            {purposeLabel(purpose)}
                          </span>
                          <Badge variant={active ? "default" : "secondary"}>
                            {active
                              ? t("consent.given")
                              : t("consent.notGiven")}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">
                          {active
                            ? t("consent.givenOn", {
                                date: day(active.givenAt),
                                source: sourceLabel(active),
                              })
                            : last?.withdrawnAt
                              ? t("consent.withdrawnOn", {
                                  date: day(last.withdrawnAt),
                                })
                              : t("consent.never")}
                        </p>
                        {active?.textSnapshot ? (
                          <p className="text-sm text-muted-foreground italic">
                            “{active.textSnapshot}”
                          </p>
                        ) : null}
                      </div>
                      <Button
                        variant={active ? "outline" : "default"}
                        disabled={busy}
                        onClick={() =>
                          active
                            ? withdraw.mutate(purpose)
                            : give.mutate(purpose)
                        }
                      >
                        {busy ? <Spinner data-icon="inline-start" /> : null}
                        {active ? t("consent.withdraw") : t("consent.give")}
                      </Button>
                    </li>
                  )
                })}
              </ul>
              <p className="text-sm text-muted-foreground">
                {t("consent.linked")}
              </p>

              {consents.data.history.length > 0 ? (
                <section
                  className="flex flex-col gap-2"
                  aria-labelledby="consent-h"
                >
                  <h2
                    id="consent-h"
                    className="font-heading text-lg font-semibold"
                  >
                    {t("consent.history")}
                  </h2>
                  <ul className="flex flex-col divide-y rounded-xl border bg-card">
                    {consents.data.history.map((record) => (
                      <li
                        key={record.id}
                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3 text-sm"
                      >
                        <span>{purposeLabel(record.purpose)}</span>
                        <span className="text-muted-foreground">
                          {t("consent.historyLine", {
                            given: day(record.givenAt),
                            source: sourceLabel(record),
                          })}
                          {record.withdrawnAt
                            ? ` · ${t("consent.withdrawnOn", { date: day(record.withdrawnAt) })}`
                            : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          )
        })()
      )}
    </div>
  )
}
