import * as React from "react"
import { useParams } from "@tanstack/react-router"
import { Ban, CircleCheck, Clock, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { ErrorState } from "@/components/error-state"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"
import { formatMoney } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import { usePayInfo, type PayInfo } from "../api"

function day(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value))
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-5 p-4 py-10">
      {children}
    </div>
  )
}

function Summary({ info }: { info: PayInfo }) {
  const { t } = useTranslation("payments")
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <span className="text-sm text-muted-foreground">{info.association}</span>
      <span className="font-medium">
        {info.description ?? t("pay.invoice")}{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          {info.invoiceNumber}
        </span>
      </span>
      <span className="font-heading text-3xl font-semibold tabular-nums">
        {formatMoney(
          info.openCents > 0 ? info.openCents : info.totalCents,
          info.currency
        )}
      </span>
      <span className="text-sm text-muted-foreground">
        {t("pay.dueOn", { date: day(info.dueAt) })}
      </span>
    </div>
  )
}

function Problem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation("payments")
  if (isApiError(error) && error.status === 404)
    return (
      <ErrorState
        title={t("pay.notFound")}
        description={t("pay.notFoundBody")}
      />
    )
  return <ErrorState error={error} onRetry={onRetry} />
}

function Status({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode
  title: string
  body: string
}) {
  return (
    <div aria-live="polite" className="flex items-start gap-3">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="flex flex-col gap-0.5">
        <h1 className="font-heading text-xl font-semibold">{title}</h1>
        <p className="text-muted-foreground">{body}</p>
      </div>
    </div>
  )
}

function useToken(): string {
  return (useParams({ strict: false }) as { token: string }).token
}

/** `/pay/:token` — the page an invoice email links to. */
export function PayPage() {
  const { t } = useTranslation("payments")
  const token = useToken()
  const info = usePayInfo(token, false)
  return (
    <Shell>
      {info.isError ? (
        <Problem error={info.error} onRetry={() => void info.refetch()} />
      ) : !info.data ? (
        <Skeleton className="h-52 w-full rounded-xl" aria-busy />
      ) : (
        <>
          <Summary info={info.data} />
          <PayAction info={info.data} token={token} />
          <p className="text-xs text-muted-foreground">{t("pay.secure")}</p>
        </>
      )}
    </Shell>
  )
}

function PayAction({
  info,
  token,
  retry,
}: {
  info: PayInfo
  token: string
  retry?: boolean
}) {
  const { t } = useTranslation("payments")
  if (info.status === "PAID")
    return (
      <Status
        icon={<CircleCheck className="size-6" />}
        title={t("pay.alreadyPaid")}
        body={t("pay.alreadyPaidBody")}
      />
    )
  if (info.status === "VOID" || info.status === "CREDITED")
    return (
      <Status
        icon={<Ban className="size-6 text-muted-foreground" />}
        title={t("pay.void")}
        body={t("pay.voidBody")}
      />
    )
  return (
    <a
      href={`/api/pay/${token}`}
      className={buttonVariants({ size: "lg", className: "h-11" })}
    >
      {retry ? t("pay.retry") : t("pay.payIdeal")}
    </a>
  )
}

/** `/pay/:token/return` — where the provider sends the payer back to. */
export function PayReturnPage() {
  const { t } = useTranslation("payments")
  const token = useToken()
  const tenant = useTenant()
  // Poll for a while: the provider confirms by webhook, usually within seconds.
  const [stopped] = useStopAfter(40_000)
  const info = usePayInfo(token, !stopped)
  const data = info.data
  const paid = data?.status === "PAID"

  return (
    <Shell>
      {info.isError ? (
        <Problem error={info.error} onRetry={() => void info.refetch()} />
      ) : !data ? (
        <Skeleton className="h-52 w-full rounded-xl" aria-busy />
      ) : (
        <>
          {paid ? (
            <Status
              icon={<CircleCheck className="size-6" />}
              title={t("pay.paidTitle")}
              body={t("pay.paidBody", { name: tenant.name })}
            />
          ) : data.status === "VOID" || data.status === "CREDITED" ? (
            <Status
              icon={<Ban className="size-6 text-muted-foreground" />}
              title={t("pay.void")}
              body={t("pay.voidBody")}
            />
          ) : stopped || data.lastPaymentStatus === "FAILED" ? (
            <Status
              icon={<TriangleAlert className="size-6 text-destructive" />}
              title={t("pay.notPaidTitle")}
              body={t("pay.notPaidBody")}
            />
          ) : (
            <Status
              icon={<Clock className="size-6" />}
              title={t("pay.pendingTitle")}
              body={t("pay.pendingBody")}
            />
          )}
          <Summary info={data} />
          {!paid && (stopped || data.lastPaymentStatus === "FAILED") ? (
            <PayAction info={data} token={token} retry />
          ) : null}
        </>
      )}
    </Shell>
  )
}

function useStopAfter(ms: number): [boolean] {
  const [stopped, setStopped] = React.useState(false)
  React.useEffect(() => {
    const handle = setTimeout(() => setStopped(true), ms)
    return () => clearTimeout(handle)
  }, [ms])
  return [stopped]
}
