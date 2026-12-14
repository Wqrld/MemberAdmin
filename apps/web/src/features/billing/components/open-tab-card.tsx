import { Link } from "@tanstack/react-router"
import { CalendarClock, Landmark, Mail, ReceiptText } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useModule } from "@/app/modules"
import { useTenant } from "@/app/tenant"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMoney } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useMyTab, type MyTab } from "../api"

/** `YYYY-MM-DD` (a calendar day, no time) for display. */
function billingDay(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`))
}

/**
 * The member's open activity tab: what is on it, when it is billed and how it
 * will be collected. Used on `/payments` (full) and the dashboard (compact).
 *
 * Renders nothing when the association does not use a tab and nothing is on
 * it, so associations that collect straight away never see the concept.
 */
export function OpenTabCard({
  compact = false,
  hideWhenEmpty = false,
  className,
}: {
  compact?: boolean
  hideWhenEmpty?: boolean
  className?: string
}) {
  const { t } = useTranslation("billing")
  const tab = useMyTab()

  if (tab.isError) {
    return compact ? null : (
      <ErrorState
        title={t("tab.loadError")}
        error={tab.error}
        onRetry={() => void tab.refetch()}
      />
    )
  }
  if (tab.isPending) {
    return compact ? null : (
      <Skeleton className="h-40 w-full rounded-xl" aria-busy />
    )
  }
  const data = tab.data
  if (data.items.length === 0 && (data.mode === "OFF" || hideWhenEmpty))
    return null
  return <TabCard tab={data} compact={compact} className={className} />
}

function TabCard({
  tab,
  compact,
  className,
}: {
  tab: MyTab
  compact: boolean
  className?: string | undefined
}) {
  const { t } = useTranslation("billing")
  const { timezone } = useTenant()
  const sepa = useModule("sepa")
  const shown = compact ? tab.items.slice(0, 3) : tab.items
  const hidden = tab.items.length - shown.length
  const laterCents = tab.totalCents - tab.billableCents
  const empty = tab.items.length === 0

  const activityDay = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), {
      day: "numeric",
      month: "short",
      timeZone: timezone,
    }).format(new Date(iso))

  return (
    <Card className={className} data-testid="open-tab">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ReceiptText className="size-4 text-muted-foreground" aria-hidden />
          {t("tab.title")}
        </CardTitle>
        {!compact ? (
          <CardDescription>{t(`tab.how.${tab.mode}`)}</CardDescription>
        ) : null}
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {empty ? (
          <div className="flex flex-col gap-0.5 text-sm">
            <span className="font-medium">{t("tab.empty")}</span>
            <span className="text-muted-foreground">{t("tab.emptyBody")}</span>
          </div>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-muted-foreground">
                {t("tab.total")}
              </span>
              <span
                className="font-heading text-2xl font-semibold tracking-tight tabular-nums"
                data-testid="open-tab-total"
              >
                {formatMoney(tab.totalCents, tab.currency)}
              </span>
            </div>

            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {shown.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start justify-between gap-3 px-3 py-2.5"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-medium">
                      {item.activityTitle ?? item.description}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {item.startsAt ? (
                        <span>{activityDay(item.startsAt)}</span>
                      ) : null}
                      {item.guestCount > 0 ? (
                        <span>
                          {t("tab.guests", { count: item.guestCount })}
                        </span>
                      ) : null}
                      {item.kind === "CREDIT" ? (
                        <Badge variant="outline" title={t("tab.creditHint")}>
                          {t("tab.credit")}
                        </Badge>
                      ) : !item.billable ? (
                        <Badge variant="secondary" title={t("tab.laterHint")}>
                          {t("tab.later")}
                        </Badge>
                      ) : null}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 tabular-nums",
                      item.amountCents < 0 && "text-muted-foreground"
                    )}
                  >
                    {formatMoney(item.amountCents, tab.currency)}
                  </span>
                </li>
              ))}
              {hidden > 0 ? (
                <li className="px-3 py-2 text-xs text-muted-foreground">
                  {t("tab.more", { count: hidden })}
                </li>
              ) : null}
            </ul>
          </>
        )}

        <div className="flex flex-col gap-2 text-sm">
          <p className="flex items-start gap-2">
            <CalendarClock
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="flex flex-col">
              <span className="font-medium">
                {tab.mode === "MANUAL"
                  ? t("tab.nextManual")
                  : tab.nextBillingDate
                    ? t("tab.next", { date: billingDay(tab.nextBillingDate) })
                    : t("tab.nextNone")}
              </span>
              {!empty && tab.billableCents > 0 && !tab.belowMinimum ? (
                <span className="text-muted-foreground">
                  {t("tab.nextAmount", {
                    amount: formatMoney(tab.billableCents, tab.currency),
                  })}
                </span>
              ) : null}
              {tab.belowMinimum ? (
                <span className="text-muted-foreground">
                  {t("tab.belowMinimum", {
                    amount: formatMoney(tab.minimumCents, tab.currency),
                  })}
                </span>
              ) : null}
              {!compact && laterCents > 0 ? (
                <span className="text-muted-foreground">
                  {t("tab.laterAmount", {
                    amount: formatMoney(laterCents, tab.currency),
                  })}
                </span>
              ) : null}
            </span>
          </p>
          <p className="flex items-start gap-2">
            {tab.collectionMethod === "DIRECT_DEBIT" ? (
              <Landmark
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            ) : (
              <Mail
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden
              />
            )}
            <span>{t(`tab.method.${tab.collectionMethod}`)}</span>
          </p>
          {!compact && tab.collectionMethod === "PAYMENT_LINK" && sepa ? (
            <Link to="/profile/mandate" className="text-xs underline">
              {t("tab.setUpDebit")}
            </Link>
          ) : null}
        </div>
      </CardContent>

      {compact ? (
        <CardFooter>
          <ButtonLink to="/payments" variant="outline" className="w-full">
            {t("tab.seeAll")}
          </ButtonLink>
        </CardFooter>
      ) : null}
    </Card>
  )
}
