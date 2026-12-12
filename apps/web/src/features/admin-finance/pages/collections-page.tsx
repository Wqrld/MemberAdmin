import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import {
  Ban,
  CalendarClock,
  CircleCheck,
  Download,
  Landmark,
  Plus,
  Send,
  TriangleAlert,
  Undo2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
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
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  flatten,
  useBillingSettings,
  useCollection,
  useCollectionAction,
  useCollectionPreview,
  useCollections,
  useCreateCollection,
  useReverseItem,
  type CollectionBatch,
  type CollectionItem,
  type Preview,
} from "../api"
import { MemberLink, Stat, Steps } from "../components/bits"
import { dayInput, fmtDateTime, fmtDay, nextBusinessDay } from "../lib"
import type { CollectionsSearch } from "../search"

const ROUTE = "/admin/finance/collections" as const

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

export function CollectionsPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as CollectionsSearch
  const navigate = useNavigate()
  const setSearch = (patch: Partial<CollectionsSearch>) =>
    void navigate({
      to: ROUTE,
      search: ((previous: CollectionsSearch) => ({
        ...previous,
        ...patch,
      })) as never,
      replace: true,
    })
  const list = useCollections()
  const rows = flatten(list.data)
  const settings = useBillingSettings()

  const columns = React.useMemo<ColumnDef<CollectionBatch, unknown>[]>(
    () => [
      {
        id: "message",
        header: t("collections.batch"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="font-medium">{row.original.messageId}</span>
        ),
      },
      {
        id: "status",
        header: t("collections.status"),
        cell: ({ row }) => <BatchBadge status={row.original.status} />,
      },
      {
        id: "date",
        header: t("collections.collectionDate"),
        cell: ({ row }) => fmtDay(row.original.requestedCollectionDate),
      },
      {
        id: "items",
        header: t("collections.items"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.itemCount,
      },
      {
        id: "total",
        header: t("collections.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "outcome",
        header: t("collections.outcome"),
        cell: ({ row }) =>
          row.original.reversedCount > 0
            ? t("collections.outcomeReversed", {
                count: row.original.reversedCount,
              })
            : "—",
      },
    ],
    [t]
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("collections.title")}
        description={t("collections.description")}
        actions={
          <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
            <Button onClick={() => setSearch({ new: true })}>
              <Plus data-icon="inline-start" />
              {t("collections.new")}
            </Button>
          </Can>
        }
      />

      {settings.data && !settings.data.directDebitReady ? (
        <Alert>
          <Landmark />
          <AlertTitle>{t("collections.notReady")}</AlertTitle>
          <AlertDescription>
            {t("collections.notReadyBody")}{" "}
            <Can permission={PERMISSIONS.SETTINGS_MANAGE}>
              <ButtonLink
                to={"/admin/settings/billing" as never}
                variant="outline"
                size="sm"
              >
                {t("overview.ddSetUp")}
              </ButtonLink>
            </Can>
          </AlertDescription>
        </Alert>
      ) : null}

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
            title={t("collections.none")}
            description={t("collections.noneBody")}
            action={
              <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
                <Button onClick={() => setSearch({ new: true })}>
                  <Plus data-icon="inline-start" />
                  {t("collections.new")}
                </Button>
              </Can>
            }
          />
        }
      />

      {search.new ? (
        <NewCollectionDialog
          leadDays={Math.max(
            settings.data?.collectionLeadDays ?? 2,
            settings.data?.preNotificationDays ?? 14
          )}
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

function BatchBadge({ status }: { status: string }) {
  const { t } = useTranslation("admin-finance")
  return (
    <Badge
      variant={
        status === "PROCESSED"
          ? "default"
          : status === "CANCELLED"
            ? "outline"
            : "secondary"
      }
    >
      {t(`collections.statuses.${status}`)}
    </Badge>
  )
}

function NewCollectionDialog({
  leadDays,
  onClose,
  onCreated,
}: {
  leadDays: number
  onClose: () => void
  onCreated: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const preview = useCollectionPreview()
  const create = useCreateCollection()
  const [date, setDate] = React.useState(() => nextBusinessDay(leadDays))
  const [dueBy, setDueBy] = React.useState("")
  const [confirming, setConfirming] = React.useState(false)
  const body = {
    requestedCollectionDate: date,
    ...(dueBy ? { dueBy } : {}),
  }
  const key = JSON.stringify(body)
  const [previewed, setPreviewed] = React.useState<string | null>(null)
  const plan: Preview | null =
    preview.data && previewed === key ? preview.data : null

  // The preview is a read: refresh it whenever the inputs change.
  const run = () => preview.mutate(body, { onSuccess: () => setPreviewed(key) })
  React.useEffect(() => {
    const handle = setTimeout(
      () => preview.mutate(body, { onSuccess: () => setPreviewed(key) }),
      350
    )
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const blocked =
    (plan?.blockers.length ?? 0) > 0 || (plan?.itemCount ?? 0) === 0

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("collections.newTitle")}</DialogTitle>
          <DialogDescription>{t("collections.newBody")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="col-date">
              {t("collections.collectionDate")}
            </FieldLabel>
            <Input
              id="col-date"
              type="date"
              min={dayInput()}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
            <FieldDescription>
              {t("collections.dateHint", {
                days: leadDays,
                earliest: fmtDay(nextBusinessDay(leadDays)),
              })}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="col-due">{t("collections.dueBy")}</FieldLabel>
            <Input
              id="col-due"
              type="date"
              value={dueBy}
              onChange={(event) => setDueBy(event.target.value)}
            />
            <FieldDescription>{t("collections.dueByHint")}</FieldDescription>
          </Field>
        </div>

        {preview.isError ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>
              {errorMessage(preview.error)}{" "}
              <Button size="sm" variant="outline" onClick={run}>
                {t("common.retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {preview.isPending && !plan ? (
          <Skeleton className="h-40 w-full" aria-busy />
        ) : plan ? (
          <PreviewView plan={plan} onPickDate={setDate} />
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!plan || blocked || create.isPending}
            onClick={() => setConfirming(true)}
          >
            {t("collections.create", { count: plan?.itemCount ?? 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("collections.createTitle")}
        description={t("collections.createBody", {
          count: plan?.itemCount ?? 0,
          total: formatMoney(plan?.totalCents ?? 0, plan?.currency ?? "EUR"),
          date: fmtDay(plan?.requestedCollectionDate),
        })}
        confirmLabel={t("collections.createConfirm")}
        destructive={false}
        pending={create.isPending}
        onConfirm={() =>
          create.mutate(body, {
            onSuccess: (batch) => {
              setConfirming(false)
              toast.success(t("collections.created"))
              onCreated(batch.id)
            },
            onError: (error) => {
              setConfirming(false)
              toast.error(errorMessage(error))
            },
          })
        }
      />
    </Dialog>
  )
}

function PreviewView({
  plan,
  onPickDate,
}: {
  plan: Preview
  onPickDate: (date: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  // Invoices that fall due after the chosen date are the usual reason a fresh
  // run shows an empty batch: offer the first collection date that covers them.
  const dueDates = plan.skipped
    .filter((skip) => skip.reason === "not_due_yet" && skip.dueAt)
    .map((skip) => skip.dueAt as string)
    .sort()
  const suggestion = dueDates[0] ? suggestCollectionDate(dueDates[0]) : null
  return (
    <div className="flex flex-col gap-4">
      {plan.blockers.length > 0 ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>{t("collections.blocked")}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {plan.blockers.map((blocker) => (
                <li key={blocker}>
                  {t(`collections.blockers.${blocker}`, {
                    defaultValue: blocker,
                  })}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {plan.toNotifyCount > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("collections.notifyHint", { count: plan.toNotifyCount })}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t("collections.items")} value={plan.itemCount} />
        <Stat
          label={t("collections.total")}
          value={formatMoney(plan.totalCents, plan.currency)}
        />
        <Stat
          label="FRST"
          value={plan.frstCount}
          hint={t("collections.frstHint")}
        />
        <Stat
          label="RCUR"
          value={plan.rcurCount}
          hint={t("collections.rcurHint")}
        />
      </div>
      {plan.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("collections.nothing")}
        </p>
      ) : (
        <div className="max-h-64 overflow-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-left">
              <tr>
                <th className="p-2 font-medium">{t("invoices.member")}</th>
                <th className="p-2 font-medium">{t("invoices.colNumber")}</th>
                <th className="p-2 font-medium">{t("mandates.sequence")}</th>
                <th className="p-2 text-right font-medium">
                  {t("invoices.amount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {plan.items.map((item) => (
                <tr key={item.invoiceId} className="border-t">
                  <td className="p-2">
                    <MemberLink id={item.memberId} name={item.displayName} />
                  </td>
                  <td className="p-2 tabular-nums">{item.invoiceNumber}</td>
                  <td className="p-2">
                    <Badge variant="outline">{item.sequence}</Badge>
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatMoney(item.amountCents, plan.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {suggestion ? (
        <Alert>
          <CalendarClock />
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {t("collections.notDueHint", {
              count: dueDates.length,
              date: fmtDay(dueDates[0]),
            })}
            <Button
              size="sm"
              variant="outline"
              onClick={() => onPickDate(suggestion)}
            >
              {t("collections.useDate", { date: fmtDay(suggestion) })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {plan.skipped.length > 0 ? (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("collections.skipped", { count: plan.skipped.length })}
          </summary>
          <ul className="mt-2 max-h-48 divide-y overflow-auto text-sm">
            {plan.skipped.map((skip) => (
              <li
                key={`${skip.invoiceId}-${skip.reason}`}
                className="flex items-baseline justify-between gap-3 py-1.5"
              >
                <span>
                  <MemberLink id={skip.memberId} name={skip.displayName} />{" "}
                  <span className="text-muted-foreground tabular-nums">
                    {skip.invoiceNumber}
                  </span>
                </span>
                <span className="text-right text-muted-foreground">
                  {t(`collections.skipReasons.${skip.reason}`, {
                    defaultValue: skip.reason,
                  })}
                  {skip.reason === "not_due_yet" && skip.dueAt
                    ? ` (${fmtDay(skip.dueAt)})`
                    : null}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

/** The due date itself, or the next weekday when it is a weekend. */
function suggestCollectionDate(dueAt: string): string {
  const date = new Date(dueAt.slice(0, 10) + "T00:00:00Z")
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6)
    date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

type Pending = "submit" | "processed" | "cancel" | null

function BatchSheet({
  id,
  onClose,
}: {
  id: string | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const batch = useCollection(id)
  const action = useCollectionAction()
  const [pending, setPending] = React.useState<Pending>(null)
  const [reversing, setReversing] = React.useState<CollectionItem | null>(null)
  const data = batch.data

  const steps = [
    t("collections.steps.created"),
    t("collections.steps.submitted"),
    t("collections.steps.processed"),
  ]
  const current = data ? batchStep(data.status) : 0

  const run = (kind: "submit" | "processed" | "cancel", done: string) =>
    id &&
    action.mutate(
      { id, action: kind },
      {
        onSuccess: () => {
          toast.success(done)
          setPending(null)
        },
        onError: () => setPending(null),
      }
    )

  const itemColumns = React.useMemo<ColumnDef<CollectionItem, unknown>[]>(
    () => [
      {
        id: "member",
        header: t("invoices.member"),
        meta: { mobile: "title" },
        cell: ({ row }) =>
          row.original.member ? (
            <MemberLink
              id={row.original.member.id}
              name={row.original.member.displayName}
            />
          ) : (
            "—"
          ),
      },
      {
        id: "invoice",
        header: t("invoices.colNumber"),
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.invoiceNumber}</span>
        ),
      },
      {
        id: "seq",
        header: t("mandates.sequence"),
        cell: ({ row }) => (
          <Badge variant="outline">{row.original.sequence}</Badge>
        ),
      },
      {
        id: "amount",
        header: t("invoices.amount"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.amountCents, data?.currency ?? "EUR")}
          </span>
        ),
      },
      {
        id: "state",
        header: t("collections.status"),
        cell: ({ row }) => (
          <span className="flex flex-col">
            <Badge
              variant={
                row.original.status === "COLLECTED"
                  ? "default"
                  : row.original.status === "PENDING"
                    ? "secondary"
                    : "destructive"
              }
            >
              {t(`collections.item.${row.original.status}`)}
            </Badge>
            {row.original.returnReason ? (
              <span className="mt-0.5 text-xs text-muted-foreground">
                {row.original.returnReason}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "reverse",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        meta: { className: "text-right", mobile: "hidden" },
        cell: ({ row }) =>
          (row.original.status === "PENDING" ||
            row.original.status === "COLLECTED") &&
          (data?.status === "SUBMITTED" || data?.status === "PROCESSED") ? (
            <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setReversing(row.original)}
              >
                <Undo2 data-icon="inline-start" />
                {t("collections.reverse")}
              </Button>
            </Can>
          ) : null,
      },
    ],
    [t, data?.currency, data?.status]
  )

  return (
    <Sheet open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {batch.isError ? (
          <ErrorState
            error={batch.error}
            onRetry={() => void batch.refetch()}
          />
        ) : !data ? (
          <div className="flex flex-col gap-3 p-4" aria-busy>
            <SheetTitle className="sr-only">
              {t("collections.batch")}
            </SheetTitle>
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <>
            <SheetHeader>
              <SheetTitle className="flex flex-wrap items-center gap-2">
                {data.messageId}
                <BatchBadge status={data.status} />
              </SheetTitle>
              <SheetDescription>
                {t("collections.sheetSub", {
                  count: data.itemCount,
                  total: formatMoney(data.totalCents, data.currency),
                  date: fmtDay(data.requestedCollectionDate),
                })}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-5 px-4 pb-6">
              {data.status !== "CANCELLED" ? (
                <Steps steps={steps} current={current} />
              ) : null}

              <BatchStatusPanel
                batch={data}
                busy={action.isPending}
                onSubmit={() => setPending("submit")}
                onProcessed={() => setPending("processed")}
                onCancel={() => setPending("cancel")}
              />

              <section className="flex flex-col gap-2">
                <h3 className="font-heading text-sm font-semibold">
                  {t("collections.itemsHeading")}
                </h3>
                <ResponsiveList
                  columns={itemColumns}
                  data={data.items}
                  getRowId={(row) => row.id}
                  empty={null}
                />
                {data.status === "SUBMITTED" || data.status === "PROCESSED" ? (
                  <p className="text-xs text-muted-foreground">
                    {t("collections.reverseHint")}
                  </p>
                ) : null}
              </section>
            </div>

            <ConfirmDialog
              open={pending === "submit"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("collections.submitTitle")}
              description={t("collections.submitBody", { id: data.messageId })}
              confirmLabel={t("collections.submitConfirm")}
              destructive={false}
              pending={action.isPending}
              onConfirm={() => run("submit", t("collections.submitted"))}
            />
            <ConfirmDialog
              open={pending === "processed"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("collections.processedTitle")}
              description={t("collections.processedBody", {
                id: data.messageId,
              })}
              confirmLabel={t("collections.processedConfirm")}
              destructive={false}
              pending={action.isPending}
              onConfirm={() => run("processed", t("collections.processedDone"))}
            />
            <ConfirmDialog
              open={pending === "cancel"}
              onOpenChange={(open) => !open && setPending(null)}
              title={t("collections.cancelTitle")}
              description={
                data.status === "SUBMITTED"
                  ? t("collections.cancelBodySubmitted")
                  : t("collections.cancelBody")
              }
              confirmLabel={t("collections.cancelConfirm")}
              pending={action.isPending}
              onConfirm={() => run("cancel", t("collections.cancelled"))}
            />
            {reversing && id ? (
              <ReverseDialog
                batchId={id}
                item={reversing}
                currency={data.currency}
                onClose={() => setReversing(null)}
              />
            ) : null}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** One panel that says exactly what state the file is in and what to do next. */
function BatchStatusPanel({
  batch,
  busy,
  onSubmit,
  onProcessed,
  onCancel,
}: {
  batch: CollectionBatch
  busy: boolean
  onSubmit: () => void
  onProcessed: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const download = (
    <a
      href={`/api/finance/collections/${batch.id}/download`}
      download
      className={buttonVariants({
        variant: batch.status === "CREATED" ? "default" : "outline",
      })}
    >
      <Download data-icon="inline-start" />
      {t("collections.download")}
    </a>
  )
  return (
    <Alert variant={batch.status === "CANCELLED" ? "default" : "default"}>
      {batch.status === "PROCESSED" ? <CircleCheck /> : <Landmark />}
      <AlertTitle>{t(`collections.panel.${batch.status}.title`)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>
          {t(`collections.panel.${batch.status}.body`, {
            submitted: fmtDateTime(batch.submittedAt),
            processed: fmtDateTime(batch.processedAt),
            date: fmtDay(batch.requestedCollectionDate),
          })}
        </span>
        <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
          <span className="flex flex-wrap gap-2">
            {batch.status === "CREATED" ? (
              <>
                {download}
                <Button variant="outline" disabled={busy} onClick={onSubmit}>
                  <Send data-icon="inline-start" />
                  {t("collections.markSubmitted")}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={onCancel}>
                  <Ban data-icon="inline-start" />
                  {t("collections.cancelBatch")}
                </Button>
              </>
            ) : null}
            {batch.status === "SUBMITTED" ? (
              <>
                <Button disabled={busy} onClick={onProcessed}>
                  {busy ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <CircleCheck data-icon="inline-start" />
                  )}
                  {t("collections.markProcessed")}
                </Button>
                {download}
                <Button variant="ghost" disabled={busy} onClick={onCancel}>
                  <Ban data-icon="inline-start" />
                  {t("collections.cancelBatch")}
                </Button>
              </>
            ) : null}
            {batch.status === "PROCESSED" ? download : null}
          </span>
        </Can>
      </AlertDescription>
    </Alert>
  )
}

const REASON_CODES = [
  "AC04",
  "AM04",
  "MD01",
  "MD06",
  "MS02",
  "MS03",
  "SL01",
  "OTHER",
]

function ReverseDialog({
  batchId,
  item,
  currency,
  onClose,
}: {
  batchId: string
  item: CollectionItem
  currency: string
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const reverse = useReverseItem()
  const [code, setCode] = React.useState("MD06")
  const [reason, setReason] = React.useState("")
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("collections.reverseTitle")}</DialogTitle>
          <DialogDescription>
            {t("collections.reverseBody", {
              invoice: item.invoiceNumber,
              amount: formatMoney(item.amountCents, currency),
            })}
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="rv-code">
            {t("collections.reasonCode")}
          </FieldLabel>
          <NativeSelect
            id="rv-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          >
            {REASON_CODES.map((value) => (
              <option key={value} value={value}>
                {value === "OTHER"
                  ? t("collections.reasonOther")
                  : `${value} · ${t(`collections.reasonCodes.${value}`)}`}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="rv-reason">
            {t("invoices.reasonLabel")}
          </FieldLabel>
          <Input
            id="rv-reason"
            value={reason}
            maxLength={300}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={reverse.isPending}
            onClick={() =>
              reverse.mutate(
                {
                  batchId,
                  itemId: item.id,
                  ...(code !== "OTHER" ? { reasonCode: code } : {}),
                  ...(reason.trim() ? { reason: reason.trim() } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(t("collections.reversed"))
                    onClose()
                  },
                }
              )
            }
          >
            {reverse.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("collections.reverse")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
