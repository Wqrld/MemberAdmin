import * as React from "react"
import { Link, useParams, useSearch } from "@tanstack/react-router"
import {
  CircleCheck,
  CircleX,
  Clock,
  Loader2,
  MapPin,
  TicketX,
  TriangleAlert,
  Users,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { BrandMark } from "@/components/brand-mark"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { LanguageSwitch } from "@/components/language-switch"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"
import { formatMoney, formatWhen } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { TicketQr } from "@/features/checkin/components/ticket-qr"
import {
  useRetryTicketPayment,
  useTicketOrder,
  type TicketOrderPublicView,
} from "../api"

/** How long the return page polls for the webhook before it offers "check again". */
const POLL_MS = 40_000

/**
 * `/tickets/:orderToken`: the buyer's ticket (no account). Also Mollie's
 * return page: while the order waits for payment it polls, then shows the QR.
 */
export function TicketOrderPage() {
  const { t } = useTranslation("tickets")
  const tenant = useTenant()
  const { orderToken = "" } = useParams({ strict: false }) as {
    orderToken?: string
  }
  const [polling, setPolling] = React.useState(true)
  React.useEffect(() => {
    const handle = setTimeout(() => setPolling(false), POLL_MS)
    return () => clearTimeout(handle)
  }, [])
  const query = useTicketOrder(orderToken, polling)
  const order = query.data

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="flex h-14 items-center gap-3 border-b bg-background px-4">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <BrandMark name={tenant.name} logoUrl={tenant.branding.logoUrl} />
          <span className="truncate font-medium">{tenant.name}</span>
        </Link>
        <div className="ml-auto">
          <LanguageSwitch />
        </div>
      </header>
      <main className="flex flex-1 flex-col items-center px-4 py-6">
        <div className="w-full max-w-sm">
          {query.isPending ? (
            <div
              className="flex flex-col items-center gap-4 rounded-2xl border bg-card p-6"
              aria-busy
            >
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-8 w-3/4" />
              <Skeleton className="aspect-square w-full max-w-72 rounded-xl" />
            </div>
          ) : query.isError || !order ? (
            isApiError(query.error) && query.error.status === 404 ? (
              <EmptyState
                icon={TicketX}
                title={t("order.notFound.title")}
                description={t("order.notFound.body")}
              />
            ) : (
              <ErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
              />
            )
          ) : (
            <OrderBody
              order={order}
              token={orderToken}
              polling={polling}
              onCheckAgain={() => {
                setPolling(true)
                void query.refetch()
                setTimeout(() => setPolling(false), POLL_MS)
              }}
            />
          )}
        </div>
      </main>
    </div>
  )
}

function Banner({
  tone,
  icon: Icon,
  title,
  children,
}: {
  tone: "success" | "warning" | "error" | "info"
  icon: React.ComponentType<{ className?: string }>
  title: string
  children?: React.ReactNode
}) {
  return (
    <div
      role="status"
      data-tone={tone}
      className={cn(
        "flex w-full flex-col gap-1 rounded-xl border px-3 py-2.5 text-left text-sm",
        tone === "success" &&
          "border-emerald-600/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
        tone === "warning" &&
          "border-amber-600/30 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
        tone === "error" &&
          "border-destructive/30 bg-destructive/10 text-destructive",
        tone === "info" && "bg-muted/60"
      )}
    >
      <p className="flex items-center gap-2 font-medium">
        <Icon
          className={cn(
            "size-4 shrink-0",
            tone === "info" && "motion-safe:animate-spin"
          )}
          aria-hidden
        />
        {title}
      </p>
      {children ? <div className="text-pretty">{children}</div> : null}
    </div>
  )
}

function OrderBody({
  order,
  token,
  polling,
  onCheckAgain,
}: {
  order: TicketOrderPublicView
  token: string
  polling: boolean
  onCheckAgain: () => void
}) {
  const { t } = useTranslation("tickets")
  const search = useSearch({ strict: false }) as { return?: unknown }
  const retry = useRetryTicketPayment(token)
  const holdUntil = new Intl.DateTimeFormat(intlLocale(), {
    timeStyle: "short",
    timeZone: order.activity.timezone,
  }).format(new Date(order.holdExpiresAt))
  const amount = formatMoney(order.totalCents, order.currency)

  const payAgain = () =>
    retry.mutate(undefined, {
      onSuccess: (result) => {
        if (result.status === "checkout")
          window.location.assign(result.checkoutUrl)
        else onCheckAgain()
      },
    })

  let banner: React.ReactNode
  if (order.status === "PAID") {
    banner = order.checkedInAt ? (
      <Banner tone="success" icon={CircleCheck} title={t("order.checkedIn")} />
    ) : search.return ? (
      <Banner tone="success" icon={CircleCheck} title={t("order.paidTitle")} />
    ) : null
  } else if (order.status === "PENDING") {
    if (order.payment === "FAILED" && order.canRetry) {
      banner = (
        <Banner
          tone="error"
          icon={TriangleAlert}
          title={t("order.failedTitle")}
        >
          {t("order.failedBody", { time: holdUntil })}
        </Banner>
      )
    } else if (polling) {
      banner = (
        <Banner tone="info" icon={Loader2} title={t("order.pendingTitle")}>
          {t("order.pendingBody")}
        </Banner>
      )
    } else {
      banner = (
        <Banner
          tone="warning"
          icon={Clock}
          title={t("order.stillPendingTitle")}
        >
          {t("order.stillPendingBody", { time: holdUntil })}
        </Banner>
      )
    }
  } else if (order.status === "EXPIRED") {
    banner = (
      <Banner tone="warning" icon={Clock} title={t("order.expiredTitle")}>
        {t("order.expiredBody")}
      </Banner>
    )
  } else {
    banner = (
      <Banner tone="error" icon={CircleX} title={t("order.cancelledTitle")}>
        {order.cancelReason ? (
          <p>
            {t(`order.cancelledReason.${order.cancelReason}`, {
              defaultValue: "",
            })}
          </p>
        ) : null}
        {order.refund ? (
          <p>
            {t(`order.refund.${order.refund.status}`, {
              amount: formatMoney(order.refund.amountCents, order.currency),
            })}
          </p>
        ) : null}
      </Banner>
    )
  }

  return (
    <article
      className="flex flex-col items-center gap-5 rounded-2xl border bg-card p-5 text-center shadow-sm"
      aria-labelledby="ticket-holder"
      data-status={order.status}
      data-testid="ticket-order"
    >
      <div className="flex flex-col gap-1">
        {order.firstName ? (
          <p className="text-sm text-muted-foreground">
            {t("order.ticketFor")}
          </p>
        ) : null}
        <h1
          id="ticket-holder"
          className="font-heading text-3xl font-semibold tracking-tight text-balance"
        >
          {order.firstName || t("order.yourTicket")}
        </h1>
      </div>

      {banner}

      {order.status === "PAID" && order.qrPayload ? (
        <TicketQr
          value={order.qrPayload}
          label={t("order.qrLabel", { title: order.activity.title })}
        />
      ) : null}

      {order.status === "PENDING" &&
      (order.payment === "FAILED" || !polling) &&
      order.canRetry ? (
        <div className="flex w-full flex-col gap-2">
          <Button
            size="lg"
            className="h-12 w-full text-base"
            onClick={payAgain}
            disabled={retry.isPending}
          >
            {t("order.retry")}
          </Button>
          <Button
            variant="outline"
            className="h-11 w-full"
            onClick={onCheckAgain}
          >
            {t("order.checkAgain")}
          </Button>
        </div>
      ) : null}

      <div className="flex w-full flex-col gap-2 border-t pt-4 text-left">
        <h2 className="font-heading text-lg font-semibold text-balance">
          {order.activity.title}
        </h2>
        {order.activity.status === "CANCELLED" &&
        order.status !== "CANCELLED" ? (
          <p className="text-sm text-destructive">
            {t("order.activityCancelled")}
          </p>
        ) : null}
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" aria-hidden />
          <span className="capitalize">
            {formatWhen(
              new Date(order.activity.startsAt),
              new Date(order.activity.endsAt),
              order.activity.timezone
            )}
          </span>
        </p>
        {order.activity.locationName ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <MapPin className="size-4 shrink-0" aria-hidden />
            {order.activity.locationName}
          </p>
        ) : null}
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users className="size-4 shrink-0" aria-hidden />
          {t("order.count", {
            count: order.quantity,
            type: order.ticketTypeName,
          })}
          {order.status === "PAID" && order.totalCents > 0 ? (
            <span className="ml-auto tabular-nums">
              {t("order.paid", { amount })}
            </span>
          ) : null}
        </p>
      </div>
      {order.status === "PAID" ? (
        <p className="text-xs text-muted-foreground">{t("order.paidHint")}</p>
      ) : null}
      {order.status === "EXPIRED" ? (
        <ButtonLink
          to={`/activities/${order.activity.id}` as never}
          variant="outline"
          className="h-11 w-full"
        >
          {t("order.buyAgain")}
        </ButtonLink>
      ) : null}
    </article>
  )
}
