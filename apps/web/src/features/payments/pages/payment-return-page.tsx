import * as React from "react"
import { useParams } from "@tanstack/react-router"
import { CircleCheck, Clock, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMoney } from "@/lib/format"
import { useMyPayments } from "../api"

const SETTLING = new Set(["PENDING", "AUTHORIZED"])
const FAILED = new Set(["FAILED", "EXPIRED", "CANCELLED"])

/**
 * Back from the provider. Settlement arrives by webhook, so this polls for a
 * short while and never claims success before the payment says PAID.
 */
export function PaymentReturnPage() {
  const { t } = useTranslation("payments")
  const params = useParams({ strict: false }) as { paymentId?: string }
  const [polls, setPolls] = React.useState(true)
  const payments = useMyPayments(polls)
  React.useEffect(() => {
    const handle = setTimeout(() => setPolls(false), 30_000)
    return () => clearTimeout(handle)
  }, [])

  const payment = params.paymentId
    ? payments.data?.find((candidate) => candidate.id === params.paymentId)
    : payments.data?.[0]
  const settling = !!payment && SETTLING.has(payment.status)

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("return.title")} />
      <div aria-live="polite" className="flex flex-col gap-4">
        {payments.isPending ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : !payment ? (
          <Alert>
            <Clock />
            <AlertTitle>{t("return.unknown")}</AlertTitle>
            <AlertDescription>{t("return.unknownBody")}</AlertDescription>
          </Alert>
        ) : payment.status === "PAID" ? (
          <Alert>
            <CircleCheck />
            <AlertTitle>{t("return.paid")}</AlertTitle>
            <AlertDescription>
              {t("return.paidBody", {
                amount: formatMoney(payment.amountCents, payment.currency),
              })}
            </AlertDescription>
          </Alert>
        ) : FAILED.has(payment.status) ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>{t("return.failed")}</AlertTitle>
            <AlertDescription>{t("return.failedBody")}</AlertDescription>
          </Alert>
        ) : (
          <Alert>
            <Clock />
            <AlertTitle>{t("return.pending")}</AlertTitle>
            <AlertDescription>
              {settling && !polls
                ? t("return.pendingLong")
                : t("return.pendingBody")}
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap gap-2">
          <ButtonLink to="/payments">
            {payment && FAILED.has(payment.status)
              ? t("return.tryAgain")
              : t("return.back")}
          </ButtonLink>
        </div>
      </div>
    </div>
  )
}
