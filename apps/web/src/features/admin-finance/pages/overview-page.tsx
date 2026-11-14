import { Link } from "@tanstack/react-router"
import {
  CalendarClock,
  CircleAlert,
  FileSpreadsheet,
  Landmark,
  TriangleAlert,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useOverview } from "../api"
import { Stat } from "../components/bits"
import { JournalDownload } from "../components/journal-download"
import { fmtDay } from "../lib"

export function FinanceOverviewPage() {
  const { t } = useTranslation("admin-finance")
  const overview = useOverview()
  const data = overview.data

  const card = (
    to: string,
    search: Record<string, unknown> | undefined,
    content: React.ReactNode,
    attention = false
  ) => (
    <Link
      to={to as never}
      {...(search ? { search: search as never } : {})}
      className={cn(
        "block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      )}
    >
      <Card
        className={cn(
          "h-full transition-colors hover:bg-muted/40",
          attention && "ring-destructive/40"
        )}
      >
        <CardContent>{content}</CardContent>
      </Card>
    </Link>
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("overview.title")}
        description={
          data
            ? t("overview.period", {
                from: fmtDay(data.period.from),
                to: fmtDay(data.period.to),
              })
            : t("overview.description")
        }
        actions={
          <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
            <ButtonLink to="/admin/finance/runs" variant="outline">
              <CalendarClock data-icon="inline-start" />
              {t("overview.startRun")}
            </ButtonLink>
            <ButtonLink to="/admin/finance/bank" variant="outline">
              <FileSpreadsheet data-icon="inline-start" />
              {t("overview.uploadBank")}
            </ButtonLink>
          </Can>
        }
      />

      {overview.isError ? (
        <ErrorState
          error={overview.error}
          onRetry={() => void overview.refetch()}
        />
      ) : !data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          {!data.directDebitReady ? (
            <Alert>
              <Landmark />
              <AlertTitle>{t("overview.ddNotReady")}</AlertTitle>
              <AlertDescription>
                {t("overview.ddNotReadyBody")}{" "}
                <Can permission={PERMISSIONS.SETTINGS_MANAGE}>
                  <Link
                    to={"/admin/settings/billing" as never}
                    className="underline"
                  >
                    {t("overview.ddSetUp")}
                  </Link>
                </Can>
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {card(
              "/admin/finance/invoices",
              { status: "OPEN" },
              <Stat
                label={t("overview.open")}
                value={formatMoney(data.openCents, data.currency)}
                hint={t("overview.openCount", { count: data.openCount })}
              />
            )}
            {card(
              "/admin/finance/debtors",
              { overdue: true },
              <Stat
                label={t("overview.overdue")}
                value={formatMoney(data.overdueCents, data.currency)}
                hint={t("overview.overdueCount", { count: data.overdueCount })}
                {...(data.overdueCents > 0 ? { tone: "warn" as const } : {})}
              />,
              data.overdueCents > 0
            )}
            {card(
              "/admin/finance/invoices",
              { status: "PAID" },
              <Stat
                label={t("overview.collected")}
                value={formatMoney(data.collectedCents, data.currency)}
                hint={t("overview.collectedCount", {
                  count: data.collectedCount,
                })}
              />
            )}
            {card(
              "/admin/finance/collections",
              undefined,
              <Stat
                label={t("overview.upcoming")}
                value={formatMoney(
                  data.upcomingCollectionsCents,
                  data.currency
                )}
                hint={t("overview.upcomingCount", {
                  count: data.upcomingCollectionsCount,
                })}
              />
            )}
            {card(
              "/admin/finance/bank",
              { tab: "unmatched" },
              <Stat
                label={t("overview.unmatched")}
                value={data.unmatchedBankLines}
                hint={
                  data.unmatchedBankLines > 0
                    ? t("overview.unmatchedHint", {
                        amount: formatMoney(
                          data.unmatchedBankCents,
                          data.currency
                        ),
                      })
                    : t("overview.unmatchedNone")
                }
                {...(data.unmatchedBankLines > 0
                  ? { tone: "warn" as const }
                  : {})}
              />,
              data.unmatchedBankLines > 0
            )}
            {card(
              "/admin/finance/debtors",
              { mandate: "without" },
              <Stat
                label={t("overview.noMandate")}
                value={data.openWithoutMandateCount}
                hint={t("overview.noMandateHint")}
              />
            )}
          </div>

          {data.overdueCount > 0 ? (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>
                {t("overview.overdueAlert", { count: data.overdueCount })}
              </AlertTitle>
              <AlertDescription>
                <Link
                  to="/admin/finance/debtors"
                  search={{ overdue: true } as never}
                  className="inline-flex items-center gap-1 underline"
                >
                  <CircleAlert className="size-3.5" />
                  {t("overview.seeDebtors")}
                </Link>
              </AlertDescription>
            </Alert>
          ) : null}
        </>
      )}

      <JournalDownload />
    </div>
  )
}
