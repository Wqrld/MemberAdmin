import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Check, ChevronLeft, ChevronRight, Inbox, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { ResignationStatus, ResignationView } from "@memberadmin/contracts"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { useModule } from "@/app/modules"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import {
  useApplicationPayments,
  useDecideResignation,
  useRefundApplicationPayment,
  type ApplicationPaymentDto,
  useMember,
  useMemberActions,
  useMemberList,
  useResignations,
  useTierOptions,
  type MemberRow,
} from "../api"
import { VerificationCard } from "../components/member-tabs"
import { fmtDate, fmtDateTime, toDateInput } from "../lib"
import type { ApprovalsSearch } from "../search"

const PENDING_FILTER = {
  field: "status",
  op: "in",
  value: ["PENDING_APPROVAL"],
} as never

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest("[role=dialog],[role=alertdialog]") !== null
  )
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}

function PaymentBadge({
  payment,
}: {
  payment: ApplicationPaymentDto | undefined
}) {
  const { t } = useTranslation("admin-members")
  if (!payment) return null
  const failed =
    payment.refundStatus === "FAILED" || payment.refundStatus === "CANCELED"
  // The real Mollie refund status wins over the coarse payment status.
  const label = payment.refundNeeded
    ? failed
      ? t(`approvals.refundStatus.${payment.refundStatus}`)
      : t("approvals.payment.refundNeeded")
    : payment.refundStatus && payment.refundStatus !== "REFUNDED"
      ? t(`approvals.refundStatus.${payment.refundStatus}`)
      : t(`approvals.payment.${payment.status}`)
  return (
    <Badge
      variant={
        payment.refundNeeded
          ? "destructive"
          : payment.status === "PAID"
            ? "secondary"
            : "outline"
      }
    >
      {label}
    </Badge>
  )
}

/** Rejected applicants whose iDEAL money has not gone back yet. */
function RefundsNeeded({ items }: { items: ApplicationPaymentDto[] }) {
  const { t } = useTranslation("admin-members")
  const refund = useRefundApplicationPayment()
  const members = useMemberList({
    filter: { field: "status", op: "in", value: ["REJECTED"] } as never,
    asOf: undefined,
    pageSize: 50,
  })
  const names = new Map(
    (members.data?.pages.flatMap((page) => page.items) ?? []).map((row) => [
      row.id,
      row.displayName,
    ])
  )
  if (items.length === 0) return null
  return (
    <section
      aria-label={t("approvals.refunds.title")}
      className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
    >
      <div>
        <h2 className="font-heading text-lg font-semibold">
          {t("approvals.refunds.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("approvals.refunds.body")}
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li
            key={item.paymentId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-3"
          >
            <span>
              <Link
                to="/admin/members/$id"
                params={{ id: item.memberId } as never}
                className="font-medium hover:underline"
              >
                {names.get(item.memberId) ?? t("approvals.refunds.applicant")}
              </Link>{" "}
              <span className="text-muted-foreground tabular-nums">
                {formatMoney(item.amountCents, item.currency)}
              </span>
              {item.refundStatus ? (
                <Badge variant="destructive" className="ml-2">
                  {t(`approvals.refundStatus.${item.refundStatus}`)}
                </Badge>
              ) : null}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={refund.isPending}
                onClick={() =>
                  refund.mutate(
                    { memberId: item.memberId, manual: false },
                    {
                      onSuccess: () =>
                        toast.success(t("approvals.refunds.done")),
                    }
                  )
                }
              >
                {t("approvals.refunds.retry")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={refund.isPending}
                onClick={() =>
                  refund.mutate(
                    { memberId: item.memberId, manual: true },
                    {
                      onSuccess: () =>
                        toast.success(t("approvals.refunds.marked")),
                    }
                  )
                }
              >
                {t("approvals.refunds.manual")}
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ReviewPanel({
  payment,
  row,
  onDecided,
  position,
  total,
  onPrev,
  onNext,
}: {
  payment: ApplicationPaymentDto | undefined
  row: MemberRow
  onDecided: () => void
  position: number
  total: number
  onPrev: () => void
  onNext: () => void
}) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const tenant = useTenant()
  const member = useMember(row.id)
  const tiers = useTierOptions(can(PERMISSIONS.MEMBERSHIPS_MANAGE))
  const { decide } = useMemberActions()
  const [tierOverride, setTierOverride] = React.useState<string | null>(null)
  const [rejecting, setRejecting] = React.useState(false)
  const [reason, setReason] = React.useState("")

  // A pending applicant has no membership yet: the tier they asked for is on the application.
  const pendingTierId =
    member.data?.memberships[0]?.tierId ??
    member.data?.application?.requestedTierId ??
    ""
  const tierId = tierOverride ?? pendingTierId

  const approve = React.useCallback(() => {
    decide.mutate(
      {
        id: row.id,
        decision: "APPROVED",
        ...(tierId && tierId !== pendingTierId ? { tierId } : {}),
        ...(!pendingTierId && tierId ? { tierId } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("approvals.approved", { name: row.displayName }))
          onDecided()
        },
      }
    )
  }, [decide, row, tierId, pendingTierId, t, onDecided])

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        isTyping(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return
      if (event.key === "a") {
        event.preventDefault()
        approve()
      } else if (event.key === "r") {
        event.preventDefault()
        setRejecting(true)
      } else if (event.key === "j" || event.key === "ArrowDown") onNext()
      else if (event.key === "k" || event.key === "ArrowUp") onPrev()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [approve, onNext, onPrev])

  const data = member.data
  const customs = tenant.customFields
    .map((field) => ({
      label: field.label,
      value: data?.customFields[field.key],
    }))
    .filter(
      (entry) =>
        entry.value !== undefined && entry.value !== null && entry.value !== ""
    )

  return (
    <section
      aria-label={t("approvals.review")}
      className="flex flex-col gap-4 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-heading text-xl font-semibold">
            {row.displayName}
          </h2>
          <p className="text-sm text-muted-foreground">
            {row.email} ·{" "}
            {t("approvals.applied", { date: fmtDateTime(row.createdAt) })}
          </p>
        </div>
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("approvals.prev")}
            onClick={onPrev}
          >
            <ChevronLeft />
          </Button>
          <span className="tabular-nums">
            {position} / {total}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("approvals.next")}
            onClick={onNext}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>

      {member.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : member.isError ? (
        <ErrorState
          error={member.error}
          onRetry={() => void member.refetch()}
        />
      ) : data ? (
        <>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Detail label={t("fields.phone")} value={data.phone} />
            <Detail
              label={t("fields.dateOfBirth")}
              value={data.dateOfBirth ? fmtDate(data.dateOfBirth) : null}
            />
            <Detail
              label={t("fields.studentNumber")}
              value={data.studentNumber}
            />
            <Detail label={t("fields.institution")} value={data.institution} />
            <Detail
              label={t("approvals.address")}
              value={[data.addressLine1, data.postalCode, data.city]
                .filter(Boolean)
                .join(", ")}
            />
            <Detail
              label={t("approvals.requestedTier")}
              value={
                data.memberships[0]?.tierName ??
                (tiers.data ?? []).find((tier) => tier.id === pendingTierId)
                  ?.name ??
                t("approvals.noTier")
              }
            />
            <Detail
              label={t("approvals.motivation")}
              value={data.application?.motivation}
            />
            <Detail
              label={t("approvals.mandateSigned")}
              value={
                data.application?.mandate
                  ? t("approvals.mandateValue", {
                      iban: data.application.mandate.ibanMasked ?? "",
                      holder: data.application.mandate.accountHolder ?? "",
                      date: fmtDate(data.application.mandate.signedAt),
                    })
                  : null
              }
            />
            <Detail
              label={t("approvals.paymentRequested")}
              value={
                data.application?.paymentRequested &&
                !data.application.mandate &&
                !payment
                  ? t("approvals.paymentRequestedValue")
                  : null
              }
            />
            <Detail
              label={t("approvals.paymentLabel")}
              value={
                payment
                  ? t(
                      payment.refundStatus &&
                        payment.refundStatus !== "REFUNDED"
                        ? `approvals.refundValue.${payment.refundStatus}`
                        : `approvals.paymentValue.${payment.status}`,
                      {
                        amount: formatMoney(
                          payment.amountCents,
                          payment.currency
                        ),
                      }
                    )
                  : null
              }
            />
            {customs.map((entry) => (
              <Detail
                key={entry.label}
                label={entry.label}
                value={
                  Array.isArray(entry.value)
                    ? entry.value.join(", ")
                    : String(entry.value)
                }
              />
            ))}
          </dl>
          <Can permission={PERMISSIONS.MEMBERS_APPROVE}>
            <VerificationCard member={data} />
          </Can>
          <Link
            to="/admin/members/$id"
            params={{ id: row.id } as never}
            className="w-fit text-sm text-primary underline-offset-4 hover:underline"
          >
            {t("approvals.openRecord")}
          </Link>
        </>
      ) : null}

      <div className="flex flex-col gap-3 border-t pt-4">
        <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
          <div className="flex max-w-xs flex-col gap-1.5">
            <Label htmlFor="ap-tier">{t("approvals.approveTier")}</Label>
            <NativeSelect
              id="ap-tier"
              value={tierId}
              onChange={(event) => setTierOverride(event.target.value)}
            >
              <option value="">{t("approvals.noTier")}</option>
              {(tiers.data ?? []).map((tier) => (
                <option key={tier.id} value={tier.id}>
                  {tier.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        </Can>
        <div className="flex flex-wrap gap-2">
          <Button onClick={approve} disabled={decide.isPending}>
            <Check data-icon="inline-start" />
            {t("approvals.approve")}
            <Kbd className="ml-1">A</Kbd>
          </Button>
          <Button
            variant="outline"
            disabled={decide.isPending}
            onClick={() => setRejecting(true)}
          >
            <X data-icon="inline-start" />
            {t("approvals.reject")}
            <Kbd className="ml-1">R</Kbd>
          </Button>
        </div>
        <p className="hidden text-xs text-muted-foreground md:block">
          {t("approvals.shortcuts")}
        </p>
      </div>

      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              decide.mutate(
                {
                  id: row.id,
                  decision: "REJECTED",
                  ...(reason.trim() ? { reason: reason.trim() } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(
                      t("approvals.rejected", { name: row.displayName })
                    )
                    setRejecting(false)
                    setReason("")
                    onDecided()
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t("approvals.rejectTitle", { name: row.displayName })}
              </DialogTitle>
              <DialogDescription>{t("approvals.rejectBody")}</DialogDescription>
            </DialogHeader>
            {payment?.status === "PAID" ? (
              <p
                role="note"
                className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
              >
                {t("approvals.rejectPaid", {
                  amount: formatMoney(payment.amountCents, payment.currency),
                })}
              </p>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ap-reason">{t("approvals.rejectReason")}</Label>
              <Textarea
                id="ap-reason"
                autoFocus
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRejecting(false)}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={decide.isPending}
              >
                {t("approvals.reject")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}

function ApplicationsQueue() {
  const { t } = useTranslation("admin-members")
  const list = useMemberList({
    filter: PENDING_FILTER,
    asOf: undefined,
    pageSize: 50,
  })
  const payments = useApplicationPayments()
  const paymentOf = React.useMemo(
    () => new Map((payments.data ?? []).map((item) => [item.memberId, item])),
    [payments.data]
  )
  const refunds = (payments.data ?? []).filter((item) => item.refundNeeded)
  const rows = React.useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  )
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [checked, setChecked] = React.useState<Set<string>>(new Set())
  const [spamOpen, setSpamOpen] = React.useState(false)
  const { can } = useSession()
  const { dismiss } = useMemberActions()
  const checkedRows = rows.filter((row) => checked.has(row.id))
  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const index = Math.max(
    0,
    rows.findIndex((row) => row.id === selectedId)
  )
  const current = rows[index]

  const move = React.useCallback(
    (delta: number) => {
      if (rows.length === 0) return
      const next = rows[(index + delta + rows.length) % rows.length]
      if (next) setSelectedId(next.id)
    },
    [rows, index]
  )

  if (list.isPending) return <Skeleton className="h-64 w-full" />
  if (list.isError)
    return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
  if (rows.length === 0)
    return (
      <div className="flex flex-col gap-4">
        <RefundsNeeded items={refunds} />
        <EmptyState
          icon={Inbox}
          title={t("approvals.emptyTitle")}
          description={t("approvals.emptyBody")}
        />
      </div>
    )

  return (
    <div className="flex flex-col gap-4">
      <RefundsNeeded items={refunds} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_1fr]">
        <nav aria-label={t("approvals.queue")} className="flex flex-col gap-1">
          <h2 className="px-1 text-sm font-medium text-muted-foreground">
            {t("approvals.waiting", { count: rows.length })}
          </h2>
          <div className="flex flex-wrap items-center gap-2 px-1">
            <Checkbox
              id="apps-select-all"
              checked={checkedRows.length === rows.length}
              indeterminate={
                checkedRows.length > 0 && checkedRows.length < rows.length
              }
              onCheckedChange={(on) =>
                setChecked(
                  on === true ? new Set(rows.map((r) => r.id)) : new Set()
                )
              }
            />
            <Label htmlFor="apps-select-all" className="text-sm">
              {t("approvals.spam.selectAll")}
            </Label>
            {checkedRows.length > 0 ? (
              <Button
                size="sm"
                variant="destructive"
                className="ml-auto"
                onClick={() => setSpamOpen(true)}
              >
                {t("approvals.spam.action", { count: checkedRows.length })}
              </Button>
            ) : null}
          </div>
          <ul className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto lg:max-h-[70dvh]">
            {rows.map((row) => (
              <li key={row.id} className="flex items-start gap-2">
                <Checkbox
                  className="mt-3"
                  aria-label={t("approvals.spam.select", {
                    name: row.displayName,
                  })}
                  checked={checked.has(row.id)}
                  onCheckedChange={() => toggle(row.id)}
                />
                <button
                  type="button"
                  onClick={() => setSelectedId(row.id)}
                  aria-current={row.id === current?.id}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col rounded-lg border px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    row.id === current?.id
                      ? "border-primary bg-accent"
                      : "hover:bg-muted"
                  )}
                >
                  <span className="truncate font-medium">
                    {row.displayName}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {fmtDate(row.createdAt)}
                    {row.institution ? ` · ${row.institution}` : ""}
                  </span>
                  {paymentOf.has(row.id) ? (
                    <span className="mt-1">
                      <PaymentBadge payment={paymentOf.get(row.id)} />
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
          {list.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("actions.loadMore")}
            </Button>
          ) : null}
        </nav>
        <Dialog open={spamOpen} onOpenChange={setSpamOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t("approvals.spam.title", { count: checkedRows.length })}
              </DialogTitle>
              <DialogDescription>{t("approvals.spam.body")}</DialogDescription>
            </DialogHeader>
            <ul className="max-h-40 overflow-y-auto text-sm text-muted-foreground">
              {checkedRows.map((row) => (
                <li key={row.id} className="truncate">
                  {row.displayName} · {row.email}
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="outline" onClick={() => setSpamOpen(false)}>
                {t("approvals.spam.cancel")}
              </Button>
              {(
                [
                  ["REJECT", can(PERMISSIONS.MEMBERS_APPROVE)],
                  ["DELETE", can(PERMISSIONS.MEMBERS_DELETE)],
                ] as const
              ).map(([action, allowed]) =>
                allowed ? (
                  <Button
                    key={action}
                    variant={action === "DELETE" ? "destructive" : "default"}
                    disabled={dismiss.isPending}
                    onClick={() =>
                      dismiss.mutate(
                        { ids: checkedRows.map((r) => r.id), action },
                        {
                          onSuccess: (result) => {
                            toast.success(
                              t("approvals.spam.done", {
                                count: result.dismissed,
                              })
                            )
                            setChecked(new Set())
                            setSpamOpen(false)
                            setSelectedId(null)
                          },
                        }
                      )
                    }
                  >
                    {t(`approvals.spam.${action}`)}
                  </Button>
                ) : null
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {current ? (
          <ReviewPanel
            key={current.id}
            payment={paymentOf.get(current.id)}
            row={current}
            position={index + 1}
            total={rows.length}
            onPrev={() => move(-1)}
            onNext={() => move(1)}
            onDecided={() => {
              const next = rows[index + 1] ?? rows[index - 1]
              setSelectedId(next && next.id !== current.id ? next.id : null)
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

// --- Resignations ----------------------------------------------------------------

function ResignationDialog({
  request,
  decision,
  onClose,
}: {
  request: ResignationView | null
  decision: "APPROVED" | "REJECTED"
  onClose: () => void
}) {
  const { t } = useTranslation("admin-members")
  const decide = useDecideResignation()
  const [effective, setEffective] = React.useState("")
  const [note, setNote] = React.useState("")
  const date = effective || toDateInput(request?.desiredEndDate)

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        {request ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              decide.mutate(
                {
                  id: request.id,
                  decision,
                  ...(decision === "APPROVED" && date
                    ? { effectiveAt: date }
                    : {}),
                  ...(note.trim() ? { note: note.trim() } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(
                      t(
                        decision === "APPROVED"
                          ? "resignations.approved"
                          : "resignations.rejected",
                        {
                          name: request.memberName,
                        }
                      )
                    )
                    setNote("")
                    setEffective("")
                    onClose()
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  decision === "APPROVED"
                    ? "resignations.approveTitle"
                    : "resignations.rejectTitle",
                  {
                    name: request.memberName,
                  }
                )}
              </DialogTitle>
              <DialogDescription>
                {t(
                  decision === "APPROVED"
                    ? "resignations.approveBody"
                    : "resignations.rejectBody"
                )}
              </DialogDescription>
            </DialogHeader>
            {decision === "APPROVED" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="rs-date">{t("resignations.effectiveAt")}</Label>
                <Input
                  id="rs-date"
                  type="date"
                  value={date}
                  onChange={(event) => setEffective(event.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                  {t("resignations.effectiveHint")}
                </p>
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="rs-note">{t("resignations.note")}</Label>
              <Textarea
                id="rs-note"
                maxLength={1000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant={decision === "APPROVED" ? "default" : "destructive"}
                disabled={decide.isPending}
              >
                {t(
                  decision === "APPROVED"
                    ? "approvals.approve"
                    : "approvals.reject"
                )}
              </Button>
            </DialogFooter>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ResignationsQueue() {
  const { t } = useTranslation("admin-members")
  const [status, setStatus] = React.useState<ResignationStatus | "ALL">(
    "PENDING"
  )
  const list = useResignations(status)
  const rows = list.data?.pages.flatMap((page) => page.items) ?? []
  const [target, setTarget] = React.useState<{
    request: ResignationView
    decision: "APPROVED" | "REJECTED"
  } | null>(null)

  return (
    <div className="flex flex-col gap-3">
      <div className="max-w-48">
        <NativeSelect
          aria-label={t("resignations.status")}
          value={status}
          onChange={(event) => setStatus(event.target.value as typeof status)}
        >
          {(
            [
              "PENDING",
              "APPROVED",
              "APPLIED",
              "REJECTED",
              "WITHDRAWN",
              "ALL",
            ] as const
          ).map((value) => (
            <option key={value} value={value}>
              {t(`resignations.statuses.${value}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
      {list.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={t("resignations.emptyTitle")}
          description={t("resignations.emptyBody")}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((request) => (
            <li
              key={request.id}
              className="flex flex-col gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  to="/admin/members/$id"
                  params={{ id: request.memberId } as never}
                  className="font-medium hover:underline"
                >
                  {request.memberName}
                </Link>
                <Badge
                  variant={
                    request.status === "PENDING" ? "outline" : "secondary"
                  }
                >
                  {t(`resignations.statuses.${request.status}`)}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                {t("resignations.desired", {
                  date: fmtDate(request.desiredEndDate),
                })}
                {request.effectiveAt
                  ? ` · ${t("resignations.effective", { date: fmtDate(request.effectiveAt) })}`
                  : ""}
                {" · "}
                {t("resignations.requested", {
                  date: fmtDate(request.createdAt),
                })}
              </p>
              {request.reason ? (
                <p className="text-sm">“{request.reason}”</p>
              ) : null}
              {request.decisionNote ? (
                <p className="text-sm text-muted-foreground">
                  {t("resignations.decisionNote", {
                    note: request.decisionNote,
                  })}
                </p>
              ) : null}
              {request.status === "PENDING" ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => setTarget({ request, decision: "APPROVED" })}
                  >
                    <Check data-icon="inline-start" />
                    {t("approvals.approve")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setTarget({ request, decision: "REJECTED" })}
                  >
                    <X data-icon="inline-start" />
                    {t("approvals.reject")}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button
          variant="outline"
          className="self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t("actions.loadMore")}
        </Button>
      ) : null}
      <ResignationDialog
        key={target?.request.id ?? "none"}
        request={target?.request ?? null}
        decision={target?.decision ?? "APPROVED"}
        onClose={() => setTarget(null)}
      />
    </div>
  )
}

export function ApprovalsPage() {
  const { t } = useTranslation("admin-members")
  const search = useSearch({ strict: false }) as ApprovalsSearch
  const navigate = useNavigate()
  const resignations = useModule("resignations")
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("approvals.title")}
        description={t("approvals.description")}
      />
      {!resignations ? (
        <ApplicationsQueue />
      ) : (
        <Tabs
          value={search.tab ?? "applications"}
          onValueChange={(value) =>
            void navigate({
              to: "/admin/members/approvals",
              search: {
                tab: value === "resignations" ? "resignations" : undefined,
              } as never,
              replace: true,
            })
          }
        >
          <TabsList variant="line">
            <TabsTrigger value="applications">
              {t("approvals.tabApplications")}
            </TabsTrigger>
            <TabsTrigger value="resignations">
              {t("approvals.tabResignations")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="applications" className="pt-3">
            <ApplicationsQueue />
          </TabsContent>
          <TabsContent value="resignations" className="pt-3">
            <ResignationsQueue />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
