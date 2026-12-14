import * as React from "react"
import { Link } from "@tanstack/react-router"
import { Ban, BadgeCheck, FileText, Mail, Undo2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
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
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { useInvoice, useInvoiceAction, type InvoiceFull } from "../api"
import { centsToInput, dayInput, fmtDateTime, fmtDay, parseMoney } from "../lib"
import { InvoiceStatusBadge, MemberLink } from "./bits"

type Confirm = "void" | "credit" | "resend" | null

export function InvoiceSheet({
  id,
  onClose,
}: {
  id: string | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const invoice = useInvoice(id)
  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {invoice.isError ? (
          <ErrorState
            error={invoice.error}
            onRetry={() => void invoice.refetch()}
          />
        ) : !invoice.data ? (
          <div className="flex flex-col gap-3 p-4" aria-busy>
            <SheetTitle className="sr-only">{t("invoices.detail")}</SheetTitle>
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <InvoiceBody invoice={invoice.data} />
        )}
      </SheetContent>
    </Sheet>
  )
}

function InvoiceBody({ invoice }: { invoice: InvoiceFull }) {
  const { t } = useTranslation("admin-finance")
  const action = useInvoiceAction()
  const [confirm, setConfirm] = React.useState<Confirm>(null)
  const [reason, setReason] = React.useState("")
  const [paying, setPaying] = React.useState(false)
  const creditable = invoice.totalCents - invoice.creditedCents
  const [creditAmount, setCreditAmount] = React.useState(
    centsToInput(creditable)
  )
  const creditCents = parseMoney(creditAmount)
  const creditInvalid =
    creditCents === undefined || creditCents < 1 || creditCents > creditable

  const open = invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID"
  const run = (kind: "void" | "credit" | "resend", done: string) =>
    action.mutate(
      {
        id: invoice.id,
        action: kind,
        ...(kind === "resend"
          ? {}
          : {
              body: {
                reason: reason.trim() || undefined,
                ...(kind === "credit" ? { amountCents: creditCents } : {}),
              },
            }),
      } as never,
      {
        onSuccess: (result) => {
          const number = (result as { number?: string } | undefined)?.number
          toast.success(number ? t("invoices.credited", { number }) : done)
          setConfirm(null)
          setReason("")
        },
      }
    )

  return (
    <>
      <SheetHeader>
        <SheetTitle className="flex flex-wrap items-center gap-2">
          {t("invoices.number", { number: invoice.number })}
          <InvoiceStatusBadge
            status={invoice.status}
            overdue={invoice.overdue}
          />
          {invoice.source === "TAB" ? (
            <Badge variant="outline">{t("chargeSource.TAB")}</Badge>
          ) : null}
        </SheetTitle>
        <SheetDescription>
          {invoice.description ?? t("invoices.noDescription")}
        </SheetDescription>
      </SheetHeader>

      <div className="flex flex-col gap-5 px-4 pb-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t("invoices.member")}</dt>
          <dd className="text-right">
            {invoice.member ? (
              <MemberLink
                id={invoice.member.id}
                name={invoice.member.displayName}
              />
            ) : (
              "—"
            )}
          </dd>
          <dt className="text-muted-foreground">{t("invoices.issued")}</dt>
          <dd className="text-right">{fmtDay(invoice.issueDate)}</dd>
          <dt className="text-muted-foreground">{t("invoices.due")}</dt>
          <dd className="text-right">{fmtDay(invoice.dueAt)}</dd>
          <dt className="text-muted-foreground">{t("invoices.sent")}</dt>
          <dd className="text-right">{fmtDateTime(invoice.sentAt)}</dd>
          {invoice.paidAt ? (
            <>
              <dt className="text-muted-foreground">{t("invoices.paidOn")}</dt>
              <dd className="text-right">{fmtDay(invoice.paidAt)}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">{t("invoices.method")}</dt>
          <dd className="text-right">
            {t(`invoices.collection.${invoice.collectionMethod}`)}
          </dd>
          {invoice.billingRunId ? (
            <>
              <dt className="text-muted-foreground">{t("invoices.run")}</dt>
              <dd className="text-right">
                <Link
                  to="/admin/finance/invoices"
                  search={{ runId: invoice.billingRunId } as never}
                  className="underline"
                >
                  {t("invoices.runInvoices")}
                </Link>
              </dd>
            </>
          ) : null}
        </dl>

        <section aria-labelledby="inv-lines" className="flex flex-col gap-2">
          <h3 id="inv-lines" className="font-heading text-sm font-semibold">
            {t("invoices.lines")}
          </h3>
          <ul className="flex flex-col divide-y rounded-lg border text-sm">
            {invoice.lines.map((line) => (
              <li
                key={line.id}
                className="flex items-baseline justify-between gap-3 p-2.5"
              >
                <span className="min-w-0">
                  {line.description}
                  {line.quantity > 1 ? (
                    <span className="text-muted-foreground">
                      {" "}
                      × {line.quantity}
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0 tabular-nums">
                  {formatMoney(line.amountCents, invoice.currency)}
                </span>
              </li>
            ))}
            <li className="flex items-baseline justify-between gap-3 bg-muted/40 p-2.5 font-medium">
              <span>{t("invoices.total")}</span>
              <span className="tabular-nums">
                {formatMoney(invoice.totalCents, invoice.currency)}
              </span>
            </li>
            {invoice.creditNotes.map((note) => (
              <li
                key={note.id}
                className="flex items-baseline justify-between gap-3 p-2.5"
              >
                <span className="min-w-0">
                  {t("invoices.creditNote", { number: note.number })}
                  <span className="block text-xs text-muted-foreground">
                    {fmtDay(note.issueDate)}
                    {note.reason ? ` · ${note.reason}` : ""}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  − {formatMoney(note.amountCents, invoice.currency)}
                </span>
              </li>
            ))}
            {invoice.paidCents > 0 ? (
              <li className="flex items-baseline justify-between gap-3 p-2.5">
                <span>{t("invoices.paid")}</span>
                <span className="tabular-nums">
                  − {formatMoney(invoice.paidCents, invoice.currency)}
                </span>
              </li>
            ) : null}
            {open ? (
              <li className="flex items-baseline justify-between gap-3 p-2.5 font-medium">
                <span>{t("invoices.outstanding")}</span>
                <span className="tabular-nums">
                  {formatMoney(invoice.openCents, invoice.currency)}
                </span>
              </li>
            ) : null}
            {invoice.overpaidCents > 0 ? (
              <li className="flex items-baseline justify-between gap-3 p-2.5 font-medium text-destructive">
                <span>{t("invoices.overpaid")}</span>
                <span className="tabular-nums">
                  {formatMoney(invoice.overpaidCents, invoice.currency)}
                </span>
              </li>
            ) : null}
          </ul>
        </section>

        {invoice.voidReason ? (
          <p className="rounded-lg bg-muted p-3 text-sm">
            {t("invoices.reason", { reason: invoice.voidReason })}
          </p>
        ) : null}

        {invoice.collections.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="font-heading text-sm font-semibold">
              {t("invoices.collections")}
            </h3>
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {invoice.collections.map((item) => (
                <li
                  key={item.itemId}
                  className="flex items-center justify-between gap-3 p-2.5"
                >
                  <Link
                    to="/admin/finance/collections"
                    search={{ id: item.batchId } as never}
                    className="underline"
                  >
                    {t("invoices.batchLink")}
                  </Link>
                  <span className="text-muted-foreground">
                    {item.sequence} ·{" "}
                    {t(`collections.item.${item.status}`, {
                      defaultValue: item.status,
                    })}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(item.amountCents, invoice.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {invoice.payments.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="font-heading text-sm font-semibold">
              {t("invoices.payments")}
            </h3>
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {invoice.payments.map((payment) => (
                <li
                  key={payment.paymentId}
                  className="flex items-center justify-between gap-3 p-2.5"
                >
                  <span className="min-w-0">
                    {t(`invoices.provider.${payment.provider}`, {
                      defaultValue: payment.provider,
                    })}
                    <span className="block text-xs text-muted-foreground">
                      {t(`invoices.paymentStatus.${payment.status}`, {
                        defaultValue: payment.status,
                      })}{" "}
                      · {fmtDay(payment.paidAt)}
                    </span>
                    {payment.refunds.map((refund, index) => (
                      <span
                        key={index}
                        className="block text-xs text-muted-foreground"
                      >
                        {t(`invoices.refundStatus.${refund.status}`)} ·{" "}
                        {formatMoney(refund.amountCents, invoice.currency)}
                      </span>
                    ))}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(payment.amountCents, invoice.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/billing/invoices/${invoice.id}/pdf`}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: "outline" })}
          >
            <FileText data-icon="inline-start" />
            {t("invoices.pdf")}
          </a>
          <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
            {open ? (
              <>
                <Button variant="outline" onClick={() => setPaying(true)}>
                  <BadgeCheck data-icon="inline-start" />
                  {t("invoices.markPaid")}
                </Button>
                <Button variant="outline" onClick={() => setConfirm("resend")}>
                  <Mail data-icon="inline-start" />
                  {t("invoices.resend")}
                </Button>
              </>
            ) : null}
            {invoice.status === "OPEN" ? (
              <Button variant="outline" onClick={() => setConfirm("void")}>
                <Ban data-icon="inline-start" />
                {t("invoices.void")}
              </Button>
            ) : null}
            {invoice.status !== "VOID" && invoice.status !== "CREDITED" ? (
              <Button
                variant="outline"
                onClick={() => {
                  // After a partial credit the default is what is left.
                  setCreditAmount(centsToInput(creditable))
                  setConfirm("credit")
                }}
              >
                <Undo2 data-icon="inline-start" />
                {t("invoices.credit")}
              </Button>
            ) : null}
          </Can>
        </div>
      </div>

      <ConfirmDialog
        open={confirm === "resend"}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={t("invoices.resendTitle")}
        description={t("invoices.resendBody", {
          name: invoice.member?.displayName ?? "",
        })}
        confirmLabel={t("invoices.resend")}
        destructive={false}
        pending={action.isPending}
        onConfirm={() => run("resend", t("invoices.resent"))}
      />
      <Dialog
        open={confirm === "void" || confirm === "credit"}
        onOpenChange={(next) => {
          if (!next) {
            setConfirm(null)
            setReason("")
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "credit"
                ? t("invoices.creditTitle")
                : t("invoices.voidTitle")}
            </DialogTitle>
            <DialogDescription>
              {confirm === "credit"
                ? t("invoices.creditBody", { number: invoice.number })
                : t("invoices.voidBody", { number: invoice.number })}
            </DialogDescription>
          </DialogHeader>
          {confirm === "credit" ? (
            <Field data-invalid={creditInvalid}>
              <FieldLabel htmlFor="inv-credit-amount">
                {t("invoices.creditAmount")}
              </FieldLabel>
              <Input
                id="inv-credit-amount"
                inputMode="decimal"
                value={creditAmount}
                aria-invalid={creditInvalid}
                onChange={(event) => setCreditAmount(event.target.value)}
              />
              {creditInvalid ? (
                <FieldError>
                  {t("invoices.creditAmountRange", {
                    max: formatMoney(creditable, invoice.currency),
                  })}
                </FieldError>
              ) : null}
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="inv-reason">
              {t("invoices.reasonLabel")}
            </FieldLabel>
            <Textarea
              id="inv-reason"
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          {action.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(action.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={
                action.isPending || (confirm === "credit" && creditInvalid)
              }
              onClick={() =>
                run(
                  confirm === "credit" ? "credit" : "void",
                  confirm === "credit"
                    ? t("invoices.credited")
                    : t("invoices.voided")
                )
              }
            >
              {action.isPending ? <Spinner data-icon="inline-start" /> : null}
              {confirm === "credit" ? t("invoices.credit") : t("invoices.void")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <MarkPaidDialog
        open={paying}
        onOpenChange={setPaying}
        invoice={invoice}
      />
    </>
  )
}

function MarkPaidDialog({
  open,
  onOpenChange,
  invoice,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoice: InvoiceFull
}) {
  const { t } = useTranslation("admin-finance")
  const action = useInvoiceAction()
  const [amount, setAmount] = React.useState(centsToInput(invoice.openCents))
  const [date, setDate] = React.useState(dayInput())
  const [method, setMethod] = React.useState("BANK_TRANSFER")
  const [note, setNote] = React.useState("")
  const cents = parseMoney(amount)
  const invalid = cents === undefined || cents < 1 || cents > invoice.openCents

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("invoices.markPaidTitle")}</DialogTitle>
          <DialogDescription>
            {t("invoices.markPaidBody", {
              amount: formatMoney(invoice.openCents, invoice.currency),
            })}
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor="mp-amount">{t("invoices.amount")}</FieldLabel>
            <Input
              id="mp-amount"
              inputMode="decimal"
              value={amount}
              aria-invalid={invalid}
              onChange={(event) => setAmount(event.target.value)}
            />
            {invalid ? (
              <FieldError>
                {t("invoices.amountRange", {
                  max: formatMoney(invoice.openCents, invoice.currency),
                })}
              </FieldError>
            ) : null}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="mp-date">
                {t("invoices.paidDate")}
              </FieldLabel>
              <Input
                id="mp-date"
                type="date"
                max={dayInput()}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="mp-method">
                {t("invoices.payMethod")}
              </FieldLabel>
              <NativeSelect
                id="mp-method"
                value={method}
                onChange={(event) => setMethod(event.target.value)}
              >
                {["BANK_TRANSFER", "CASH", "MANUAL"].map((value) => (
                  <option key={value} value={value}>
                    {t(`invoices.payMethods.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="mp-note">{t("invoices.note")}</FieldLabel>
            <Input
              id="mp-note"
              value={note}
              maxLength={300}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </FieldGroup>
        {action.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(action.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={invalid || action.isPending}
            onClick={() =>
              action.mutate(
                {
                  id: invoice.id,
                  action: "mark-paid",
                  body: {
                    amountCents: cents as number,
                    paidAt: new Date(`${date}T12:00:00`),
                    method: method as "BANK_TRANSFER",
                    ...(note.trim() ? { note: note.trim() } : {}),
                  },
                },
                {
                  onSuccess: () => {
                    toast.success(t("invoices.markedPaid"))
                    onOpenChange(false)
                  },
                }
              )
            }
          >
            {action.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("invoices.markPaid")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
