import { Link } from "@tanstack/react-router"
import { CircleCheck, FileText, Landmark, Wallet } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { formatMoney, formatRelativeDays } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import {
  useLooseCharges,
  useMyInvoiceDetail,
  useMyInvoices,
  useMyMandate,
  usePayCharge,
  usePayInvoice,
  type MyInvoice,
  type OpenCharge,
} from "../api"
import { useModule } from "@/app/modules"
import { OpenTabCard } from "@/features/billing/components/open-tab-card"

function day(value: string | null | undefined): string {
  if (!value) return "—"
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value))
}

const isOpen = (invoice: MyInvoice) =>
  invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID"

export function PaymentsPage() {
  const { t } = useTranslation("payments")
  const invoices = useMyInvoices()
  const loose = useLooseCharges()
  const mandate = useMyMandate()

  const open = (invoices.data ?? []).filter(isOpen)
  const history = (invoices.data ?? []).filter((invoice) => !isOpen(invoice))
  const totalOpen =
    open.reduce((sum, invoice) => sum + invoice.openCents, 0) +
    (loose.data ?? []).reduce(
      (sum, charge) => sum + charge.amountCents - charge.paidCents,
      0
    )
  const currency = open[0]?.currency ?? loose.data?.[0]?.currency ?? "EUR"
  const hasMandate = mandate.data?.mandate?.status === "ACTIVE"
  const error = invoices.error ?? loose.error

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("title")} description={t("description")} />

      {error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void invoices.refetch()
            void loose.refetch()
          }}
        />
      ) : invoices.isPending || loose.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      ) : (
        <>
          {open.length + (loose.data?.length ?? 0) === 0 ? (
            <EmptyState
              icon={CircleCheck}
              title={t("clear")}
              description={t("clearBody")}
            />
          ) : (
            <section aria-labelledby="pay-open" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2
                  id="pay-open"
                  className="font-heading text-lg font-semibold"
                >
                  {t("toPay")}
                </h2>
                <span className="font-heading text-xl font-semibold tabular-nums">
                  {formatMoney(totalOpen, currency)}
                </span>
              </div>
              <ul className="flex flex-col gap-3">
                {open.map((invoice) => (
                  <li key={invoice.id}>
                    <InvoiceCard invoice={invoice} />
                  </li>
                ))}
                {(loose.data ?? []).map((charge) => (
                  <li key={charge.id}>
                    <ChargeCard charge={charge} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <OpenTabCard />

          {!hasMandate && open.length > 0 && mandate.data?.creditor.ready ? (
            <div className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <Landmark className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="flex flex-col">
                  <span className="font-medium">{t("mandateNudge")}</span>
                  <span className="text-sm text-muted-foreground">
                    {t("mandateNudgeBody")}
                  </span>
                </div>
              </div>
              <ButtonLink to="/profile/mandate" variant="outline">
                {t("mandateNudgeAction")}
              </ButtonLink>
            </div>
          ) : null}

          {history.length > 0 ? (
            <section aria-labelledby="pay-hist" className="flex flex-col gap-3">
              <h2 id="pay-hist" className="font-heading text-lg font-semibold">
                {t("history")}
              </h2>
              <ul className="flex flex-col divide-y rounded-xl border bg-card">
                {history.map((invoice) => (
                  <li key={invoice.id}>
                    <HistoryRow invoice={invoice} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  )
}

function PdfLink({ invoice }: { invoice: MyInvoice }) {
  const { t } = useTranslation("payments")
  return (
    <a
      href={`/api/billing/invoices/${invoice.id}/pdf`}
      target="_blank"
      rel="noreferrer"
      className={buttonVariants({ variant: "ghost", size: "sm" })}
    >
      <FileText data-icon="inline-start" />
      {t("pdf")}
    </a>
  )
}

function TabSourceBadge({ invoice }: { invoice: MyInvoice }) {
  const { t } = useTranslation("billing")
  if (invoice.source !== "TAB") return null
  return <Badge variant="outline">{t("chargeSource.TAB")}</Badge>
}

function InvoiceCard({ invoice }: { invoice: MyInvoice }) {
  const { t } = useTranslation("payments")
  const pay = usePayInvoice()
  const online = useModule("onlinePayments")
  const sepa = useModule("sepa")
  const direct = invoice.collectionMethod === "DIRECT_DEBIT"
  const due = new Date(invoice.dueAt)
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">
            {invoice.description ?? t("invoice")}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            {t("number", { number: invoice.number })}
          </span>
        </div>
        <span className="font-heading text-lg font-semibold tabular-nums">
          {formatMoney(invoice.openCents, invoice.currency)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {invoice.overdue ? (
          <Badge variant="destructive">{t("overdue")}</Badge>
        ) : (
          <Badge variant="secondary">{t("open")}</Badge>
        )}
        <TabSourceBadge invoice={invoice} />
        {invoice.status === "PARTIALLY_PAID" ? (
          <Badge variant="outline">
            {t("partlyPaid", {
              amount: formatMoney(invoice.paidCents, invoice.currency),
            })}
          </Badge>
        ) : null}
        <span
          className={
            invoice.overdue ? "text-destructive" : "text-muted-foreground"
          }
        >
          {t("dueOn", { date: day(invoice.dueAt) })} · {formatRelativeDays(due)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {invoice.collectionFailed ? (
          <p className="flex flex-col gap-1 text-sm text-destructive">
            <span className="flex items-center gap-2">
              <Landmark className="size-4" />
              {t("debitFailed")}
            </span>
            <span className="text-muted-foreground">
              {t("debitFailedBody", { number: invoice.number })}
            </span>
          </p>
        ) : null}
        {direct ? (
          <p className="flex items-center gap-2 text-sm">
            <Landmark className="size-4 text-muted-foreground" />
            {t("willDebit")}
          </p>
        ) : null}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <PdfLink invoice={invoice} />
          {online ? (
            <Button
              variant={direct ? "outline" : "default"}
              disabled={pay.isPending}
              onClick={() => pay.mutate(invoice.id)}
            >
              {pay.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Wallet data-icon="inline-start" />
              )}
              {direct ? t("payNowInstead") : t("payIdeal")}
            </Button>
          ) : null}
        </div>
      </div>
      {!direct && sepa ? (
        <p className="text-xs text-muted-foreground">
          <Link to="/profile/mandate" className="underline">
            {t("setUpDebit")}
          </Link>
        </p>
      ) : null}
    </div>
  )
}

function ChargeCard({ charge }: { charge: OpenCharge }) {
  const { t } = useTranslation("payments")
  const pay = usePayCharge()
  const online = useModule("onlinePayments")
  const open = charge.amountCents - charge.paidCents
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="font-medium">{charge.description}</span>
          {charge.dueAt ? (
            <span className="text-sm text-muted-foreground">
              {t("dueOn", { date: day(charge.dueAt) })}
            </span>
          ) : null}
        </div>
        <span className="font-heading text-lg font-semibold tabular-nums">
          {formatMoney(open, charge.currency)}
        </span>
      </div>
      {online ? (
        <div className="flex justify-end">
          <Button
            disabled={pay.isPending}
            onClick={() => pay.mutate(charge.id)}
          >
            {pay.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <Wallet data-icon="inline-start" />
            )}
            {t("payIdeal")}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function HistoryRow({ invoice }: { invoice: MyInvoice }) {
  const { t } = useTranslation("payments")
  const paid = invoice.status === "PAID"
  const detail = useMyInvoiceDetail(invoice.id, paid)
  const debit = detail.data?.payments.find(
    (payment) => payment.provider === "SEPA_DIRECT_DEBIT" && payment.paidAt
  )
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
      <div className="flex min-w-0 flex-col">
        <span className="font-medium">
          {invoice.description ?? t("invoice")}{" "}
          <span className="font-normal text-muted-foreground tabular-nums">
            {invoice.number}
          </span>{" "}
          <TabSourceBadge invoice={invoice} />
        </span>
        <span className="text-muted-foreground">
          {paid
            ? debit
              ? t("collectedOn", { date: day(debit.paidAt) })
              : t("paidOn", { date: day(invoice.paidAt) })
            : t(`status.${invoice.status}`)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular-nums">
          {formatMoney(invoice.totalCents, invoice.currency)}
        </span>
        <PdfLink invoice={invoice} />
      </div>
    </div>
  )
}
