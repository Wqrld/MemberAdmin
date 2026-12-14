import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import {
  CircleCheck,
  FileSpreadsheet,
  Link2,
  TriangleAlert,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { BankUploadResult } from "@memberadmin/contracts"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { errorMessage } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  flatten,
  useBankLines,
  useIgnoreLine,
  useInvoices,
  useMatchLine,
  useMemberSearch,
  useStatements,
  useUploadStatement,
  type BankLine,
  type BankStatementRow,
} from "../api"
import { InvoiceStatusBadge } from "../components/bits"
import { fmtDateTime, fmtDay } from "../lib"
import type { BankSearch } from "../search"

const ROUTE = "/admin/finance/bank" as const

export function BankPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as BankSearch
  const navigate = useNavigate()
  const tab = search.tab ?? "unmatched"
  const setSearch = (patch: Partial<BankSearch>) =>
    void navigate({
      to: ROUTE,
      search: ((previous: BankSearch) => ({ ...previous, ...patch })) as never,
      replace: true,
    })
  const [result, setResult] = React.useState<BankUploadResult | null>(null)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader title={t("bank.title")} description={t("bank.description")} />
      <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
        <UploadCard
          onDone={(r) => {
            setResult(r)
            if (r.unmatched > 0) setSearch({ tab: undefined })
          }}
        />
      </Can>
      {result ? <UploadResult result={result} /> : null}

      <Tabs
        value={tab}
        onValueChange={(value) =>
          setSearch({
            tab:
              value === "unmatched" ? undefined : (value as BankSearch["tab"]),
            statementId: undefined,
          })
        }
      >
        <TabsList>
          <TabsTrigger value="unmatched">
            {t("bank.tabs.unmatched")}
          </TabsTrigger>
          <TabsTrigger value="lines">{t("bank.tabs.lines")}</TabsTrigger>
          <TabsTrigger value="statements">
            {t("bank.tabs.statements")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "statements" ? (
        <Statements
          onOpen={(id) => setSearch({ tab: "lines", statementId: id })}
        />
      ) : (
        <Lines
          key={`${tab}-${search.statementId ?? ""}`}
          status={tab === "unmatched" ? "UNMATCHED" : undefined}
          statementId={search.statementId}
          unmatchedView={tab === "unmatched"}
          onClearStatement={() => setSearch({ statementId: undefined })}
        />
      )}
    </div>
  )
}

function UploadCard({
  onDone,
}: {
  onDone: (result: BankUploadResult) => void
}) {
  const { t } = useTranslation("admin-finance")
  const upload = useUploadStatement()
  const input = React.useRef<HTMLInputElement>(null)
  const [drag, setDrag] = React.useState(false)

  const send = (file: File | undefined) => {
    if (!file) return
    upload.mutate(file, {
      onSuccess: (result) => {
        if (result.duplicateFile) toast.info(t("bank.duplicateFile"))
        else toast.success(t("bank.uploaded", { count: result.newLines }))
        onDone(result)
      },
    })
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault()
        setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDrag(false)
        send(event.dataTransfer.files[0])
      }}
      className={`flex flex-col items-start gap-3 rounded-xl border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between ${drag ? "bg-muted" : "bg-card"}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{t("bank.uploadTitle")}</span>
        <span className="text-sm text-muted-foreground">
          {t("bank.uploadBody")}
        </span>
      </div>
      <input
        ref={input}
        type="file"
        accept=".xml,text/xml,application/xml"
        className="sr-only"
        aria-label={t("bank.chooseFile")}
        onChange={(event) => {
          send(event.target.files?.[0])
          event.target.value = ""
        }}
      />
      <Button
        disabled={upload.isPending}
        onClick={() => input.current?.click()}
      >
        {upload.isPending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <Upload data-icon="inline-start" />
        )}
        {t("bank.choose")}
      </Button>
      {upload.isError ? (
        <p role="alert" className="w-full text-sm text-destructive">
          {errorMessage(upload.error)}
        </p>
      ) : null}
    </div>
  )
}

function UploadResult({ result }: { result: BankUploadResult }) {
  const { t } = useTranslation("admin-finance")
  if (result.duplicateFile)
    return (
      <Alert>
        <CircleCheck />
        <AlertTitle>{t("bank.duplicateTitle")}</AlertTitle>
        <AlertDescription>{t("bank.duplicateBody")}</AlertDescription>
      </Alert>
    )
  return (
    <Alert>
      <CircleCheck />
      <AlertTitle>{t("bank.resultTitle")}</AlertTitle>
      <AlertDescription>
        {t("bank.resultBody", {
          lines: result.lines,
          fresh: result.newLines,
          duplicates: result.duplicateLines,
          matched: result.matched,
          unmatched: result.unmatched,
          ignored: result.ignored,
          returns: result.returns,
        })}
      </AlertDescription>
    </Alert>
  )
}

function Statements({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation("admin-finance")
  const list = useStatements()
  const rows = flatten(list.data)
  const columns = React.useMemo<ColumnDef<BankStatementRow, unknown>[]>(
    () => [
      {
        id: "file",
        header: t("bank.file"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="font-medium">{row.original.filename}</span>
        ),
      },
      {
        id: "ref",
        header: t("bank.reference"),
        cell: ({ row }) => row.original.statementRef ?? "—",
      },
      {
        id: "period",
        header: t("bank.period"),
        cell: ({ row }) => fmtDay(row.original.fromDate ?? row.original.toDate),
      },
      {
        id: "uploaded",
        header: t("bank.uploadedAt"),
        cell: ({ row }) => fmtDateTime(row.original.createdAt),
      },
      {
        id: "lines",
        header: t("bank.linesCount"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.lineCount,
      },
      {
        id: "matched",
        header: t("bank.matched"),
        meta: { className: "text-right" },
        cell: ({ row }) => row.original.matchedCount,
      },
      {
        id: "unmatched",
        header: t("bank.unmatched"),
        meta: { className: "text-right" },
        cell: ({ row }) =>
          row.original.unmatchedCount > 0 ? (
            <Badge variant="destructive">{row.original.unmatchedCount}</Badge>
          ) : (
            0
          ),
      },
    ],
    [t]
  )
  return (
    <ResponsiveList
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      isLoading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      onRowClick={(row) => onOpen(row.id)}
      hasNextPage={list.hasNextPage}
      isFetchingNextPage={list.isFetchingNextPage}
      onLoadMore={() => void list.fetchNextPage()}
      empty={
        <EmptyState
          icon={FileSpreadsheet}
          title={t("bank.noStatements")}
          description={t("bank.noStatementsBody")}
        />
      }
    />
  )
}

function Lines({
  status,
  statementId,
  unmatchedView,
  onClearStatement,
}: {
  status: string | undefined
  statementId: string | undefined
  unmatchedView: boolean
  onClearStatement: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const list = useBankLines({ status, statementId })
  const rows = flatten(list.data)
  const [matching, setMatching] = React.useState<BankLine | null>(null)
  const [ignoring, setIgnoring] = React.useState<BankLine | null>(null)

  const columns = React.useMemo<ColumnDef<BankLine, unknown>[]>(
    () => [
      {
        id: "date",
        header: t("bank.date"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {fmtDay(row.original.bookingDate)}
          </span>
        ),
      },
      {
        id: "party",
        header: t("bank.counterparty"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">
              {row.original.counterpartyName ?? "—"}
            </span>
            {row.original.remittance ? (
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {row.original.remittance}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "amount",
        header: t("invoices.amount"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.direction === "DEBIT" ? "− " : ""}
            {formatMoney(row.original.amountCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "state",
        header: t("collections.status"),
        cell: ({ row }) => (
          <span className="flex flex-col items-start gap-1">
            <Badge
              variant={
                row.original.status === "MATCHED"
                  ? "default"
                  : row.original.status === "UNMATCHED"
                    ? "destructive"
                    : "outline"
              }
            >
              {t(`bank.lineStatus.${row.original.status}`)}
            </Badge>
            {row.original.isReturn ? (
              <Badge variant="outline">
                {t("bank.return")}
                {row.original.returnReason
                  ? ` · ${row.original.returnReason}`
                  : ""}
              </Badge>
            ) : null}
            {row.original.matchedInvoice ? (
              <span className="text-xs text-muted-foreground tabular-nums">
                {row.original.matchedInvoice.number}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("common.actions")}</span>,
        meta: { className: "text-right" },
        cell: ({ row }) =>
          row.original.status === "UNMATCHED" ? (
            <Can permission={PERMISSIONS.PAYMENTS_MANAGE}>
              <span className="flex justify-end gap-1">
                {row.original.direction === "CREDIT" ? (
                  <Button size="sm" onClick={() => setMatching(row.original)}>
                    <Link2 data-icon="inline-start" />
                    {t("bank.match")}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIgnoring(row.original)}
                >
                  {t("bank.ignore")}
                </Button>
              </span>
            </Can>
          ) : null,
      },
    ],
    [t]
  )

  return (
    <div className="flex flex-col gap-3">
      {statementId ? (
        <div>
          <Button variant="secondary" size="sm" onClick={onClearStatement}>
            {t("bank.oneStatement")} ×
          </Button>
        </div>
      ) : null}
      {unmatchedView && rows.length > 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          {t("bank.unmatchedHint")}
        </p>
      ) : null}
      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        hasNextPage={list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
        empty={
          <EmptyState
            icon={unmatchedView ? CircleCheck : FileSpreadsheet}
            title={unmatchedView ? t("bank.allMatched") : t("bank.noLines")}
            description={
              unmatchedView ? t("bank.allMatchedBody") : (undefined as never)
            }
          />
        }
      />
      {matching ? (
        <MatchDialog line={matching} onClose={() => setMatching(null)} />
      ) : null}
      {ignoring ? (
        <IgnoreDialog line={ignoring} onClose={() => setIgnoring(null)} />
      ) : null}
    </div>
  )
}

/**
 * Ignoring a line asks one question: is the money booked some other way (a Mollie settlement, a
 * transfer between own accounts), or is it income or a cost the app knows nothing else about?
 * Only the second kind goes into the bookkeeping journal, so nothing is counted twice.
 */
function IgnoreDialog({
  line,
  onClose,
}: {
  line: BankLine
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const ignore = useIgnoreLine()
  const [inJournal, setInJournal] = React.useState(false)
  const [note, setNote] = React.useState("")
  const choice = (value: boolean, label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary">
      <input
        type="radio"
        name="ignore-kind"
        className="mt-1"
        checked={inJournal === value}
        onChange={() => setInJournal(value)}
      />
      <span className="flex flex-col gap-0.5 text-sm">
        <span className="font-medium">{label}</span>
        <span className="text-muted-foreground">{hint}</span>
      </span>
    </label>
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("bank.ignoreTitle")}</DialogTitle>
          <DialogDescription>
            {line.counterpartyName ?? "—"} ·{" "}
            {line.direction === "DEBIT" ? "− " : ""}
            {formatMoney(line.amountCents, line.currency)}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t("bank.ignoreKind")}</legend>
          {choice(false, t("bank.ignoreBooked"), t("bank.ignoreBookedHint"))}
          {choice(true, t("bank.ignoreJournal"), t("bank.ignoreJournalHint"))}
        </fieldset>
        <Field>
          <FieldLabel htmlFor="ignore-note">{t("bank.ignoreNote")}</FieldLabel>
          <Input
            id="ignore-note"
            value={note}
            maxLength={300}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={ignore.isPending}
            onClick={() =>
              ignore.mutate(
                { id: line.id, note: note.trim() || undefined, inJournal },
                {
                  onSuccess: () => {
                    toast.success(t("bank.ignored"))
                    onClose()
                  },
                }
              )
            }
          >
            {ignore.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("bank.ignore")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function MatchDialog({
  line,
  onClose,
}: {
  line: BankLine
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const match = useMatchLine()
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  const [memberId, setMemberId] = React.useState<string | undefined>()
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const members = useMemberSearch(memberId ? "" : debounced)
  const invoices = useInvoices(
    memberId ? { memberId } : { q: debounced },
    memberId !== undefined || debounced.length >= 2
  )
  const open = flatten(invoices.data).filter(
    (invoice) =>
      invoice.status === "OPEN" || invoice.status === "PARTIALLY_PAID"
  )

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("bank.matchTitle")}</DialogTitle>
          <DialogDescription>
            {t("bank.matchBody", {
              amount: formatMoney(line.amountCents, line.currency),
              name: line.counterpartyName ?? "—",
            })}
          </DialogDescription>
        </DialogHeader>
        {line.remittance ? (
          <p className="rounded-lg bg-muted p-2 text-sm">{line.remittance}</p>
        ) : null}
        <Field>
          <FieldLabel htmlFor="mt-q">{t("bank.matchSearch")}</FieldLabel>
          <Input
            id="mt-q"
            type="search"
            autoFocus
            value={q}
            placeholder={t("bank.matchPlaceholder")}
            onChange={(event) => {
              setQ(event.target.value)
              setMemberId(undefined)
            }}
          />
        </Field>
        {!memberId && (members.data?.length ?? 0) > 0 ? (
          <div className="flex flex-wrap gap-2">
            {members.data?.map((member) => (
              <Button
                key={member.id}
                size="sm"
                variant="outline"
                onClick={() => setMemberId(member.id)}
              >
                {t("bank.invoicesOf", { name: member.displayName })}
              </Button>
            ))}
          </div>
        ) : null}
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {invoices.isPending && (memberId || debounced.length >= 2) ? (
            <li className="p-2 text-sm text-muted-foreground">…</li>
          ) : open.length === 0 && (memberId || debounced.length >= 2) ? (
            <li className="p-2 text-sm text-muted-foreground">
              {t("bank.noInvoices")}
            </li>
          ) : (
            open.map((invoice) => (
              <li
                key={invoice.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-2"
              >
                <span className="flex min-w-0 flex-col text-sm">
                  <span className="font-medium tabular-nums">
                    {invoice.number}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {invoice.member?.displayName} ·{" "}
                    {formatMoney(invoice.openCents, invoice.currency)}
                  </span>
                  <InvoiceStatusBadge
                    status={invoice.status}
                    overdue={invoice.overdue}
                  />
                </span>
                <Button
                  size="sm"
                  disabled={match.isPending}
                  onClick={() =>
                    match.mutate(
                      { id: line.id, invoiceId: invoice.id },
                      {
                        onSuccess: () => {
                          toast.success(t("bank.matched_ok"))
                          onClose()
                        },
                      }
                    )
                  }
                >
                  {t("bank.matchThis")}
                </Button>
              </li>
            ))
          )}
        </ul>
        {line.amountCents > 0 ? (
          <p className="text-xs text-muted-foreground">{t("bank.matchNote")}</p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
