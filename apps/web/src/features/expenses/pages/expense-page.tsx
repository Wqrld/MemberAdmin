import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import {
  ArrowLeft,
  FileText,
  Pencil,
  RotateCcw,
  Undo2,
  Users,
  CalendarDays,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  expenseClaimActionAllowed,
  type ExpenseClaimDetail,
  type ExpenseClaimLineView,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { toastError } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { useClaim, useResubmitClaim, useWithdrawClaim } from "../api"
import { ClaimStatusBadge } from "../components/status-badge"
import { StatusTimeline } from "../components/status-timeline"
import { formatDay, formatMomentDay } from "../lib/dates"

export function ExpensePage() {
  const { id } = useParams({ strict: false }) as { id: string }
  const claim = useClaim(id)
  const { t } = useTranslation("expenses")

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <Link
        to="/expenses"
        className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("back")}
      </Link>
      {claim.isError ? (
        <ErrorState error={claim.error} onRetry={() => void claim.refetch()} />
      ) : claim.isPending ? (
        <div className="flex flex-col gap-4" aria-busy>
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
        </div>
      ) : (
        <ClaimDetail claim={claim.data} />
      )}
    </div>
  )
}

function ClaimDetail({ claim }: { claim: ExpenseClaimDetail }) {
  const { t } = useTranslation("expenses")
  const { can } = useSession()
  const canSubmit = can(PERMISSIONS.EXPENSES_SUBMIT)
  const withdraw = useWithdrawClaim(claim.id)
  const resubmit = useResubmitClaim(claim.id)
  const [confirming, setConfirming] = React.useState(false)

  const canEdit = canSubmit && expenseClaimActionAllowed(claim.status, "update")
  const canWithdraw = expenseClaimActionAllowed(claim.status, "withdraw")
  const canResubmit =
    canSubmit && expenseClaimActionAllowed(claim.status, "resubmit")

  return (
    <>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="tabular-nums">{claim.number}</span>
          <ClaimStatusBadge status={claim.status} />
        </div>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
          <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance">
            {claim.description}
          </h1>
          <span className="font-heading text-2xl font-semibold tabular-nums">
            {formatMoney(claim.totalCents, claim.currency)}
          </span>
        </div>
      </header>

      {claim.status === "RETURNED" ? (
        <Alert className="border-foreground/20 bg-muted/40">
          <Undo2 />
          <AlertTitle>{t("detail.returnedTitle")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            {claim.decisionReason ? (
              <blockquote className="border-l-2 border-foreground/30 pl-3 text-base whitespace-pre-line text-foreground">
                {claim.decisionReason}
              </blockquote>
            ) : null}
            <span>{t("detail.returnedNext")}</span>
          </AlertDescription>
        </Alert>
      ) : claim.status === "REJECTED" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("detail.rejectedTitle")}</AlertTitle>
          <AlertDescription className="flex flex-col gap-2">
            {claim.decisionReason ? (
              <blockquote className="border-l-2 border-current/30 pl-3 whitespace-pre-line">
                {claim.decisionReason}
              </blockquote>
            ) : null}
            <span>{t("detail.rejectedNext")}</span>
          </AlertDescription>
        </Alert>
      ) : null}

      {canEdit || canWithdraw || canResubmit ? (
        <div className="flex flex-wrap gap-2">
          {canResubmit ? (
            <Button
              disabled={resubmit.isPending}
              onClick={() =>
                resubmit.mutate(undefined, {
                  onSuccess: () => toast.success(t("detail.resubmitted")),
                  onError: toastError,
                })
              }
            >
              {resubmit.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <RotateCcw data-icon="inline-start" />
              )}
              {t("detail.resubmit")}
            </Button>
          ) : null}
          {canEdit ? (
            <ButtonLink
              to={`/expenses/${claim.id}/edit`}
              variant={canResubmit ? "outline" : "default"}
            >
              <Pencil data-icon="inline-start" />
              {t("detail.edit")}
            </ButtonLink>
          ) : null}
          {canWithdraw ? (
            <Button variant="ghost" onClick={() => setConfirming(true)}>
              {t("detail.withdraw")}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t("timeline.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <StatusTimeline claim={claim} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("detail.lines")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-0">
          <ul className="flex flex-col divide-y">
            {claim.lines.map((line) => (
              <li key={line.id} className="py-3 first:pt-0">
                <LineRow line={line} currency={claim.currency} />
              </li>
            ))}
          </ul>
          <div className="flex items-baseline justify-between border-t pt-3">
            <span className="font-medium">{t("detail.total")}</span>
            <span className="font-heading text-lg font-semibold tabular-nums">
              {formatMoney(claim.totalCents, claim.currency)}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">
                {t("detail.payout")}
              </dt>
              <dd className="flex flex-col">
                <span className="font-mono text-sm">
                  {claim.payoutIbanMasked}
                </span>
                <span className="text-sm">{claim.payoutAccountHolder}</span>
                {claim.status === "PAYING" && claim.payout ? (
                  <span className="text-sm text-muted-foreground">
                    {t("detail.payingSince", {
                      date: formatMomentDay(claim.payout.addedAt),
                    })}
                  </span>
                ) : null}
              </dd>
            </div>
            {claim.committeeName ? (
              <div className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">
                  {t("detail.committee")}
                </dt>
                <dd className="flex items-center gap-1.5 text-sm">
                  <Users className="size-4 text-muted-foreground" />
                  {claim.committeeName}
                </dd>
              </div>
            ) : null}
            {claim.activityId && claim.activityTitle ? (
              <div className="flex flex-col gap-1">
                <dt className="text-sm text-muted-foreground">
                  {t("detail.activity")}
                </dt>
                <dd className="flex items-center gap-1.5 text-sm">
                  <CalendarDays className="size-4 text-muted-foreground" />
                  <Link
                    to="/activities/$id"
                    params={{ id: claim.activityId }}
                    className="underline underline-offset-4"
                  >
                    {claim.activityTitle}
                  </Link>
                </dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("detail.withdrawTitle", { number: claim.number })}
        description={t("detail.withdrawBody")}
        confirmLabel={t("detail.withdraw")}
        pending={withdraw.isPending}
        onConfirm={() =>
          withdraw.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false)
              toast.success(t("detail.withdrawn"))
            },
            onError: (error) => {
              setConfirming(false)
              toastError(error)
            },
          })
        }
      />
    </>
  )
}

function LineRow({
  line,
  currency,
}: {
  line: ExpenseClaimLineView
  currency: string
}) {
  const { t } = useTranslation("expenses")
  const isImage = line.receipt.contentType.startsWith("image/")
  return (
    <div className="flex items-start gap-3">
      <a
        href={line.receipt.url}
        target="_blank"
        rel="noreferrer"
        className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/30"
        aria-label={isImage ? t("receipt.open") : t("detail.receiptPdf")}
      >
        {isImage ? (
          <img
            src={line.receipt.url}
            alt={t("detail.receiptAlt", { description: line.description })}
            className="size-full object-contain"
            loading="lazy"
          />
        ) : (
          <FileText className="size-6 text-muted-foreground" />
        )}
      </a>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{line.description}</span>
        <span className="text-sm text-muted-foreground">
          {formatDay(line.spentOn)} · {line.categoryName}
        </span>
        <a
          href={line.receipt.url}
          target="_blank"
          rel="noreferrer"
          className="w-fit truncate text-sm underline underline-offset-4"
        >
          {line.receipt.filename}
        </a>
      </div>
      <span className="shrink-0 font-medium tabular-nums">
        {formatMoney(line.amountCents, currency)}
      </span>
    </div>
  )
}
