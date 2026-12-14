import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import {
  Ban,
  CircleCheck,
  Download,
  FileSpreadsheet,
  Landmark,
  Plus,
  ReceiptText,
  Send,
  TriangleAlert,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, type PayoutBlocker } from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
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
import { formatMoney } from "@/lib/format"
import { flatten } from "../api"
import { Stat, Steps } from "../components/bits"
import {
  useCreatePayout,
  usePayout,
  usePayoutAction,
  usePayoutPreview,
  usePayouts,
  type PayoutBatch,
  type PayoutBatchFull,
  type PayoutPlan,
} from "../expenses-api"
import { expenseErrorMessage, payoutBadge } from "../expenses-lib"
import { dayInput, fmtDateTime, fmtDay, nextBusinessDay } from "../lib"
import type { PayoutsSearch } from "../search"

const ROUTE = "/admin/finance/payouts" as const

function batchStep(status: string): number {
  switch (status) {
    case "CREATED":
      return 1
    case "SUBMITTED":
      return 2
    case "PROCESSED":
      return 3
    default:
      return 0
  }
}

export function PayoutsPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as PayoutsSearch
  const navigate = useNavigate()
  const setSearch = (patch: Partial<PayoutsSearch>) =>
    void navigate({
      to: ROUTE,
      search: ((previous: PayoutsSearch) => ({
        ...previous,
        ...patch,
      })) as never,
      replace: true,
    })
  const list = usePayouts()
  const rows = flatten(list.data)

  const columns = React.useMemo<ColumnDef<PayoutBatch, unknown>[]>(
    () => [
      {
        id: "message",
        header: t("payouts.batch"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-medium">{row.original.messageId}</span>
            <span className="md:hidden">
              <PayoutBadge status={row.original.status} />
            </span>
          </span>
        ),
      },
      {
        id: "status",
        header: t("payouts.status"),
        meta: { mobile: "hidden" },
        cell: ({ row }) => <PayoutBadge status={row.original.status} />,
      },
      {
        id: "date",
        header: t("payouts.executionDate"),
        cell: ({ row }) => fmtDay(row.original.requestedExecutionDate),
      },
      {
        id: "items",
        header: t("payouts.items"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.itemCount,
      },
      {
        id: "total",
        header: t("payouts.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "outcome",
        header: t("payouts.outcome"),
        cell: ({ row }) => <Outcome batch={row.original} />,
      },
    ],
    [t]
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("payouts.title")}
        description={t("payouts.description")}
        actions={
          <>
            <ButtonLink
              to={"/admin/finance/expenses" as never}
              variant="outline"
            >
              <ReceiptText data-icon="inline-start" />
              {t("expenses.title")}
            </ButtonLink>
            <Button onClick={() => setSearch({ new: true })}>
              <Plus data-icon="inline-start" />
              {t("payouts.new")}
            </Button>
          </>
        }
      />

      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onRowClick={(row) => setSearch({ id: row.id })}
        hasNextPage={list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
        empty={
          <EmptyState
            icon={Landmark}
            title={t("payouts.none")}
            description={t("payouts.noneBody")}
            action={
              <Button onClick={() => setSearch({ new: true })}>
                <Plus data-icon="inline-start" />
                {t("payouts.new")}
              </Button>
            }
          />
        }
      />

      {search.new ? (
        <NewPayoutDialog
          onClose={() => setSearch({ new: undefined })}
          onCreated={(id) => setSearch({ new: undefined, id })}
        />
      ) : null}
      <BatchSheet
        id={search.id ?? null}
        onClose={() => setSearch({ id: undefined })}
      />
    </div>
  )
}

function PayoutBadge({ status }: { status: string }) {
  const { t } = useTranslation("admin-finance")
  return (
    <Badge variant={payoutBadge(status)}>
      {t(`payouts.statuses.${status}`)}
    </Badge>
  )
}

function Outcome({ batch }: { batch: PayoutBatch }) {
  const { t } = useTranslation("admin-finance")
  if (batch.status === "CANCELLED") return <>—</>
  const parts = [
    batch.paidCount > 0
      ? t("payouts.paidCount", { count: batch.paidCount })
      : null,
    batch.returnedCount > 0
      ? t("payouts.returnedCount", { count: batch.returnedCount })
      : null,
    batch.pendingCount > 0
      ? t("payouts.pendingCount", { count: batch.pendingCount })
      : null,
  ].filter(Boolean)
  return <span className="text-sm">{parts.join(" · ") || "—"}</span>
}

// --- New payout ------------------------------------------------------------------------------

function NewPayoutDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const preview = usePayoutPreview()
  const create = useCreatePayout()
  const [date, setDate] = React.useState(() => nextBusinessDay(1))
  const [previewed, setPreviewed] = React.useState<string | null>(null)
  const [deselected, setDeselected] = React.useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [confirming, setConfirming] = React.useState(false)
  const plan: PayoutPlan | null =
    preview.data && previewed === date ? preview.data : null

  const run = React.useCallback(
    (executionDate: string) =>
      preview.mutate(
        { executionDate },
        { onSuccess: () => setPreviewed(executionDate) }
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  // The preview is a read: refresh it whenever the date changes.
  React.useEffect(() => {
    if (!date) return
    const handle = setTimeout(() => run(date), 300)
    return () => clearTimeout(handle)
  }, [date, run])

  const selected = plan
    ? plan.items.filter((item) => !deselected.has(item.claimId))
    : []
  const selectedTotal = selected.reduce(
    (sum, item) => sum + item.amountCents,
    0
  )
  const blocked =
    !plan ||
    plan.blockers.some((blocker) => blocker !== "nothing_to_pay") ||
    selected.length === 0
  const allSelected = !!plan && selected.length === plan.items.length

  const toggle = (claimId: string, on: boolean) =>
    setDeselected((previous) => {
      const next = new Set(previous)
      if (on) next.delete(claimId)
      else next.add(claimId)
      return next
    })

  const body = {
    executionDate: date,
    claimIds: selected.map((item) => item.claimId),
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("payouts.newTitle")}</DialogTitle>
          <DialogDescription>{t("payouts.newBody")}</DialogDescription>
        </DialogHeader>

        <Field className="sm:max-w-xs">
          <FieldLabel htmlFor="payout-date">
            {t("payouts.executionDate")}
          </FieldLabel>
          <Input
            id="payout-date"
            type="date"
            min={dayInput()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <FieldDescription>{t("payouts.dateHint")}</FieldDescription>
        </Field>

        {preview.isError ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription className="flex flex-wrap items-center gap-2">
              {expenseErrorMessage(preview.error)}
              <Button size="sm" variant="outline" onClick={() => run(date)}>
                {t("common.retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {preview.isPending && !plan ? (
          <Skeleton className="h-48 w-full" aria-busy />
        ) : plan ? (
          <div className="flex flex-col gap-4">
            <Blockers blockers={plan.blockers} />

            {plan.debtor ? (
              <p className="text-sm text-muted-foreground">
                {t("payouts.fromAccount", {
                  name: plan.debtor.name,
                  iban: plan.debtor.ibanMasked,
                })}
              </p>
            ) : null}

            <div className="grid grid-cols-2 gap-4">
              <Stat
                label={t("payouts.selected")}
                value={t("payouts.selectedOf", {
                  count: selected.length,
                  total: plan.items.length,
                })}
              />
              <Stat
                label={t("payouts.total")}
                value={formatMoney(selectedTotal, plan.currency)}
              />
            </div>

            {plan.items.length > 0 ? (
              <div className="rounded-lg border">
                <label className="flex items-center gap-3 border-b bg-muted/50 px-3 py-2 text-sm font-medium">
                  <Checkbox
                    checked={allSelected}
                    indeterminate={!allSelected && selected.length > 0}
                    onCheckedChange={(on) =>
                      setDeselected(
                        on
                          ? new Set()
                          : new Set(plan.items.map((item) => item.claimId))
                      )
                    }
                  />
                  {t("payouts.selectAll")}
                </label>
                <ul className="max-h-72 divide-y overflow-y-auto">
                  {plan.items.map((item) => (
                    <li key={item.claimId}>
                      <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-muted/40">
                        <Checkbox
                          className="mt-0.5"
                          checked={!deselected.has(item.claimId)}
                          onCheckedChange={(on) => toggle(item.claimId, on)}
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="truncate font-medium">
                              {item.displayName}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {formatMoney(item.amountCents, plan.currency)}
                            </span>
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            <span className="tabular-nums">
                              {item.claimNumber}
                            </span>{" "}
                            · {item.description}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {item.accountHolder} ·{" "}
                            <span className="font-mono">{item.ibanMasked}</span>
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {plan.skipped.length > 0 ? (
              <details className="rounded-lg border p-3" open>
                <summary className="cursor-pointer text-sm font-medium">
                  {t("payouts.skipped", { count: plan.skipped.length })}
                </summary>
                <ul className="mt-2 flex flex-col divide-y text-sm">
                  {plan.skipped.map((skip) => (
                    <li
                      key={`${skip.claimId}-${skip.reason}`}
                      className="flex flex-col gap-0.5 py-2"
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <Link
                          to="/admin/finance/expenses"
                          search={{ id: skip.claimId, status: "all" } as never}
                          className="font-medium tabular-nums underline underline-offset-2"
                        >
                          {skip.claimNumber}
                        </Link>
                        <span>{skip.displayName}</span>
                      </span>
                      <span className="text-muted-foreground">
                        {t(`payouts.skipReasons.${skip.reason}`)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={blocked || create.isPending}
            onClick={() => setConfirming(true)}
          >
            {t("payouts.create", { count: selected.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("payouts.createTitle")}
        description={t("payouts.createBody", {
          count: selected.length,
          total: formatMoney(selectedTotal, plan?.currency ?? "EUR"),
          date: fmtDay(date),
        })}
        confirmLabel={t("payouts.createConfirm")}
        destructive={false}
        pending={create.isPending}
        onConfirm={() =>
          create.mutate(body, {
            onSuccess: (batch) => {
              setConfirming(false)
              toast.success(t("payouts.created"))
              onCreated(batch.id)
            },
            onError: (error) => {
              setConfirming(false)
              toast.error(expenseErrorMessage(error))
              run(date)
            },
          })
        }
      />
    </Dialog>
  )
}

function Blockers({ blockers }: { blockers: PayoutBlocker[] }) {
  const { t } = useTranslation("admin-finance")
  const { can } = useSession()
  const invoicing = useModule("invoicing")
  if (blockers.length === 0) return null
  if (blockers.length === 1 && blockers[0] === "nothing_to_pay") {
    return (
      <Alert>
        <CircleCheck />
        <AlertTitle>{t("payouts.blockers.nothing_to_pay")}</AlertTitle>
        <AlertDescription>{t("payouts.nothingBody")}</AlertDescription>
      </Alert>
    )
  }
  const canFix =
    (can(PERMISSIONS.SETTINGS_MANAGE) || can(PERMISSIONS.PAYMENTS_MANAGE)) &&
    invoicing
  return (
    <Alert variant="destructive">
      <TriangleAlert />
      <AlertTitle>{t("payouts.blocked")}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <ul className="list-disc pl-4">
          {blockers
            .filter((blocker) => blocker !== "nothing_to_pay")
            .map((blocker) => (
              <li key={blocker}>{t(`payouts.blockers.${blocker}`)}</li>
            ))}
        </ul>
        {blockers.includes("debtor_not_configured") ? (
          canFix ? (
            <span>
              <ButtonLink
                to={"/admin/settings/billing" as never}
                variant="outline"
                size="sm"
              >
                {t("payouts.openBillingSettings")}
              </ButtonLink>
            </span>
          ) : (
            <span>{t("payouts.askSettingsManager")}</span>
          )
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

// --- One batch ---------------------------------------------------------------------------------

type Pending = "submit" | "processed" | "cancel" | null

function BatchSheet({
  id,
  onClose,
}: {
  id: string | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const batch = usePayout(id)
  const action = usePayoutAction()
  const [pending, setPending] = React.useState<Pending>(null)
  const data = batch.data

  const run = (kind: "submit" | "processed" | "cancel", done: string) =>
    id &&
    action.mutate(
      { id, action: kind },
      {
        onSuccess: () => {
          toast.success(done)
          setPending(null)
        },
        onError: (error) => {
          setPending(null)
          toast.error(expenseErrorMessage(error))
        },
      }
    )

  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {batch.isError ? (
          <>
            <SheetTitle className="sr-only">{t("payouts.batch")}</SheetTitle>
            <ErrorState
              error={batch.error}
              onRetry={() => void batch.refetch()}
            />
          </>
        ) : !data ? (
          <div className="flex flex-col gap-3 p-4" aria-busy>
            <SheetTitle className="sr-only">{t("payouts.batch")}</SheetTitle>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                {data.messageId}
                <PayoutBadge status={data.status} />
              </SheetTitle>
              <SheetDescription>
                {t("payouts.sheetSub", {
                  count: data.itemCount,
                  total: formatMoney(data.totalCents, data.currency),
                  date: fmtDay(data.requestedExecutionDate),
                })}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-5 px-4 pb-6">
              {data.status !== "CANCELLED" ? (
                <Steps
                  steps={[
                    t("payouts.steps.created"),
                    t("payouts.steps.submitted"),
                    t("payouts.steps.processed"),
                  ]}
                  current={batchStep(data.status)}
                />
              ) : null}

              <StatusPanel
                batch={data}
                busy={action.isPending}
                onSubmit={() => setPending("submit")}
                onProcessed={() => setPending("processed")}
                onCancel={() => setPending("cancel")}
              />

              {data.status !== "CANCELLED" ? (
                <div className="grid grid-cols-3 gap-4">
                  <Stat
                    label={t("payouts.itemStatus.PAID")}
                    value={data.paidCount}
                  />
                  <Stat
                    label={t("payouts.itemStatus.PENDING")}
                    value={data.pendingCount}
                  />
                  <Stat
                    label={t("payouts.itemStatus.RETURNED")}
                    value={data.returnedCount}
                    {...(data.returnedCount > 0
                      ? { tone: "warn" as const }
                      : {})}
                  />
                </div>
              ) : null}

              <section
                aria-labelledby="payout-items"
                className="flex flex-col gap-2"
              >
                <h3
                  id="payout-items"
                  className="font-heading text-sm font-semibold"
                >
                  {t("payouts.itemsHeading")}
                </h3>
                <ul className="flex flex-col divide-y rounded-lg border text-sm">
                  {data.items.map((item) => (
                    <li key={item.id} className="flex flex-col gap-1 p-3">
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate font-medium">
                            {item.member?.displayName ?? item.creditorName}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            <Link
                              to="/admin/finance/expenses"
                              search={
                                { id: item.claimId, status: "all" } as never
                              }
                              className="tabular-nums underline underline-offset-2"
                            >
                              {item.claimNumber}
                            </Link>{" "}
                            · {item.creditorName} ·{" "}
                            <span className="font-mono">
                              {item.creditorIbanMasked}
                            </span>
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className="tabular-nums">
                            {formatMoney(item.amountCents, data.currency)}
                          </span>
                          <ItemBadge
                            status={item.status}
                            cancelled={item.returnReason === "batch_cancelled"}
                          />
                        </span>
                      </div>
                      {item.status === "RETURNED" && item.returnReason ? (
                        <p className="text-xs text-muted-foreground">
                          {item.returnReason === "batch_cancelled"
                            ? t("payouts.returnCancelled")
                            : t("payouts.returnReason", {
                                reason: item.returnReason,
                              })}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {data.returnedCount > 0 && data.status !== "CANCELLED" ? (
                  <p className="text-xs text-muted-foreground">
                    {t("payouts.returnedHint")}
                  </p>
                ) : null}
              </section>

              <p className="text-xs text-muted-foreground">
                {t("payouts.reference", { id: data.paymentInfoId })}
              </p>
            </div>

            <ConfirmDialog
              open={pending === "submit"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("payouts.submitTitle")}
              description={t("payouts.submitBody")}
              confirmLabel={t("payouts.submitConfirm")}
              destructive={false}
              pending={action.isPending}
              onConfirm={() => run("submit", t("payouts.submitted"))}
            />
            <ConfirmDialog
              open={pending === "processed"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("payouts.processedTitle")}
              description={t("payouts.processedBody", {
                count: data.pendingCount,
              })}
              confirmLabel={t("payouts.processedConfirm")}
              destructive={false}
              pending={action.isPending}
              onConfirm={() => run("processed", t("payouts.processedDone"))}
            />
            <ConfirmDialog
              open={pending === "cancel"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("payouts.cancelTitle")}
              description={
                data.status === "SUBMITTED"
                  ? t("payouts.cancelBodySubmitted")
                  : t("payouts.cancelBody")
              }
              confirmLabel={t("payouts.cancelConfirm")}
              pending={action.isPending}
              onConfirm={() => run("cancel", t("payouts.cancelled"))}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function ItemBadge({
  status,
  cancelled,
}: {
  status: string
  cancelled: boolean
}) {
  const { t } = useTranslation("admin-finance")
  return (
    <Badge
      variant={
        status === "PAID"
          ? "default"
          : status === "PENDING"
            ? "secondary"
            : cancelled
              ? "outline"
              : "destructive"
      }
    >
      {cancelled
        ? t("payouts.itemCancelled")
        : t(`payouts.itemStatus.${status}`)}
    </Badge>
  )
}

/** One panel that says exactly what state the file is in and what to do next. */
function StatusPanel({
  batch,
  busy,
  onSubmit,
  onProcessed,
  onCancel,
}: {
  batch: PayoutBatchFull
  busy: boolean
  onSubmit: () => void
  onProcessed: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const { can } = useSession()
  const bankOn = useModule("bank")
  const canImport = bankOn && can(PERMISSIONS.PAYMENTS_MANAGE)
  const download = (
    <a
      href={`/api/expenses/payouts/${batch.id}/xml`}
      download
      className={buttonVariants({
        variant: batch.status === "CREATED" ? "default" : "outline",
      })}
    >
      <Download data-icon="inline-start" />
      {t("payouts.download")}
    </a>
  )
  const cancel = (
    <Button variant="ghost" disabled={busy} onClick={onCancel}>
      <Ban data-icon="inline-start" />
      {t("payouts.cancelBatch")}
    </Button>
  )
  return (
    <Alert>
      {batch.status === "PROCESSED" ? <CircleCheck /> : <Landmark />}
      <AlertTitle>{t(`payouts.panel.${batch.status}.title`)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>
          {t(`payouts.panel.${batch.status}.body`, {
            submitted: fmtDateTime(batch.submittedAt),
            processed: fmtDateTime(batch.processedAt),
            cancelled: fmtDateTime(batch.cancelledAt),
            date: fmtDay(batch.requestedExecutionDate),
          })}
        </span>
        {batch.status === "SUBMITTED" || batch.status === "CREATED" ? (
          <span>
            {canImport
              ? t("payouts.statementHint")
              : bankOn
                ? t("payouts.statementHintNoAccess")
                : t("payouts.statementHintNoModule")}
          </span>
        ) : null}
        <span className="flex flex-wrap gap-2">
          {batch.status === "CREATED" ? (
            <>
              {download}
              <Button variant="outline" disabled={busy} onClick={onSubmit}>
                <Send data-icon="inline-start" />
                {t("payouts.markSubmitted")}
              </Button>
              {batch.paidCount === 0 ? cancel : null}
            </>
          ) : null}
          {batch.status === "SUBMITTED" ? (
            <>
              {canImport ? (
                <ButtonLink
                  to={"/admin/finance/bank" as never}
                  variant="outline"
                >
                  <FileSpreadsheet data-icon="inline-start" />
                  {t("payouts.importStatement")}
                </ButtonLink>
              ) : null}
              <Button
                variant={canImport ? "outline" : "default"}
                disabled={busy}
                onClick={onProcessed}
              >
                {busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <CircleCheck data-icon="inline-start" />
                )}
                {t("payouts.markProcessed")}
              </Button>
              {download}
              {batch.paidCount === 0 ? cancel : null}
            </>
          ) : null}
          {batch.status === "PROCESSED" ? download : null}
        </span>
      </AlertDescription>
    </Alert>
  )
}
