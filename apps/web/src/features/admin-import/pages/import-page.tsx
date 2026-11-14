import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import {
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  TriangleAlert,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  IMPORT_TARGETS,
  PERMISSIONS,
  type ImportJobView,
  type ImportMapping,
  type ImportOptions,
  type ImportPreset,
  type ImportRowIssue,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { useFieldPolicy } from "@/lib/field-policy"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useGroupOptions, useTierOptions } from "@/features/admin-members/api"
import { fmtDateTime, MEMBER_STATUSES } from "@/features/admin-members/lib"
import { errorMessage } from "@/lib/errors"
import {
  useImportCatalog,
  useImportJob,
  useImportList,
  useImportMutations,
} from "../api"
import { issueMessage } from "../issue-message"
import type { ImportSearch } from "../search"

type Step = "upload" | "map" | "review" | "run" | "done"

function Stepper({ step }: { step: Step }) {
  const { t } = useTranslation("admin-import")
  const steps: Step[] = ["upload", "map", "review", "done"]
  const index = steps.indexOf(step === "run" ? "done" : step)
  return (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label={t("steps.label")}>
      {steps.map((name, i) => (
        <li
          key={name}
          aria-current={i === index ? "step" : undefined}
          className={
            i === index
              ? "rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground"
              : i < index
                ? "rounded-full bg-muted px-3 py-1"
                : "rounded-full px-3 py-1 text-muted-foreground"
          }
        >
          {i + 1}. {t(`steps.${name}`)}
        </li>
      ))}
    </ol>
  )
}

// --- 1. Upload ------------------------------------------------------------------

function UploadStep({
  onUploaded,
}: {
  onUploaded: (job: ImportJobView) => void
}) {
  const { t } = useTranslation("admin-import")
  const catalog = useImportCatalog()
  const { upload } = useImportMutations()
  const [preset, setPreset] = React.useState<ImportPreset>("GENERIC")
  const [file, setFile] = React.useState<File | null>(null)
  const [sheet, setSheet] = React.useState("")
  const isXlsx = file?.name.toLowerCase().endsWith(".xlsx") ?? false
  const presetInfo = catalog.data?.find((item) => item.preset === preset)

  return (
    <form
      className="flex max-w-xl flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!file) return
        upload.mutate(
          {
            file,
            preset,
            ...(isXlsx && sheet.trim() ? { sheet: sheet.trim() } : {}),
          },
          { onSuccess: onUploaded }
        )
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="imp-preset">{t("upload.preset")}</Label>
        <NativeSelect
          id="imp-preset"
          value={preset}
          onChange={(event) => setPreset(event.target.value as ImportPreset)}
        >
          {(catalog.data ?? [{ preset: "GENERIC", label: "Spreadsheet" }]).map(
            (item) => (
              <option key={item.preset} value={item.preset}>
                {item.preset === "GENERIC" ? t("upload.generic") : item.label}
              </option>
            )
          )}
        </NativeSelect>
        {presetInfo?.notes ? (
          <p className="text-sm text-muted-foreground">
            {t(`upload.notes.${preset}`, { defaultValue: presetInfo.notes })}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("upload.presetHint")}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="imp-file">{t("upload.file")}</Label>
        <Input
          id="imp-file"
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <p className="text-sm text-muted-foreground">{t("upload.fileHint")}</p>
      </div>
      {isXlsx ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="imp-sheet">{t("upload.sheet")}</Label>
          <Input
            id="imp-sheet"
            value={sheet}
            placeholder={t("upload.sheetPlaceholder")}
            onChange={(event) => setSheet(event.target.value)}
          />
        </div>
      ) : null}
      {upload.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(upload.error)}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={!file || upload.isPending}>
          {upload.isPending ? (
            <Loader2 data-icon="inline-start" className="animate-spin" />
          ) : (
            <Upload data-icon="inline-start" />
          )}
          {t("upload.submit")}
        </Button>
      </div>
    </form>
  )
}

// --- 2. Mapping --------------------------------------------------------------------

function MapStep({
  job,
  onChecked,
}: {
  job: ImportJobView
  onChecked: () => void
}) {
  const { t } = useTranslation("admin-import")
  const tenant = useTenant()
  const fp = useFieldPolicy()
  const { can } = useSession()
  const { check } = useImportMutations()
  const groups = useGroupOptions()
  const tiers = useTierOptions(can(PERMISSIONS.MEMBERSHIPS_MANAGE))
  const [mapping, setMapping] = React.useState<ImportMapping>(job.mapping)
  const [options, setOptions] = React.useState<ImportOptions>(job.options)

  const mappedEmail = Object.values(mapping).includes("email")
  const mappedName =
    Object.values(mapping).includes("fullName") ||
    (Object.values(mapping).includes("firstName") &&
      Object.values(mapping).includes("lastName"))

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-lg font-semibold">{t("map.title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("map.body", { file: job.filename, rows: job.totalRows })}
        </p>
        <ul className="flex flex-col divide-y rounded-lg border">
          {job.headers.map((header, index) => (
            <li
              key={`${header}-${index}`}
              className="grid gap-2 p-3 sm:grid-cols-[1fr_1fr_minmax(14rem,1fr)] sm:items-center"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{header}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {job.sample
                    .slice(0, 3)
                    .map((row) => row[index])
                    .filter(Boolean)
                    .join(" · ") || t("map.noExample")}
                </p>
              </div>
              <span className="hidden sm:block" />
              <NativeSelect
                aria-label={t("map.fieldFor", { column: header })}
                value={mapping[header] ?? ""}
                onChange={(event) =>
                  setMapping((previous) => ({
                    ...previous,
                    [header]: event.target.value || null,
                  }))
                }
              >
                <option value="">{t("map.ignore")}</option>
                {IMPORT_TARGETS.filter((target) =>
                  fp.columnAsked(target, "create")
                ).map((target) => (
                  <option key={target} value={target}>
                    {t(`targets.${target}`)}
                  </option>
                ))}
                {tenant.customFields.map((field) => (
                  <option key={field.key} value={`custom:${field.key}`}>
                    {field.label}
                  </option>
                ))}
              </NativeSelect>
            </li>
          ))}
        </ul>
        {!mappedEmail ? (
          <p role="alert" className="text-sm text-destructive">
            {t("map.needEmail")}
          </p>
        ) : null}
        {!mappedName ? (
          <p role="alert" className="text-sm text-destructive">
            {t("map.needName")}
          </p>
        ) : null}
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="opt-dup">{t("options.onDuplicate")}</Label>
          <NativeSelect
            id="opt-dup"
            value={options.onDuplicate}
            onChange={(event) =>
              setOptions({
                ...options,
                onDuplicate: event.target.value as "skip" | "update",
              })
            }
          >
            <option value="skip">{t("options.skip")}</option>
            <option value="update">{t("options.update")}</option>
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="opt-status">{t("options.defaultStatus")}</Label>
          <NativeSelect
            id="opt-status"
            value={options.defaultStatus}
            onChange={(event) =>
              setOptions({
                ...options,
                defaultStatus: event.target
                  .value as ImportOptions["defaultStatus"],
              })
            }
          >
            {MEMBER_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}`, { ns: "admin-members" })}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="opt-tier">{t("options.defaultTier")}</Label>
          <NativeSelect
            id="opt-tier"
            value={options.defaultTierId ?? ""}
            onChange={(event) =>
              setOptions({
                ...options,
                defaultTierId: event.target.value || null,
              })
            }
          >
            <option value="">{t("options.none")}</option>
            {(tiers.data ?? []).map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="opt-group">{t("options.defaultGroup")}</Label>
          <NativeSelect
            id="opt-group"
            value={options.defaultGroupId ?? ""}
            onChange={(event) =>
              setOptions({
                ...options,
                defaultGroupId: event.target.value || null,
              })
            }
          >
            <option value="">{t("options.none")}</option>
            {(groups.data ?? []).map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <label className="flex items-start gap-2 text-sm sm:col-span-2">
          <Checkbox
            className="mt-0.5"
            checked={options.createMissingGroups}
            onCheckedChange={(checked) =>
              setOptions({ ...options, createMissingGroups: !!checked })
            }
          />
          <span>
            {t("options.createGroups")}
            <span className="block text-muted-foreground">
              {t("options.createGroupsHint")}
            </span>
          </span>
        </label>
      </section>

      {check.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(check.error)}
        </p>
      ) : null}
      <div>
        <Button
          disabled={!mappedEmail || !mappedName || check.isPending}
          onClick={() =>
            check.mutate(
              { id: job.id, mapping, options },
              { onSuccess: onChecked }
            )
          }
        >
          {check.isPending ? (
            <Loader2 data-icon="inline-start" className="animate-spin" />
          ) : null}
          {t("map.check")}
        </Button>
      </div>
    </div>
  )
}

// --- 3. Review (dry run) -----------------------------------------------------------

function Stat({
  label,
  value,
  tone,
}: {
  label: string
  value: number
  tone?: "bad" | "warn"
}) {
  return (
    <div className="flex flex-col rounded-lg border p-3">
      <span
        className={
          "text-2xl font-semibold tabular-nums " +
          (tone === "bad" && value > 0
            ? "text-destructive"
            : tone === "warn" && value > 0
              ? "text-amber-600 dark:text-amber-400"
              : "")
        }
      >
        {value}
      </span>
      <span className="text-sm text-muted-foreground">{label}</span>
    </div>
  )
}

function ReviewStep({
  job,
  onEditMapping,
}: {
  job: ImportJobView
  onEditMapping: () => void
}) {
  const { t } = useTranslation("admin-import")
  const { commit } = useImportMutations()
  const report = job.report
  const [level, setLevel] = React.useState<"all" | "error" | "warning">(
    report && report.errorRows > 0 ? "error" : "all"
  )
  const [skipInvalid, setSkipInvalid] = React.useState(false)
  if (!report) return null

  const issues: ImportRowIssue[] =
    level === "all"
      ? report.issues
      : report.issues.filter((issue) => issue.level === level)
  const blocked = report.errorRows > 0 && !skipInvalid
  const willImport = report.create + report.update

  return (
    <div className="flex flex-col gap-5">
      <h2 className="font-heading text-lg font-semibold">
        {t("review.title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("review.body")}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={t("review.total")} value={report.totalRows} />
        <Stat label={t("review.create")} value={report.create} />
        <Stat label={t("review.update")} value={report.update} />
        <Stat label={t("review.skip")} value={report.skip} />
        <Stat label={t("review.errors")} value={report.errorRows} tone="bad" />
        <Stat
          label={t("review.warnings")}
          value={report.warningRows}
          tone="warn"
        />
      </div>

      {report.groupsToCreate.length > 0 ? (
        <Alert>
          <AlertTitle>{t("review.groupsToCreate")}</AlertTitle>
          <AlertDescription>
            {report.groupsToCreate.join(", ")}
          </AlertDescription>
        </Alert>
      ) : null}
      {report.unmatched.tiers.length +
        report.unmatched.groups.length +
        report.unmatched.customFields.length >
      0 ? (
        <Alert>
          <TriangleAlert />
          <AlertTitle>{t("review.unmatched")}</AlertTitle>
          <AlertDescription>
            {report.unmatched.tiers.length > 0
              ? `${t("review.unmatchedTiers")}: ${report.unmatched.tiers.join(", ")}. `
              : ""}
            {report.unmatched.groups.length > 0
              ? `${t("review.unmatchedGroups")}: ${report.unmatched.groups.join(", ")}. `
              : ""}
            {report.unmatched.customFields.length > 0
              ? `${t("review.unmatchedCustom")}: ${report.unmatched.customFields.join(", ")}.`
              : ""}
          </AlertDescription>
        </Alert>
      ) : null}

      {report.issues.length > 0 ? (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">{t("review.issues")}</h3>
            <div className="w-44">
              <NativeSelect
                aria-label={t("review.filter")}
                value={level}
                onChange={(event) =>
                  setLevel(event.target.value as typeof level)
                }
              >
                <option value="all">{t("review.filterAll")}</option>
                <option value="error">{t("review.filterErrors")}</option>
                <option value="warning">{t("review.filterWarnings")}</option>
              </NativeSelect>
            </div>
          </div>
          <div className="max-h-96 overflow-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">{t("review.row")}</TableHead>
                  <TableHead className="w-28">{t("review.level")}</TableHead>
                  <TableHead>{t("review.field")}</TableHead>
                  <TableHead>{t("review.message")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {issues.map((issue, index) => (
                  <TableRow key={`${issue.row}-${issue.code}-${index}`}>
                    <TableCell className="tabular-nums">{issue.row}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          issue.level === "error" ? "destructive" : "outline"
                        }
                      >
                        {t(`review.levels.${issue.level}`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {issue.field
                        ? t(`targets.${issue.field}`, {
                            defaultValue: issue.field,
                          })
                        : "—"}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {issueMessage(t, issue)}
                    </TableCell>
                  </TableRow>
                ))}
                {issues.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground">
                      {t("review.noIssues")}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </div>
          {report.issuesTruncated ? (
            <p className="text-sm text-muted-foreground">
              {t("review.truncated")}
            </p>
          ) : null}
        </section>
      ) : (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="size-4 text-primary" />
          {t("review.clean")}
        </p>
      )}

      {report.errorRows > 0 ? (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={skipInvalid}
            onCheckedChange={(checked) => setSkipInvalid(!!checked)}
          />
          <span>{t("review.skipInvalid", { count: report.errorRows })}</span>
        </label>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onEditMapping}>
          {t("review.editMapping")}
        </Button>
        <Button
          disabled={blocked || willImport === 0 || commit.isPending}
          onClick={() =>
            commit.mutate({ id: job.id, skipInvalidRows: skipInvalid })
          }
        >
          {t("review.commit", { count: willImport })}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("review.commitHint")}</p>
    </div>
  )
}

// --- 4. Progress / result -------------------------------------------------------------

function DoneStep({
  job,
  onAgain,
}: {
  job: ImportJobView
  onAgain: () => void
}) {
  const { t } = useTranslation("admin-import")
  const running = job.status === "QUEUED" || job.status === "RUNNING"
  const percent =
    job.totalRows > 0
      ? Math.round((job.processedRows / job.totalRows) * 100)
      : 0

  if (running)
    return (
      <div className="flex max-w-xl flex-col gap-3" aria-live="polite">
        <h2 className="font-heading text-lg font-semibold">{t("run.title")}</h2>
        <Progress value={percent} aria-label={t("run.title")} />
        <p className="text-sm text-muted-foreground">
          {t("run.progress", { done: job.processedRows, total: job.totalRows })}
        </p>
      </div>
    )

  if (job.status === "FAILED")
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>{t("run.failed")}</AlertTitle>
          <AlertDescription>
            {job.error ?? t("run.failedBody")}
          </AlertDescription>
        </Alert>
        <div>
          <Button variant="outline" onClick={onAgain}>
            {t("run.again")}
          </Button>
        </div>
      </div>
    )

  const result = job.result
  return (
    <div className="flex flex-col gap-4">
      <h2 className="flex items-center gap-2 font-heading text-lg font-semibold">
        <CheckCircle2 className="size-5 text-primary" />
        {t("run.done")}
      </h2>
      {result ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={t("run.created")} value={result.created} />
          <Stat label={t("run.updated")} value={result.updated} />
          <Stat label={t("run.skipped")} value={result.skipped} />
          <Stat label={t("run.failedRows")} value={result.failed} tone="bad" />
        </div>
      ) : null}
      {result && result.failures.length > 0 ? (
        <div className="max-h-64 overflow-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">{t("review.row")}</TableHead>
                <TableHead>{t("review.message")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.failures.map((failure, index) => (
                <TableRow key={`${failure.row}-${index}`}>
                  <TableCell>{failure.row}</TableCell>
                  <TableCell className="whitespace-normal">
                    {failure.message}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link
          to="/admin/members"
          className="inline-flex h-8 items-center rounded-lg bg-primary px-2.5 text-sm font-medium text-primary-foreground"
        >
          {t("run.viewMembers")}
        </Link>
        <Button variant="outline" onClick={onAgain}>
          {t("run.again")}
        </Button>
      </div>
    </div>
  )
}

// --- Past imports --------------------------------------------------------------------

function PastImports({ onOpen }: { onOpen: (job: ImportJobView) => void }) {
  const { t } = useTranslation("admin-import")
  const list = useImportList()
  const rows = list.data?.pages.flatMap((page) => page.items) ?? []
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-heading text-lg font-semibold">{t("past.title")}</h2>
      {list.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("past.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((job) => (
            <li key={job.id}>
              <button
                type="button"
                onClick={() => onOpen(job)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {job.filename}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {fmtDateTime(job.createdAt)}
                      {job.result
                        ? ` · ${t("past.summary", { created: job.result.created, updated: job.result.updated })}`
                        : ""}
                    </span>
                  </span>
                </span>
                <Badge
                  variant={
                    job.status === "FAILED"
                      ? "destructive"
                      : job.status === "COMPLETED"
                        ? "default"
                        : "outline"
                  }
                >
                  {t(`past.status.${job.status}`)}
                </Badge>
              </button>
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
          {t("past.more")}
        </Button>
      ) : null}
    </section>
  )
}

// --- Page ------------------------------------------------------------------------------

export function ImportPage() {
  const { t } = useTranslation("admin-import")
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as ImportSearch
  const job = useImportJob(search.job)
  const [editing, setEditing] = React.useState(false)

  const open = (id: string | undefined) => {
    setEditing(false)
    void navigate({
      to: "/admin/members/import",
      search: { job: id } as never,
    })
  }

  const data = job.data
  let step: Step = "upload"
  if (data) {
    if (data.status === "UPLOADED") step = "map"
    else if (data.status === "VALIDATED") step = editing ? "map" : "review"
    else if (data.status === "QUEUED" || data.status === "RUNNING") step = "run"
    else step = "done"
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
      <PageHeader title={t("title")} description={t("description")} />
      <Stepper step={step} />
      {search.job && job.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : search.job && job.isError ? (
        <ErrorState error={job.error} onRetry={() => void job.refetch()} />
      ) : step === "upload" ? (
        <UploadStep onUploaded={(created) => open(created.id)} />
      ) : data && step === "map" ? (
        <MapStep
          key={`${data.id}-${data.status}-${editing}`}
          job={data}
          onChecked={() => setEditing(false)}
        />
      ) : data && step === "review" ? (
        <ReviewStep job={data} onEditMapping={() => setEditing(true)} />
      ) : data ? (
        <DoneStep job={data} onAgain={() => open(undefined)} />
      ) : null}
      {step === "upload" || step === "done" ? (
        <PastImports onOpen={(past) => open(past.id)} />
      ) : (
        <div>
          <Button variant="ghost" onClick={() => open(undefined)}>
            {t("cancel")}
          </Button>
        </div>
      )}
    </div>
  )
}
