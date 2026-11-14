import * as React from "react"
import { useSearch } from "@tanstack/react-router"
import { CircleCheck, Clock, Landmark, Mail, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { ButtonLink } from "@/components/button-link"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { formatMoney } from "@/lib/format"
import { useRetrySignupPayment, useSignupPayment } from "../api"

interface SubmittedSearch {
  status?: "ACTIVE" | "PENDING_APPROVAL"
  payment?: true
  mandate?: true
  t?: string
  embed?: true
}

function Step({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <li className="flex items-start gap-3">
      <Icon className="mt-0.5 size-5 shrink-0 text-[var(--brand-ink)]" />
      <span>{children}</span>
    </li>
  )
}

/** The iDEAL payment made on the form: paid, still settling, or failed with a retry. */
function PaymentCard({ token, embed }: { token: string; embed: boolean }) {
  const { t } = useTranslation("join")
  const [polling, setPolling] = React.useState(true)
  React.useEffect(() => {
    const handle = setTimeout(() => setPolling(false), 40_000)
    return () => clearTimeout(handle)
  }, [])
  const payment = useSignupPayment(token, polling)
  const retry = useRetrySignupPayment(token)
  const data = payment.data
  if (!data) return null
  const amount = formatMoney(data.amountCents, data.currency)
  const again = () =>
    retry.mutate(undefined, {
      onSuccess: (result) => {
        if (result.status === "checkout") {
          const target = embed ? (window.top ?? window) : window
          target.location.href = result.checkoutUrl
        } else void payment.refetch()
      },
    })

  if (data.status === "PAID")
    return (
      <Alert>
        <CircleCheck />
        <AlertTitle>{t("submitted.paidTitle")}</AlertTitle>
        <AlertDescription>
          {t("submitted.paidBody", { amount })}
        </AlertDescription>
      </Alert>
    )
  if (data.closed) return null
  if (data.status === "PENDING" && polling)
    return (
      <Alert aria-live="polite">
        <Clock />
        <AlertTitle>{t("submitted.pendingPayTitle")}</AlertTitle>
        <AlertDescription>{t("submitted.pendingPayBody")}</AlertDescription>
      </Alert>
    )
  return (
    <Alert variant={data.status === "FAILED" ? "destructive" : "default"}>
      <TriangleAlert />
      <AlertTitle>
        {data.status === "FAILED"
          ? t("submitted.failedTitle")
          : t("submitted.stillPendingTitle")}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>
          {data.status === "FAILED"
            ? t("submitted.failedBody", { amount })
            : t("submitted.stillPendingBody", { amount })}
        </span>
        <Button className="w-fit" onClick={again} disabled={retry.isPending}>
          {t("submitted.retry")}
        </Button>
        {retry.isError ? (
          <span role="alert">{t("submitted.retryError")}</span>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

/** The state comes from the signup response via the URL; reloading keeps the page honest. */
export function SubmittedPage() {
  const { t } = useTranslation("join")
  const tenant = useTenant()
  const search = useSearch({ strict: false }) as SubmittedSearch
  const pending = search.status !== "ACTIVE"
  const embed = search.embed === true

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 p-4 py-10">
      <div className="flex flex-col gap-3">
        <CircleCheck className="size-10 text-[var(--brand-ink)]" aria-hidden />
        <h1 className="font-heading text-3xl font-semibold tracking-tight text-balance">
          {pending ? t("submitted.pendingTitle") : t("submitted.activeTitle")}
        </h1>
        <p className="text-pretty text-muted-foreground">
          {pending
            ? t("submitted.pendingLead", { name: tenant.name })
            : t("submitted.activeLead", { name: tenant.name })}
        </p>
      </div>

      {search.t ? <PaymentCard token={search.t} embed={embed} /> : null}

      <section className="flex flex-col gap-3 rounded-xl border bg-card p-5">
        <h2 className="font-heading text-lg font-semibold">
          {t("submitted.next")}
        </h2>
        <ol className="flex flex-col gap-3">
          {pending ? (
            <>
              <Step icon={Mail}>{t("submitted.stepReceipt")}</Step>
              <Step icon={Clock}>{t("submitted.stepBoard")}</Step>
              <Step icon={Mail}>{t("submitted.stepDecision")}</Step>
            </>
          ) : (
            <>
              <Step icon={Mail}>{t("submitted.stepWelcome")}</Step>
              <Step icon={Clock}>{t("submitted.stepSignIn")}</Step>
            </>
          )}
          {search.mandate ? (
            <Step icon={Landmark}>{t("submitted.stepMandate")}</Step>
          ) : null}
          {search.payment && !search.t ? (
            <Step icon={Landmark}>{t("submitted.stepPayment")}</Step>
          ) : null}
          {search.t ? (
            <Step icon={Landmark}>{t("submitted.stepPaymentInline")}</Step>
          ) : null}
        </ol>
      </section>

      {embed ? null : (
        <div className="flex flex-wrap gap-3">
          <ButtonLink to="/">{t("submitted.home")}</ButtonLink>
          {pending ? null : (
            <ButtonLink to="/login" variant="outline">
              {t("submitted.signIn")}
            </ButtonLink>
          )}
        </div>
      )}
    </div>
  )
}
