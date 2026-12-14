import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import { ArrowLeft, Download, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { toastError } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import {
  salesCsvUrl,
  useRefundTicketOrder,
  useTicketSales,
  type TicketSalesView,
} from "../api"

type Order = TicketSalesView["orders"][number]

function Stat({
  label,
  value,
  testId,
}: {
  label: string
  value: string
  testId?: string
}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums" data-testid={testId}>
        {value}
      </span>
    </div>
  )
}

const statusVariant = (order: Order) =>
  order.refundNeeded
    ? "destructive"
    : order.status === "PAID"
      ? "default"
      : order.status === "PENDING"
        ? "secondary"
        : "outline"

/** `/admin/activities/:id/tickets`: sold per type, revenue, orders with refund. */
export function TicketSalesPage() {
  const { t } = useTranslation("tickets")
  const { id = "" } = useParams({ strict: false }) as { id?: string }
  const sales = useTicketSales(id)
  const refund = useRefundTicketOrder()
  const [target, setTarget] = React.useState<{
    order: Order
    manual: boolean
  } | null>(null)
  const [reason, setReason] = React.useState("")
  const data = sales.data
  const money = (cents: number) =>
    formatMoney(cents, data?.totals.currency ?? "EUR")
  const when = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso))

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <div>
        <Link
          to="/admin/activities/$id"
          params={{ id } as never}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft data-icon="inline-start" />
          {data?.activity.title ?? t("sales.back")}
        </Link>
      </div>
      <PageHeader
        title={t("sales.title")}
        description={data?.activity.title}
        actions={
          <a
            href={salesCsvUrl(id)}
            download
            className={buttonVariants({ variant: "outline" })}
          >
            <Download data-icon="inline-start" />
            {t("sales.export")}
          </a>
        }
      />

      {sales.isError ? (
        <ErrorState error={sales.error} onRetry={() => void sales.refetch()} />
      ) : !data ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {data.totals.refundsNeeded > 0 ? (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertDescription>
                {t("sales.refundsNeeded", { count: data.totals.refundsNeeded })}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat
              label={t("sales.sold")}
              value={String(data.totals.soldTickets)}
              testId="sales-sold"
            />
            <Stat
              label={t("sales.revenue")}
              value={money(data.totals.grossCents)}
              testId="sales-revenue"
            />
            <Stat
              label={t("sales.refunded")}
              value={money(data.totals.refundedCents)}
            />
            <Stat label={t("sales.net")} value={money(data.totals.netCents)} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t("sales.types")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {t("sales.capacity")}:{" "}
                {data.activity.capacity === null
                  ? t("sales.unlimited", {
                      taken: data.activity.registeredCount,
                    })
                  : t("sales.capacityValue", {
                      taken: data.activity.registeredCount,
                      capacity: data.activity.capacity,
                    })}
              </p>
              {data.types.map((type) => (
                <div
                  key={type.id}
                  className="flex flex-col gap-1.5"
                  data-testid="sales-type"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">
                      {type.name}
                      {type.archivedAt ? (
                        <Badge variant="outline" className="ml-2">
                          {t("types.remove")}
                        </Badge>
                      ) : null}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {type.quota === null
                        ? t("sales.perTypeNoQuota", { sold: type.soldCount })
                        : t("sales.perType", {
                            sold: type.soldCount,
                            quota: type.quota,
                          })}
                      {type.heldCount > 0 ? ` (+${type.heldCount})` : ""}
                      {" · "}
                      {money(type.revenueCents)}
                    </span>
                  </div>
                  {type.quota ? (
                    <Progress
                      value={Math.min(100, (100 * type.soldCount) / type.quota)}
                      aria-label={type.name}
                    />
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("sales.orders")}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.orders.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("sales.noOrders")}
                </p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {data.orders.map((order) => (
                    <li
                      key={order.id}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
                      data-testid="sales-order"
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">
                            {order.purged ? t("sales.purged") : order.buyerName}
                          </span>
                          {order.memberId ? (
                            <Badge variant="outline">{t("sales.member")}</Badge>
                          ) : null}
                          <Badge variant={statusVariant(order)}>
                            {order.refundNeeded
                              ? t("sales.refundNeeded")
                              : order.payment?.refundStatus &&
                                  order.status === "CANCELLED"
                                ? t(
                                    `sales.refundStatus.${order.payment.refundStatus}`
                                  )
                                : t(`sales.status.${order.status}`)}
                          </Badge>
                          {order.checkedInAt ? (
                            <Badge variant="secondary">
                              {t("sales.checkedIn")}
                            </Badge>
                          ) : null}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {order.reference} · {order.quantity} ×{" "}
                          {order.ticketTypeName} ·{" "}
                          <span className="tabular-nums">
                            {money(order.totalCents)}
                          </span>
                          {order.buyerEmail ? ` · ${order.buyerEmail}` : ""}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {when(order.paidAt ?? order.createdAt)}
                        </span>
                      </div>
                      <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
                        {order.status === "PAID" && order.totalCents > 0 ? (
                          <Button
                            variant="outline"
                            size="lg"
                            onClick={() => setTarget({ order, manual: false })}
                          >
                            {t("sales.refund")}
                          </Button>
                        ) : order.refundNeeded ? (
                          <div className="flex gap-2">
                            <Button
                              size="lg"
                              onClick={() =>
                                setTarget({ order, manual: false })
                              }
                            >
                              {t("sales.retryRefund")}
                            </Button>
                            <Button
                              variant="outline"
                              size="lg"
                              onClick={() => setTarget({ order, manual: true })}
                            >
                              {t("sales.markRefunded")}
                            </Button>
                          </div>
                        ) : null}
                      </Can>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={!!target}
        onOpenChange={(open) => {
          if (!open) {
            setTarget(null)
            setReason("")
          }
        }}
        title={
          target
            ? t(target.manual ? "sales.manualTitle" : "sales.refundTitle", {
                reference: target.order.reference,
              })
            : ""
        }
        description={
          target ? (
            <div className="flex flex-col gap-3">
              <p>
                {target.manual
                  ? t("sales.manualBody")
                  : t("sales.refundBody", {
                      count: target.order.quantity,
                      amount: money(target.order.totalCents),
                    })}
              </p>
              {target.order.status === "PAID" ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="refund-reason">{t("sales.reason")}</Label>
                  <Input
                    id="refund-reason"
                    value={reason}
                    maxLength={300}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            ""
          )
        }
        confirmLabel={
          target?.manual ? t("sales.markRefunded") : t("sales.refund")
        }
        pending={refund.isPending}
        onConfirm={() =>
          target &&
          refund.mutate(
            {
              id: target.order.id,
              manual: target.manual,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            },
            {
              onSuccess: () => {
                toast.success(t("sales.refunded_ok"))
                setTarget(null)
                setReason("")
              },
              onError: toastError,
            }
          )
        }
      />
    </div>
  )
}
