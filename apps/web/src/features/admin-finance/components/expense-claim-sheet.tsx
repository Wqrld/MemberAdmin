import * as React from "react"
import { Link } from "@tanstack/react-router"
import {
  Ban,
  BadgeCheck,
  CircleCheck,
  Eye,
  EyeOff,
  FileText,
  ImageOff,
  Landmark,
  RefreshCw,
  ShieldAlert,
  Undo2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  expenseClaimActionAllowed,
  type ExpenseClaimStatus,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  useClaim,
  useDecideClaim,
  useMarkClaimPaid,
  type ClaimFull,
} from "../expenses-api"
import {
  claimBadge,
  expenseErrorMessage,
  fileSize,
  hasCode,
} from "../expenses-lib"
import { dayInput, fmtDateTime, fmtDay } from "../lib"

export function ClaimStatusBadge({ status }: { status: ExpenseClaimStatus }) {
  const { t } = useTranslation("admin-finance")
  return (
    <Badge variant={claimBadge(status)}>{t(`expenses.status.${status}`)}</Badge>
  )
}

export function ExpenseClaimSheet({
  id,
  onClose,
  onFilterMember,
}: {
  id: string | null
  onClose: () => void
  onFilterMember: (member: { id: string; name: string }) => void
}) {
  const { t } = useTranslation("admin-finance")
  const claim = useClaim(id)
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {claim.isError ? (
          <>
            <SheetTitle className="sr-only">{t("expenses.detail")}</SheetTitle>
            <ErrorState
              error={claim.error}
              onRetry={() => void claim.refetch()}
            />
          </>
        ) : !claim.data ? (
          <div className="flex flex-col gap-3 p-4" aria-busy>
            <SheetTitle className="sr-only">{t("expenses.detail")}</SheetTitle>
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : (
          <ClaimBody
            key={claim.data.id}
            claim={claim.data}
            refreshing={claim.isFetching}
            onReload={() => void claim.refetch()}
            onFilterMember={(member) => {
              onFilterMember(member)
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

type Open = "approve" | "reject" | "return" | "paid" | null

function ClaimBody({
  claim,
  refreshing,
  onReload,
  onFilterMember,
}: {
  claim: ClaimFull
  refreshing: boolean
  onReload: () => void
  onFilterMember: (member: { id: string; name: string }) => void
}) {
  const { t } = useTranslation("admin-finance")
  const { user, can } = useSession()
  const decide = useDecideClaim()
  const [open, setOpen] = React.useState<Open>(null)
  const [changed, setChanged] = React.useState(false)
  const [showIban, setShowIban] = React.useState(false)
  const [receiptBroken, setReceiptBroken] = React.useState(false)

  const own = claim.memberId === user.memberId
  const allowed = (action: Parameters<typeof expenseClaimActionAllowed>[1]) =>
    expenseClaimActionAllowed(claim.status, action)
  const canDecide = !own && allowed("approve")
  const total = formatMoney(claim.totalCents, claim.currency)

  const onDecisionError = (error: unknown) => {
    setOpen(null)
    if (hasCode(error, "expense.changed")) {
      setChanged(true)
      return
    }
    toast.error(expenseErrorMessage(error))
  }

  const approve = () =>
    decide.mutate(
      { id: claim.id, action: "approve", updatedAt: claim.updatedAt },
      {
        onSuccess: () => {
          setOpen(null)
          setChanged(false)
          toast.success(t("expenses.approved", { number: claim.number }))
        },
        onError: onDecisionError,
      }
    )

  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">{claim.number}</span>
          <ClaimStatusBadge status={claim.status} />
        </SheetTitle>
        <SheetDescription className="text-base text-foreground">
          {claim.description}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-5 px-4 pb-4">
        {changed ? (
          <Alert>
            <RefreshCw />
            <AlertTitle>{t("expenses.changedTitle")}</AlertTitle>
            <AlertDescription>{t("expenses.changedBody")}</AlertDescription>
          </Alert>
        ) : null}

        {own && allowed("approve") ? (
          <Alert>
            <ShieldAlert />
            <AlertTitle>{t("expenses.ownTitle")}</AlertTitle>
            <AlertDescription>{t("expenses.ownBody")}</AlertDescription>
          </Alert>
        ) : null}

        <StatusNote claim={claim} />

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t("expenses.member")}</dt>
          <dd className="min-w-0 text-right">
            <span className="font-medium">{claim.memberName}</span>
            <button
              type="button"
              className="block w-full text-right text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() =>
                onFilterMember({ id: claim.memberId, name: claim.memberName })
              }
            >
              {t("expenses.allOfMember")}
            </button>
          </dd>
          {claim.committeeName ? (
            <>
              <dt className="text-muted-foreground">
                {t("expenses.committee")}
              </dt>
              <dd className="text-right">{claim.committeeName}</dd>
            </>
          ) : null}
          {claim.activityTitle ? (
            <>
              <dt className="text-muted-foreground">
                {t("expenses.activity")}
              </dt>
              <dd className="text-right">{claim.activityTitle}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">{t("expenses.submitted")}</dt>
          <dd className="text-right">{fmtDateTime(claim.submittedAt)}</dd>
          <dt className="text-muted-foreground">
            {t("expenses.payoutAccount")}
          </dt>
          <dd className="min-w-0 text-right">
            <span className="block">{claim.payoutAccountHolder}</span>
            <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums">
              <span className="select-all">
                {showIban ? claim.payoutIban : claim.payoutIbanMasked}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={
                  showIban ? t("expenses.hideIban") : t("expenses.showIban")
                }
                aria-pressed={showIban}
                onClick={() => setShowIban((value) => !value)}
              >
                {showIban ? <EyeOff /> : <Eye />}
              </Button>
            </span>
          </dd>
          {claim.payout ? (
            <>
              <dt className="text-muted-foreground">
                {t("expenses.payoutBatch")}
              </dt>
              <dd className="min-w-0 text-right">
                <Link
                  to="/admin/finance/payouts"
                  search={{ id: claim.payout.batchId } as never}
                  className="font-mono text-xs underline underline-offset-2"
                >
                  {claim.payout.messageId}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {claim.payout.returnReason === "batch_cancelled"
                    ? t("payouts.statuses.CANCELLED")
                    : t(`payouts.itemStatus.${claim.payout.itemStatus}`)}
                </span>
              </dd>
            </>
          ) : null}
        </dl>

        <section aria-labelledby="claim-lines" className="flex flex-col gap-2">
          <h3 id="claim-lines" className="font-heading text-sm font-semibold">
            {t("expenses.lines", { count: claim.lines.length })}
          </h3>
          {receiptBroken ? (
            <Alert>
              <ImageOff />
              <AlertDescription className="flex flex-wrap items-center gap-2">
                {t("expenses.receiptExpired")}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={refreshing}
                  onClick={() => {
                    setReceiptBroken(false)
                    onReload()
                  }}
                >
                  {refreshing ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <RefreshCw data-icon="inline-start" />
                  )}
                  {t("expenses.reloadReceipts")}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          <ol className="flex flex-col gap-3">
            {claim.lines.map((line) => (
              <li
                key={line.id}
                className="flex flex-col gap-3 rounded-lg border p-3 text-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="font-medium">{line.description}</span>
                    <span className="text-xs text-muted-foreground">
                      {fmtDay(line.spentOn)} · {line.categoryName}
                      {line.ledgerCode ? ` (${line.ledgerCode})` : ""}
                    </span>
                  </div>
                  <span className="shrink-0 font-medium tabular-nums">
                    {formatMoney(line.amountCents, claim.currency)}
                  </span>
                </div>
                <Receipt
                  receipt={line.receipt}
                  onBroken={() => setReceiptBroken(true)}
                />
              </li>
            ))}
          </ol>
          <div className="flex items-baseline justify-between gap-3 rounded-lg bg-muted/50 p-3 text-sm font-medium">
            <span>{t("expenses.total")}</span>
            <span className="font-heading text-lg tabular-nums">{total}</span>
          </div>
        </section>

        <History claim={claim} />
      </div>

      <ClaimActions
        claim={claim}
        own={own}
        canDecide={canDecide}
        canMarkPaid={allowed("markPaid") && can(PERMISSIONS.EXPENSES_MANAGE)}
        busy={decide.isPending}
        onOpen={setOpen}
      />

      <ConfirmDialog
        open={open === "approve"}
        onOpenChange={(next) => !next && setOpen(null)}
        title={t("expenses.approveTitle", { number: claim.number })}
        description={t("expenses.approveBody", {
          name: claim.memberName,
          total,
        })}
        confirmLabel={t("expenses.approve")}
        destructive={false}
        pending={decide.isPending}
        onConfirm={approve}
      />
      {open === "reject" || open === "return" ? (
        <ReasonDialog
          kind={open}
          claim={claim}
          pending={decide.isPending}
          onClose={() => setOpen(null)}
          onSubmit={(reason) =>
            decide.mutate(
              { id: claim.id, action: open, reason },
              {
                onSuccess: () => {
                  setOpen(null)
                  toast.success(
                    t(
                      open === "reject"
                        ? "expenses.rejected"
                        : "expenses.returned",
                      { number: claim.number }
                    )
                  )
                },
                onError: onDecisionError,
              }
            )
          }
        />
      ) : null}
      {open === "paid" ? (
        <MarkPaidDialog claim={claim} onClose={() => setOpen(null)} />
      ) : null}
    </>
  )
}

/** What the status means right now, and where the claim goes next. */
function StatusNote({ claim }: { claim: ClaimFull }) {
  const { t } = useTranslation("admin-finance")
  if (
    (claim.status === "RETURNED" || claim.status === "REJECTED") &&
    claim.decisionReason
  ) {
    return (
      <div className="rounded-lg bg-muted p-3 text-sm">
        <p className="font-medium">
          {t(
            claim.status === "REJECTED"
              ? "expenses.rejectedReason"
              : "expenses.returnedReason"
          )}
        </p>
        <p className="mt-1 whitespace-pre-line">{claim.decisionReason}</p>
      </div>
    )
  }
  if (claim.status === "APPROVED") {
    return (
      <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
        {t("expenses.approvedNote")}{" "}
        <Link
          to="/admin/finance/payouts"
          search={{ new: true } as never}
          className="font-medium text-foreground underline underline-offset-2"
        >
          {t("payouts.new")}
        </Link>
      </p>
    )
  }
  if (claim.status === "PAYING") {
    return (
      <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
        {t("expenses.payingNote")}{" "}
        <Link
          to="/admin/finance/payouts"
          search={(claim.payout ? { id: claim.payout.batchId } : {}) as never}
          className="font-medium text-foreground underline underline-offset-2"
        >
          {claim.payout
            ? t("expenses.openBatch", { batch: claim.payout.messageId })
            : t("payouts.title")}
        </Link>
      </p>
    )
  }
  return null
}

function Receipt({
  receipt,
  onBroken,
}: {
  receipt: ClaimFull["lines"][number]["receipt"]
  onBroken: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const image = receipt.contentType.startsWith("image/")
  if (image) {
    return (
      <a
        href={receipt.url}
        target="_blank"
        rel="noreferrer"
        className="group block overflow-hidden rounded-md border bg-muted/30 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <img
          src={receipt.url}
          alt={t("expenses.receiptAlt", { name: receipt.filename })}
          loading="lazy"
          className="mx-auto max-h-80 w-auto object-contain"
          onError={onBroken}
        />
        <span className="block border-t px-2 py-1 text-xs text-muted-foreground group-hover:text-foreground">
          {t("expenses.openFull")}
        </span>
      </a>
    )
  }
  return (
    <a
      href={receipt.url}
      target="_blank"
      rel="noreferrer"
      className={buttonVariants({
        variant: "outline",
        className: "h-auto justify-start py-2",
      })}
    >
      <FileText data-icon="inline-start" />
      <span className="flex min-w-0 flex-col items-start">
        <span>{t("expenses.openPdf")}</span>
        <span className="max-w-full truncate text-xs font-normal text-muted-foreground">
          {receipt.filename} · {fileSize(receipt.sizeBytes)}
        </span>
      </span>
    </a>
  )
}

function History({ claim }: { claim: ClaimFull }) {
  const { t } = useTranslation("admin-finance")
  return (
    <section aria-labelledby="claim-history" className="flex flex-col gap-2">
      <h3 id="claim-history" className="font-heading text-sm font-semibold">
        {t("expenses.history.title")}
      </h3>
      <ol
        className="flex flex-col gap-0 border-l pl-4 text-sm"
        data-testid="claim-history"
      >
        {claim.history.map((entry) => {
          const name =
            entry.actorName ??
            t(
              entry.actor === "system"
                ? "expenses.history.system"
                : "expenses.history.someone"
            )
          const label =
            entry.event === "paid"
              ? entry.paidVia === "MANUAL"
                ? t("expenses.history.paidManual", {
                    name,
                    date: entry.paidOn ? fmtDay(entry.paidOn) : "",
                  })
                : t("expenses.history.paidBatch")
              : t(`expenses.history.${entry.event}`, { name })
          return (
            <li
              key={entry.id}
              className="relative pb-3 last:pb-0"
              data-event={entry.event}
            >
              <span
                aria-hidden
                className={cn(
                  "absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-background bg-muted-foreground",
                  (entry.event === "returned" ||
                    entry.event === "payout_returned") &&
                    "bg-foreground",
                  entry.event === "rejected" && "bg-destructive",
                  (entry.event === "approved" || entry.event === "paid") &&
                    "bg-primary"
                )}
              />
              <span className="block">{label}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">
                {fmtDateTime(entry.at)}
                {entry.batchId && entry.messageId ? (
                  <>
                    {" · "}
                    <Link
                      to="/admin/finance/payouts"
                      search={{ id: entry.batchId } as never}
                      className="font-mono text-foreground underline underline-offset-2"
                    >
                      {entry.messageId}
                    </Link>
                  </>
                ) : null}
              </span>
              {entry.reason ? (
                <span className="mt-1 block border-l-2 pl-2 whitespace-pre-line text-muted-foreground">
                  {entry.event === "payout_returned"
                    ? t("expenses.history.bankReason", {
                        reason: entry.reason,
                      })
                    : entry.reason}
                </span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function ClaimActions({
  claim,
  own,
  canDecide,
  canMarkPaid,
  busy,
  onOpen,
}: {
  claim: ClaimFull
  own: boolean
  canDecide: boolean
  canMarkPaid: boolean
  busy: boolean
  onOpen: (open: Open) => void
}) {
  const { t } = useTranslation("admin-finance")
  if (!canDecide && !canMarkPaid) return null
  return (
    <div className="sticky bottom-0 mt-auto flex flex-col gap-2 border-t bg-background p-4">
      {canDecide ? (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Button
            className="col-span-2 sm:col-span-1"
            disabled={busy}
            onClick={() => onOpen("approve")}
          >
            <CircleCheck data-icon="inline-start" />
            {t("expenses.approve")}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onOpen("return")}
          >
            <Undo2 data-icon="inline-start" />
            {t("expenses.return")}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onOpen("reject")}
          >
            <Ban data-icon="inline-start" />
            {t("expenses.reject")}
          </Button>
        </div>
      ) : null}
      {canMarkPaid ? (
        <div className="flex flex-wrap gap-2">
          <Link
            to="/admin/finance/payouts"
            search={{ new: true } as never}
            className={buttonVariants({ variant: "outline" })}
          >
            <Landmark data-icon="inline-start" />
            {t("payouts.new")}
          </Link>
          <Button variant="ghost" onClick={() => onOpen("paid")}>
            <BadgeCheck data-icon="inline-start" />
            {t("expenses.markPaid")}
          </Button>
        </div>
      ) : null}
      {own && canMarkPaid ? (
        <p className="text-xs text-muted-foreground">
          {t("expenses.ownPaidHint", { number: claim.number })}
        </p>
      ) : null}
    </div>
  )
}

function ReasonDialog({
  kind,
  claim,
  pending,
  onClose,
  onSubmit,
}: {
  kind: "reject" | "return"
  claim: ClaimFull
  pending: boolean
  onClose: () => void
  onSubmit: (reason: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const [reason, setReason] = React.useState("")
  const [touched, setTouched] = React.useState(false)
  const trimmed = reason.trim()
  const invalid = trimmed.length === 0
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(`expenses.${kind}Title`, { number: claim.number })}
          </DialogTitle>
          <DialogDescription>
            {t(`expenses.${kind}Body`, { name: claim.memberName })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            setTouched(true)
            if (!invalid) onSubmit(trimmed)
          }}
        >
          <Field data-invalid={touched && invalid}>
            <FieldLabel htmlFor="claim-reason">
              {t("expenses.reasonLabel")}
            </FieldLabel>
            <Textarea
              id="claim-reason"
              value={reason}
              rows={4}
              maxLength={500}
              autoFocus
              aria-invalid={touched && invalid}
              placeholder={t(`expenses.${kind}Placeholder`)}
              onChange={(event) => setReason(event.target.value)}
            />
            <FieldDescription>
              {t("expenses.reasonHint", { count: 500 - reason.length })}
            </FieldDescription>
            {touched && invalid ? (
              <FieldError>{t("expenses.reasonRequired")}</FieldError>
            ) : null}
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant={kind === "reject" ? "destructive" : "default"}
              disabled={pending}
            >
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {t(`expenses.${kind}Confirm`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function MarkPaidDialog({
  claim,
  onClose,
}: {
  claim: ClaimFull
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const markPaid = useMarkClaimPaid()
  const today = dayInput()
  const [date, setDate] = React.useState(today)
  const invalid = !date || date > today
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("expenses.markPaidTitle", { number: claim.number })}
          </DialogTitle>
          <DialogDescription>
            {t("expenses.markPaidBody", {
              total: formatMoney(claim.totalCents, claim.currency),
              name: claim.payoutAccountHolder,
            })}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-lg bg-muted/50 p-3 text-sm">
          <dt className="text-muted-foreground">
            {t("expenses.accountHolder")}
          </dt>
          <dd className="text-right">{claim.payoutAccountHolder}</dd>
          <dt className="text-muted-foreground">IBAN</dt>
          <dd className="text-right font-mono text-xs select-all">
            {claim.payoutIban}
          </dd>
          <dt className="text-muted-foreground">{t("expenses.reference")}</dt>
          <dd className="text-right select-all">
            {t("expenses.referenceValue", { number: claim.number })}
          </dd>
        </dl>
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor="claim-paid-on">
            {t("expenses.paidOn")}
          </FieldLabel>
          <Input
            id="claim-paid-on"
            type="date"
            max={today}
            value={date}
            aria-invalid={invalid}
            onChange={(event) => setDate(event.target.value)}
          />
          <FieldDescription>{t("expenses.paidOnHint")}</FieldDescription>
        </Field>
        {markPaid.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {expenseErrorMessage(markPaid.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={invalid || markPaid.isPending}
            className={cn(markPaid.isPending && "cursor-wait")}
            onClick={() =>
              markPaid.mutate(
                { id: claim.id, paidOn: date },
                {
                  onSuccess: () => {
                    toast.success(
                      t("expenses.markedPaid", { number: claim.number })
                    )
                    onClose()
                  },
                }
              )
            }
          >
            {markPaid.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("expenses.markPaidConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
