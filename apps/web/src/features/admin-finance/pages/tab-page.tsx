import * as React from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { CircleCheck, ReceiptText, Settings, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  type TabActivityRow,
  type TabMemberRow,
} from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { intlLocale } from "@/lib/i18n"
import {
  useActivityTab,
  useCreateTabRun,
  useMemberTab,
  useRun,
  useRuns,
  useTabOverview,
  useTabPreview,
  useWriteOffTab,
  type BillingRun,
  type TabPlanData,
} from "../api"
import { MemberLink, Stat } from "../components/bits"
import { fmtDateTime } from "../lib"

/** `YYYY-MM-DD` → "Mon 1 Dec 2026". */
function billingDay(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`))
}

function useActivityDay() {
  const { timezone } = useTenant()
  return (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(), {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: timezone,
    }).format(new Date(iso))
}

/**
 * The treasurer's view of the activity tab: who owes what (per member and per
 * activity), a dry run, "bill now" with a confirmation, write-offs and the
 * history of tab runs. Reading needs `payments:read`; anything that writes
 * needs `payments:manage` and is hidden otherwise.
 */
export function TabPage() {
  const { t } = useTranslation("admin-finance")
  const overview = useTabOverview()
  const [view, setView] = React.useState<"members" | "activities">("members")
  const [memberId, setMemberId] = React.useState<string | null>(null)
  const [activityId, setActivityId] = React.useState<string | null>(null)
  const [watching, setWatching] = React.useState<string | null>(null)
  const data = overview.data

  return (
    <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("tab.title")}
        description={t("tab.description")}
        actions={
          <Can permission={PERMISSIONS.SETTINGS_MANAGE}>
            <Link
              to={"/admin/settings/billing" as never}
              className={buttonVariants({ variant: "outline" })}
            >
              <Settings data-icon="inline-start" />
              {t("tab.settings")}
            </Link>
          </Can>
        }
      />

      {overview.isError ? (
        <ErrorState
          error={overview.error}
          onRetry={() => void overview.refetch()}
        />
      ) : !data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          {data.mode === "OFF" ? (
            <Alert>
              <ReceiptText />
              <AlertTitle>{t("tab.off")}</AlertTitle>
              <AlertDescription>{t("tab.offBody")}</AlertDescription>
            </Alert>
          ) : null}

          <Card>
            <CardContent className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat
                label={t("tab.onTab")}
                value={formatMoney(data.totalCents, data.currency)}
                hint={t("tab.memberCount", { count: data.memberCount })}
              />
              <Stat
                label={t("tab.billable")}
                value={formatMoney(data.billableCents, data.currency)}
                hint={t("tab.billableHint")}
              />
              <Stat
                label={t("tab.mode")}
                value={
                  <span className="text-lg">
                    {t(`settings.tab.modes.${data.mode}`)}
                  </span>
                }
              />
              <Stat
                label={t("tab.nextRun")}
                value={
                  <span className="text-lg">
                    {data.nextBillingDate
                      ? billingDay(data.nextBillingDate)
                      : data.mode === "MANUAL"
                        ? t("tab.nextManual")
                        : "—"}
                  </span>
                }
              />
            </CardContent>
          </Card>

          <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
            <BillNow
              hasBillable={
                data.billableCents > 0 ||
                data.members.some((m) => m.billableCents !== 0)
              }
              onStarted={setWatching}
            />
          </Can>

          {watching ? (
            <TabRunProgress id={watching} onDismiss={() => setWatching(null)} />
          ) : null}

          <section
            className="flex min-w-0 flex-col gap-3"
            aria-labelledby="tab-who"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="tab-who" className="font-heading text-lg font-semibold">
                {t("tab.whoOwes")}
              </h2>
              <Tabs
                value={view}
                onValueChange={(value) =>
                  setView(value as "members" | "activities")
                }
              >
                <TabsList>
                  <TabsTrigger value="members">
                    {t("tab.perMember")}
                  </TabsTrigger>
                  <TabsTrigger value="activities">
                    {t("tab.perActivity")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            {view === "members" ? (
              <MemberList
                rows={data.members}
                currency={data.currency}
                onOpen={setMemberId}
              />
            ) : (
              <ActivityList
                rows={data.activities}
                currency={data.currency}
                onOpen={setActivityId}
              />
            )}
          </section>
        </>
      )}

      <RunHistory />

      <MemberTabSheet
        memberId={memberId}
        name={
          data?.members.find((m) => m.memberId === memberId)?.displayName ?? ""
        }
        onClose={() => setMemberId(null)}
      />
      <ActivityTabSheet
        activityId={activityId}
        onClose={() => setActivityId(null)}
      />
    </div>
  )
}

function MethodBadge({ method }: { method: "DIRECT_DEBIT" | "PAYMENT_LINK" }) {
  const { t } = useTranslation("admin-finance")
  return (
    <Badge variant={method === "DIRECT_DEBIT" ? "secondary" : "outline"}>
      {t(`tab.method.${method}`)}
    </Badge>
  )
}

function MemberList({
  rows,
  currency,
  onOpen,
}: {
  rows: TabMemberRow[]
  currency: string
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const columns = React.useMemo<ColumnDef<TabMemberRow, unknown>[]>(
    () => [
      {
        id: "member",
        header: t("tab.member"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-medium">{row.original.displayName}</span>
            {row.original.final ? (
              <Badge variant="outline" title={t("tab.finalHint")}>
                {t("tab.final")}
              </Badge>
            ) : null}
          </span>
        ),
      },
      {
        id: "items",
        header: t("tab.items"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.itemCount,
      },
      {
        id: "total",
        header: t("tab.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, currency)}
          </span>
        ),
      },
      {
        id: "billable",
        header: t("tab.billableShort"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.billableCents, currency)}
          </span>
        ),
      },
      {
        id: "method",
        header: t("tab.collection"),
        cell: ({ row }) => (
          <MethodBadge method={row.original.collectionMethod} />
        ),
      },
    ],
    [t, currency]
  )
  return (
    <ResponsiveList
      columns={columns}
      data={rows}
      getRowId={(row) => row.memberId}
      onRowClick={(row) => onOpen(row.memberId)}
      empty={
        <EmptyState
          icon={CircleCheck}
          title={t("tab.empty")}
          description={t("tab.emptyBody")}
        />
      }
    />
  )
}

function ActivityList({
  rows,
  currency,
  onOpen,
}: {
  rows: TabActivityRow[]
  currency: string
  onOpen: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const day = useActivityDay()
  const columns = React.useMemo<ColumnDef<TabActivityRow, unknown>[]>(
    () => [
      {
        id: "activity",
        header: t("tab.activity"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="font-medium">{row.original.title}</span>
        ),
      },
      {
        id: "date",
        header: t("tab.date"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {day(row.original.startsAt)}
          </span>
        ),
      },
      {
        id: "items",
        header: t("tab.signups"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.itemCount,
      },
      {
        id: "total",
        header: t("tab.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, currency)}
          </span>
        ),
      },
    ],
    [t, currency, day]
  )
  return (
    <ResponsiveList
      columns={columns}
      data={rows}
      getRowId={(row) => row.activityId}
      onRowClick={(row) => onOpen(row.activityId)}
      empty={
        <EmptyState
          icon={CircleCheck}
          title={t("tab.empty")}
          description={t("tab.emptyBody")}
        />
      }
    />
  )
}

function BillNow({
  hasBillable,
  onStarted,
}: {
  hasBillable: boolean
  onStarted: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const preview = useTabPreview()
  const create = useCreateTabRun()
  const [includeBelowMinimum, setIncludeBelowMinimum] = React.useState(false)
  const [sendEmails, setSendEmails] = React.useState(true)
  const [confirming, setConfirming] = React.useState(false)
  const [previewed, setPreviewed] = React.useState<string | null>(null)

  const params = { includeBelowMinimum, sendEmails }
  const paramsKey = JSON.stringify(params)
  const stale = previewed !== null && previewed !== paramsKey
  const plan = preview.data && !stale ? preview.data : null

  return (
    <Card data-testid="tab-bill-now">
      <CardHeader>
        <CardTitle>{t("tab.billNow")}</CardTitle>
        <CardDescription>{t("tab.billNowBody")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field orientation="horizontal">
            <Switch
              id="tab-below-min"
              checked={includeBelowMinimum}
              onCheckedChange={setIncludeBelowMinimum}
            />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="tab-below-min">
                {t("tab.includeBelowMinimum")}
              </FieldLabel>
              <FieldDescription>
                {t("tab.includeBelowMinimumHint")}
              </FieldDescription>
            </div>
          </Field>
          <Field orientation="horizontal">
            <Switch
              id="tab-email"
              checked={sendEmails}
              onCheckedChange={setSendEmails}
            />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="tab-email">
                {t("runs.sendEmails")}
              </FieldLabel>
              <FieldDescription>{t("tab.sendEmailsHint")}</FieldDescription>
            </div>
          </Field>
        </div>

        <div>
          <Button
            variant={plan ? "outline" : "default"}
            disabled={preview.isPending}
            onClick={() =>
              preview.mutate(params, {
                onSuccess: () => setPreviewed(paramsKey),
              })
            }
          >
            {preview.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("tab.preview")}
          </Button>
          {!hasBillable && !plan ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("tab.nothingYet")}
            </p>
          ) : null}
        </div>

        {preview.isError ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>{errorMessage(preview.error)}</AlertDescription>
          </Alert>
        ) : null}
        {stale ? (
          <p className="text-sm text-muted-foreground">{t("runs.stale")}</p>
        ) : null}

        {plan ? (
          <TabPlanView
            plan={plan}
            pending={create.isPending}
            onExecute={() => setConfirming(true)}
          />
        ) : null}
      </CardContent>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("tab.confirmTitle")}
        description={t("tab.confirmBody", {
          count: plan?.invoiceCount ?? 0,
          total: formatMoney(plan?.totalCents ?? 0, plan?.currency ?? "EUR"),
          emails: sendEmails
            ? t("runs.confirmEmails")
            : t("runs.confirmNoEmails"),
        })}
        confirmLabel={t("tab.execute", { count: plan?.invoiceCount ?? 0 })}
        destructive={false}
        pending={create.isPending}
        onConfirm={() =>
          create.mutate(params, {
            onSuccess: (run) => {
              setConfirming(false)
              setPreviewed(null)
              preview.reset()
              toast.success(t("runs.started"))
              onStarted(run.id)
            },
            onError: (error) => {
              setConfirming(false)
              toast.error(errorMessage(error))
            },
          })
        }
      />
    </Card>
  )
}

function TabPlanView({
  plan,
  pending,
  onExecute,
}: {
  plan: TabPlanData
  pending: boolean
  onExecute: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const byReason = plan.skipped.reduce<Record<string, number>>((acc, skip) => {
    acc[skip.reason] = (acc[skip.reason] ?? 0) + 1
    return acc
  }, {})
  return (
    <section
      aria-label={t("runs.previewResult")}
      data-testid="tab-plan"
      className="flex min-w-0 flex-col gap-4 rounded-xl border bg-muted/20 p-4"
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Stat label={t("runs.willInvoice")} value={plan.invoiceCount} />
        <Stat
          label={t("runs.totalAmount")}
          value={formatMoney(plan.totalCents, plan.currency)}
        />
        <Stat label={t("runs.skipped")} value={plan.skipped.length} />
      </div>

      {plan.invoiceCount === 0 ? (
        <Alert>
          <CircleCheck />
          <AlertTitle>{t("runs.nothingToBill")}</AlertTitle>
          <AlertDescription>{t("tab.nothingToBillBody")}</AlertDescription>
        </Alert>
      ) : (
        <ul className="flex max-h-80 flex-col divide-y overflow-auto rounded-lg border bg-background text-sm">
          {plan.items.map((item) => (
            <li
              key={item.memberId}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-2.5"
            >
              <span className="flex min-w-0 flex-col">
                <MemberLink id={item.memberId} name={item.displayName} />
                <span className="text-xs text-muted-foreground">
                  {t("tab.lines", { count: item.lineCount })}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <MethodBadge method={item.collectionMethod} />
                <span className="tabular-nums">
                  {formatMoney(item.totalCents, plan.currency)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {plan.skipped.length > 0 ? (
        <details className="rounded-lg border bg-background p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("runs.skippedSummary", { count: plan.skipped.length })}
            <span className="ml-2 font-normal text-muted-foreground">
              {Object.entries(byReason)
                .map(
                  ([reason, count]) =>
                    `${t(`tab.reasons.${reason}`, { defaultValue: reason })}: ${count}`
                )
                .join(" · ")}
            </span>
          </summary>
          <ul className="mt-2 max-h-64 divide-y overflow-auto text-sm">
            {plan.skipped.map((skip) => (
              <li
                key={`${skip.memberId}-${skip.reason}`}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-1.5"
              >
                <MemberLink id={skip.memberId} name={skip.displayName} />
                <span className="text-muted-foreground">
                  {t(`tab.reasons.${skip.reason}`, {
                    defaultValue: skip.reason,
                  })}{" "}
                  ·{" "}
                  <span className="tabular-nums">
                    {formatMoney(skip.totalCents, plan.currency)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div>
        <Button
          disabled={plan.invoiceCount === 0 || pending}
          onClick={onExecute}
        >
          {t("tab.execute", { count: plan.invoiceCount })}
        </Button>
      </div>
    </section>
  )
}

function TabRunProgress({
  id,
  onDismiss,
}: {
  id: string
  onDismiss: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const run = useRun(id)
  const data = run.data
  if (run.isError)
    return <ErrorState error={run.error} onRetry={() => void run.refetch()} />
  if (!data) return <Skeleton className="h-24 w-full rounded-xl" aria-busy />
  const working = data.status === "PENDING" || data.status === "RUNNING"
  return (
    <Alert
      aria-live="polite"
      variant={data.status === "FAILED" ? "destructive" : "default"}
      data-testid="tab-run-progress"
    >
      {working ? (
        <Spinner />
      ) : data.status === "COMPLETED" ? (
        <CircleCheck />
      ) : (
        <TriangleAlert />
      )}
      <AlertTitle>{t(`tab.progress.${data.status}`)}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        {data.status === "COMPLETED" ? (
          <span>
            {t("runs.progress.done", {
              count: data.invoicedCount,
              total: formatMoney(data.totalCents, data.currency),
            })}{" "}
            <Link
              to="/admin/finance/invoices"
              search={{ runId: data.id } as never}
              className="underline"
            >
              {t("runs.progress.viewInvoices")}
            </Link>
          </span>
        ) : data.status === "FAILED" ? (
          <span>{data.error ?? t("runs.progress.failedBody")}</span>
        ) : (
          <span>{t("runs.progress.waiting")}</span>
        )}
        {!working ? (
          <span>
            <Button variant="outline" size="sm" onClick={onDismiss}>
              {t("common.close")}
            </Button>
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

function RunHistory() {
  const { t } = useTranslation("admin-finance")
  const runs = useRuns()
  const navigate = useNavigate()
  const tabRuns = React.useMemo(
    () => (runs.data ?? []).filter((run) => run.kind === "TAB"),
    [runs.data]
  )
  const columns = React.useMemo<ColumnDef<BillingRun, unknown>[]>(
    () => [
      {
        id: "when",
        header: t("runs.when"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="font-medium whitespace-nowrap">
            {fmtDateTime(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("runs.status"),
        cell: ({ row }) => (
          <Badge
            variant={
              row.original.status === "FAILED"
                ? "destructive"
                : row.original.status === "COMPLETED"
                  ? "default"
                  : "secondary"
            }
          >
            {t(`runs.statuses.${row.original.status}`)}
          </Badge>
        ),
      },
      {
        id: "period",
        header: t("tab.runKey"),
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.periodKey}
          </span>
        ),
      },
      {
        id: "invoiced",
        header: t("runs.invoiced"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.invoicedCount,
      },
      {
        id: "total",
        header: t("runs.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "open",
        header: t("runs.stillOpen"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.openCents !== undefined
              ? formatMoney(row.original.openCents, row.original.currency)
              : "—"}
          </span>
        ),
      },
    ],
    [t]
  )
  return (
    <section
      className="flex min-w-0 flex-col gap-2"
      aria-labelledby="tab-history"
    >
      <h2 id="tab-history" className="font-heading text-lg font-semibold">
        {t("tab.history")}
      </h2>
      <ResponsiveList
        columns={columns}
        data={tabRuns}
        getRowId={(row) => row.id}
        isLoading={runs.isPending}
        error={runs.error}
        onRetry={() => void runs.refetch()}
        onRowClick={(row) =>
          void navigate({
            to: "/admin/finance/invoices",
            search: { runId: row.id } as never,
          })
        }
        empty={
          <EmptyState
            title={t("tab.noRuns")}
            description={t("tab.noRunsBody")}
          />
        }
      />
    </section>
  )
}

function MemberTabSheet({
  memberId,
  name,
  onClose,
}: {
  memberId: string | null
  name: string
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const tab = useMemberTab(memberId)
  const writeOff = useWriteOffTab()
  const day = useActivityDay()
  const [confirming, setConfirming] = React.useState(false)
  const [reason, setReason] = React.useState("")
  const data = tab.data

  return (
    <Sheet open={memberId !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{name || t("tab.memberTab")}</SheetTitle>
          <SheetDescription>{t("tab.memberTabBody")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-6">
          {tab.isError ? (
            <ErrorState error={tab.error} onRetry={() => void tab.refetch()} />
          ) : !data ? (
            <Skeleton className="h-40 w-full" aria-busy />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4">
                <Stat
                  label={t("tab.total")}
                  value={formatMoney(data.totalCents, data.currency)}
                />
                <Stat
                  label={t("tab.billableShort")}
                  value={formatMoney(data.billableCents, data.currency)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <MethodBadge method={data.collectionMethod} />
                {data.belowMinimum ? (
                  <Badge variant="outline">
                    {t("tab.reasons.below_minimum")}
                  </Badge>
                ) : null}
                {memberId ? (
                  <MemberLink
                    id={memberId}
                    name={t("tab.openMember")}
                    className="ml-auto text-sm underline"
                  />
                ) : null}
              </div>
              {data.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("tab.memberEmpty")}
                </p>
              ) : (
                <ul className="flex flex-col divide-y rounded-lg border text-sm">
                  {data.items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-3 p-2.5"
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="font-medium">
                          {item.activityTitle ?? item.description}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          {item.startsAt ? day(item.startsAt) : null}
                          {item.guestCount > 0 ? (
                            <span>
                              {t("tab.guests", { count: item.guestCount })}
                            </span>
                          ) : null}
                          {item.kind === "CREDIT" ? (
                            <Badge variant="outline">{t("tab.credit")}</Badge>
                          ) : !item.billable ? (
                            <Badge variant="secondary">
                              {t("tab.notStarted")}
                            </Badge>
                          ) : null}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatMoney(item.amountCents, data.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
                {data.items.length > 0 ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
                    <span className="text-sm font-medium">
                      {t("tab.writeOff")}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t("tab.writeOffHint")}
                    </span>
                    <div>
                      <Button
                        variant="outline"
                        onClick={() => setConfirming(true)}
                      >
                        {t("tab.writeOffAction")}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Can>
            </>
          )}
        </div>
        <ConfirmDialog
          open={confirming}
          onOpenChange={(open) => {
            setConfirming(open)
            if (!open) setReason("")
          }}
          title={t("tab.writeOffTitle", { name })}
          description={
            <span className="flex flex-col gap-3">
              <span>
                {t("tab.writeOffBody", {
                  count: data?.items.length ?? 0,
                  total: formatMoney(
                    data?.totalCents ?? 0,
                    data?.currency ?? "EUR"
                  ),
                })}
              </span>
              <Textarea
                aria-label={t("tab.writeOffReason")}
                placeholder={t("tab.writeOffReason")}
                maxLength={300}
                rows={2}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </span>
          }
          confirmLabel={t("tab.writeOffAction")}
          pending={writeOff.isPending}
          onConfirm={() =>
            memberId &&
            writeOff.mutate(
              { memberId, reason: reason.trim() || undefined },
              {
                onSuccess: (result) => {
                  setConfirming(false)
                  setReason("")
                  toast.success(
                    t("tab.writtenOff", { count: result.writtenOff })
                  )
                  onClose()
                },
                onError: (error) => {
                  setConfirming(false)
                  toast.error(errorMessage(error))
                },
              }
            )
          }
        />
      </SheetContent>
    </Sheet>
  )
}

function ActivityTabSheet({
  activityId,
  onClose,
}: {
  activityId: string | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const detail = useActivityTab(activityId)
  const day = useActivityDay()
  const { currency } = useTenant()
  const data = detail.data
  return (
    <Sheet
      open={activityId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{data?.title ?? t("tab.activity")}</SheetTitle>
          <SheetDescription>
            {data
              ? `${day(data.startsAt)} · ${t("tab.activityBody")}`
              : t("tab.activityBody")}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-6">
          {detail.isError ? (
            <ErrorState
              error={detail.error}
              onRetry={() => void detail.refetch()}
            />
          ) : !data ? (
            <Skeleton className="h-40 w-full" aria-busy />
          ) : data.debtors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("tab.noDebtors")}
            </p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border text-sm">
              {data.debtors.map((debtor) => (
                <li
                  key={`${debtor.memberId}-${debtor.invoiceId ?? "tab"}`}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-2.5"
                >
                  <span className="flex min-w-0 flex-col">
                    <MemberLink
                      id={debtor.memberId}
                      name={debtor.displayName}
                    />
                    <span className="text-xs text-muted-foreground">
                      {debtor.guestCount > 0
                        ? t("tab.guests", { count: debtor.guestCount })
                        : null}
                      {debtor.invoiceNumber
                        ? ` ${t("tab.invoiceNo", { number: debtor.invoiceNumber })}`
                        : null}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge
                      variant={
                        debtor.state === "PAID"
                          ? "default"
                          : debtor.state === "OPEN"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      {t(`chargeStatus.${debtor.state}`)}
                    </Badge>
                    <span className="tabular-nums">
                      {formatMoney(debtor.amountCents, currency)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
