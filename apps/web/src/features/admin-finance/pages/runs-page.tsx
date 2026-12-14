import * as React from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { CalendarClock, CircleCheck, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonLink } from "@/components/button-link"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  useCreateRun,
  useDuesRules,
  useRun,
  useRunPreview,
  useRuns,
  type BillingRun,
  type Plan,
} from "../api"
import { MemberLink, Stat } from "../components/bits"
import { currentPeriod, fmtDateTime, periodOptions } from "../lib"

export function RunsPage() {
  const { t } = useTranslation("admin-finance")
  const rules = useDuesRules()
  const runs = useRuns()
  const [watching, setWatching] = React.useState<string | null>(null)

  const columns = React.useMemo<ColumnDef<BillingRun, unknown>[]>(
    () => [
      {
        id: "period",
        header: t("runs.period"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-medium">{row.original.periodKey}</span>
            {row.original.kind === "TAB" ? (
              <Badge variant="outline">{t("chargeSource.TAB")}</Badge>
            ) : null}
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
        id: "when",
        header: t("runs.when"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {fmtDateTime(row.original.createdAt)}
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
        id: "skipped",
        header: t("runs.skipped"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.skippedCount,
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
  const navigate = useNavigate()

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("runs.title")} description={t("runs.description")} />

      {rules.isError ? (
        <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />
      ) : !rules.data ? (
        <Skeleton className="h-56 w-full rounded-xl" aria-busy />
      ) : rules.data.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={t("runs.noRules")}
          description={t("runs.noRulesBody")}
          action={
            <ButtonLink to="/admin/finance/dues">{t("runs.toDues")}</ButtonLink>
          }
        />
      ) : (
        <Can permission={PERMISSIONS.PAYMENTS_MANAGE} fallback={null}>
          <Wizard
            kinds={[...new Set(rules.data.map((rule) => rule.period))]}
            rules={rules.data.map((rule) => ({
              tierId: rule.tierId,
              tierName: rule.tierName,
              period: rule.period,
            }))}
            onStarted={setWatching}
          />
        </Can>
      )}

      {watching ? (
        <RunProgress id={watching} onDismiss={() => setWatching(null)} />
      ) : null}

      <section className="flex flex-col gap-2" aria-labelledby="runs-history">
        <h2 id="runs-history" className="font-heading text-lg font-semibold">
          {t("runs.history")}
        </h2>
        <ResponsiveList
          columns={columns}
          data={runs.data ?? []}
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
              title={t("runs.noRuns")}
              description={t("runs.noRunsBody")}
            />
          }
        />
      </section>
    </div>
  )
}

function Wizard({
  kinds,
  rules,
  onStarted,
}: {
  kinds: string[]
  rules: { tierId: string; tierName: string; period: string }[]
  onStarted: (id: string) => void
}) {
  const { t } = useTranslation("admin-finance")
  const preview = useRunPreview()
  const create = useCreateRun()
  const [periodKey, setPeriodKey] = React.useState(() =>
    currentPeriod(kinds[0] ?? "YEARLY")
  )
  const [tierIds, setTierIds] = React.useState<string[]>([])
  const [issueDate, setIssueDate] = React.useState("")
  const [dueAt, setDueAt] = React.useState("")
  const [sendEmails, setSendEmails] = React.useState(true)
  const [confirming, setConfirming] = React.useState(false)
  const [previewed, setPreviewed] = React.useState<string | null>(null)

  const params = {
    periodKey,
    ...(tierIds.length > 0 ? { tierIds } : {}),
    ...(issueDate ? { issueDate } : {}),
    ...(dueAt ? { dueAt } : {}),
    sendEmails,
  }
  const paramsKey = JSON.stringify(params)
  const stale = previewed !== null && previewed !== paramsKey
  const plan = preview.data && !stale ? preview.data : null

  const runPreview = () =>
    preview.mutate(params, { onSuccess: () => setPreviewed(paramsKey) })

  const kindOf = (key: string) =>
    key === "once"
      ? "ONE_TIME"
      : /^\d{4}$/.test(key)
        ? "YEARLY"
        : /-S[12]$/.test(key)
          ? "SEMESTER"
          : /-Q[1-4]$/.test(key)
            ? "QUARTERLY"
            : "MONTHLY"
  const eligibleTiers = rules.filter(
    (rule) => rule.period === kindOf(periodKey)
  )

  const toggleTier = (id: string, on: boolean) =>
    setTierIds(
      on ? [...tierIds, id] : tierIds.filter((existing) => existing !== id)
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("runs.newRun")}</CardTitle>
        <CardDescription>{t("runs.newRunBody")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field>
            <FieldLabel htmlFor="run-period">{t("runs.period")}</FieldLabel>
            <NativeSelect
              id="run-period"
              value={periodKey}
              onChange={(event) => {
                setPeriodKey(event.target.value)
                setTierIds([])
              }}
            >
              {kinds.map((kind) => (
                <optgroup key={kind} label={t(`dues.period.${kind}`)}>
                  {periodOptions(kind).map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="run-issue">{t("runs.issueDate")}</FieldLabel>
            <Input
              id="run-issue"
              type="date"
              value={issueDate}
              onChange={(event) => setIssueDate(event.target.value)}
            />
            <FieldDescription>{t("runs.issueHint")}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="run-due">{t("runs.dueDate")}</FieldLabel>
            <Input
              id="run-due"
              type="date"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
            />
            <FieldDescription>{t("runs.dueHint")}</FieldDescription>
          </Field>
          <Field orientation="horizontal" className="self-start sm:pt-6">
            <Switch
              id="run-email"
              checked={sendEmails}
              onCheckedChange={setSendEmails}
            />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="run-email">
                {t("runs.sendEmails")}
              </FieldLabel>
              <FieldDescription>{t("runs.sendEmailsHint")}</FieldDescription>
            </div>
          </Field>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t("runs.tiers")}</legend>
          <p className="text-sm text-muted-foreground">{t("runs.tiersHint")}</p>
          {eligibleTiers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("runs.noTiersForPeriod")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {eligibleTiers.map((tier) => (
                <div key={tier.tierId} className="flex items-center gap-2">
                  <Checkbox
                    id={`run-tier-${tier.tierId}`}
                    checked={tierIds.includes(tier.tierId)}
                    onCheckedChange={(checked) =>
                      toggleTier(tier.tierId, !!checked)
                    }
                  />
                  <Label htmlFor={`run-tier-${tier.tierId}`}>
                    {tier.tierName}
                  </Label>
                </div>
              ))}
            </div>
          )}
        </fieldset>

        <div>
          <Button onClick={runPreview} disabled={preview.isPending}>
            {preview.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("runs.preview")}
          </Button>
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
          <PlanView
            plan={plan}
            pending={create.isPending}
            onExecute={() => setConfirming(true)}
          />
        ) : null}
      </CardContent>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("runs.confirmTitle")}
        description={t("runs.confirmBody", {
          count: plan?.invoiceCount ?? 0,
          total: formatMoney(plan?.totalCents ?? 0, plan?.currency ?? "EUR"),
          period: periodKey,
          emails: sendEmails
            ? t("runs.confirmEmails")
            : t("runs.confirmNoEmails"),
        })}
        confirmLabel={t("runs.execute", { count: plan?.invoiceCount ?? 0 })}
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

function PlanView({
  plan,
  pending,
  onExecute,
}: {
  plan: Plan
  pending: boolean
  onExecute: () => void
}) {
  const { t } = useTranslation("admin-finance")
  return (
    <section
      aria-label={t("runs.previewResult")}
      className="flex flex-col gap-4 rounded-xl border bg-muted/20 p-4"
    >
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t("runs.willInvoice")} value={plan.invoiceCount} />
        <Stat
          label={t("runs.totalAmount")}
          value={formatMoney(plan.totalCents, plan.currency)}
        />
        <Stat label={t("runs.skipped")} value={plan.skippedCount} />
        <Stat
          label={t("runs.periodRange")}
          value={
            <span className="text-base">
              {plan.periodStart} → {plan.periodEnd}
            </span>
          }
        />
      </div>

      {plan.rulesIgnored > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("runs.rulesIgnored", { count: plan.rulesIgnored })}
        </p>
      ) : null}

      {plan.invoiceCount === 0 ? (
        <Alert>
          <CircleCheck />
          <AlertTitle>{t("runs.nothingToBill")}</AlertTitle>
          <AlertDescription>{t("runs.nothingToBillBody")}</AlertDescription>
        </Alert>
      ) : (
        <>
          <h3 className="font-heading text-sm font-semibold">
            {t("runs.billed", { count: plan.invoiceCount })}
          </h3>
          <div className="max-h-80 overflow-auto rounded-lg border bg-background">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left">
                <tr>
                  <th className="p-2 font-medium">{t("runs.member")}</th>
                  <th className="p-2 font-medium">{t("runs.tier")}</th>
                  <th className="p-2 text-right font-medium">
                    {t("runs.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {plan.items.map((item) => (
                  <tr
                    key={`${item.memberId}-${item.tierId}`}
                    className="border-t"
                  >
                    <td className="p-2">
                      <MemberLink id={item.memberId} name={item.displayName} />
                    </td>
                    <td className="p-2">{item.tierName}</td>
                    <td className="p-2 text-right tabular-nums">
                      {formatMoney(item.amountCents, plan.currency)}
                      {item.discount ? (
                        <Badge variant="outline" className="ml-2">
                          {t(`dues.discount.${item.discount}`)}
                        </Badge>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.items.length < plan.invoiceCount ? (
            <p className="text-xs text-muted-foreground">
              {t("runs.truncated", {
                shown: plan.items.length,
                count: plan.invoiceCount,
              })}
            </p>
          ) : null}
        </>
      )}

      {plan.skippedCount > 0 ? (
        <details className="rounded-lg border bg-background p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t("runs.skippedSummary", { count: plan.skippedCount })}
            <span className="ml-2 font-normal text-muted-foreground">
              {Object.entries(plan.skippedByReason)
                .map(
                  ([reason, count]) =>
                    `${t(`runs.reasons.${reason}`, { defaultValue: reason })}: ${count}`
                )
                .join(" · ")}
            </span>
          </summary>
          <ul className="mt-2 max-h-64 divide-y overflow-auto text-sm">
            {plan.skipped.map((skip) => (
              <li
                key={`${skip.memberId}-${skip.reason}-${skip.tierId ?? ""}`}
                className="flex items-baseline justify-between gap-3 py-1.5"
              >
                <MemberLink id={skip.memberId} name={skip.displayName} />
                <span className="text-muted-foreground">
                  {t(`runs.reasons.${skip.reason}`, {
                    defaultValue: skip.reason,
                  })}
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
          {t("runs.execute", { count: plan.invoiceCount })}
        </Button>
      </div>
    </section>
  )
}

function RunProgress({ id, onDismiss }: { id: string; onDismiss: () => void }) {
  const { t } = useTranslation("admin-finance")
  const run = useRun(id)
  const data = run.data
  if (run.isError)
    return <ErrorState error={run.error} onRetry={() => void run.refetch()} />
  if (!data) return <Skeleton className="h-28 w-full rounded-xl" aria-busy />
  const working = data.status === "PENDING" || data.status === "RUNNING"
  const done = data.invoicedCount + data.skippedCount
  const percent =
    data.candidates > 0
      ? Math.min(100, Math.round((done / data.candidates) * 100))
      : 0

  return (
    <Card aria-live="polite">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {working ? (
            <Spinner />
          ) : data.status === "COMPLETED" ? (
            <CircleCheck className="size-5" />
          ) : (
            <TriangleAlert className="size-5 text-destructive" />
          )}
          {t(`runs.progress.${data.status}`, { period: data.periodKey })}
        </CardTitle>
        <CardDescription>
          {data.status === "PENDING"
            ? t("runs.progress.waiting")
            : t("runs.progress.counts", {
                invoiced: data.invoicedCount,
                skipped: data.skippedCount,
                candidates: data.candidates,
              })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {working ? (
          <Progress value={percent} aria-label={t("runs.progress.label")} />
        ) : null}
        {data.status === "FAILED" ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>
              {data.error ?? t("runs.progress.failedBody")}
            </AlertDescription>
          </Alert>
        ) : null}
        {data.status === "COMPLETED" ? (
          <p className="text-sm">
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
          </p>
        ) : null}
        {!working ? (
          <div>
            <Button variant="outline" size="sm" onClick={onDismiss}>
              {t("common.close")}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
