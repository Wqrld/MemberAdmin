import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Receipt, Search, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Toggle } from "@/components/ui/toggle"
import { formatMoney } from "@/lib/format"
import { flatten, useInvoices, type Invoice } from "../api"
import { InvoiceSheet } from "../components/invoice-sheet"
import { InvoiceStatusBadge, MemberLink } from "../components/bits"
import { INVOICE_STATUSES, fmtDay } from "../lib"
import type { InvoicesSearch } from "../search"

const ROUTE = "/admin/finance/invoices" as const

export function InvoicesPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as InvoicesSearch
  const navigate = useNavigate()

  const setSearch = React.useCallback(
    (patch: Partial<InvoicesSearch>) =>
      void navigate({
        to: ROUTE,
        search: ((previous: InvoicesSearch) => ({
          ...previous,
          ...patch,
        })) as never,
        replace: true,
      }),
    [navigate]
  )

  const [typed, setTyped] = React.useState(search.q ?? "")
  React.useEffect(() => {
    const handle = setTimeout(() => {
      if ((search.q ?? "") !== typed.trim())
        setSearch({ q: typed.trim() || undefined })
    }, 300)
    return () => clearTimeout(handle)
  }, [typed, search.q, setSearch])

  const list = useInvoices({
    status: search.status,
    overdue: search.overdue,
    memberId: search.memberId,
    runId: search.runId,
    q: search.q,
  })
  const rows = flatten(list.data)
  const filtered = !!(
    search.status ||
    search.overdue ||
    search.memberId ||
    search.runId ||
    search.q
  )
  const memberName =
    search.memberId && rows[0]?.member ? rows[0].member.displayName : undefined

  const clear = () => {
    setTyped("")
    setSearch({
      status: undefined,
      overdue: undefined,
      memberId: undefined,
      runId: undefined,
      q: undefined,
    })
  }

  const columns = React.useMemo<ColumnDef<Invoice, unknown>[]>(
    () => [
      {
        id: "number",
        header: t("invoices.colNumber"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">
            {row.original.number}
          </span>
        ),
      },
      {
        id: "member",
        header: t("invoices.member"),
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
        id: "due",
        header: t("invoices.due"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {fmtDay(row.original.dueAt)}
          </span>
        ),
      },
      {
        id: "total",
        header: t("invoices.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatMoney(row.original.totalCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "open",
        header: t("invoices.outstanding"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.openCents > 0
              ? formatMoney(row.original.openCents, row.original.currency)
              : "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: t("invoices.status"),
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-1">
            <InvoiceStatusBadge
              status={row.original.status}
              overdue={row.original.overdue}
            />
            {row.original.source === "TAB" ? (
              <Badge variant="outline">{t("chargeSource.TAB")}</Badge>
            ) : null}
          </span>
        ),
      },
      {
        id: "method",
        header: t("invoices.method"),
        cell: ({ row }) => (
          <Badge variant="outline">
            {t(`invoices.collection.${row.original.collectionMethod}`)}
          </Badge>
        ),
      },
    ],
    [t]
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("invoices.title")}
        description={t("invoices.description")}
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={typed}
            placeholder={t("invoices.search")}
            aria-label={t("invoices.search")}
            className="pl-8"
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <NativeSelect
          aria-label={t("invoices.status")}
          value={search.status ?? ""}
          onChange={(event) =>
            setSearch({ status: event.target.value || undefined })
          }
        >
          <option value="">{t("invoices.anyStatus")}</option>
          {INVOICE_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`invoiceStatus.${status}`)}
            </option>
          ))}
        </NativeSelect>
        <Toggle
          variant="outline"
          pressed={search.overdue === true}
          onPressedChange={(pressed) =>
            setSearch({ overdue: pressed ? true : undefined })
          }
        >
          {t("invoices.overdueOnly")}
        </Toggle>
        {search.memberId ? (
          <Button
            variant="secondary"
            onClick={() => setSearch({ memberId: undefined })}
          >
            {memberName ?? t("invoices.oneMember")}
            <X data-icon="inline-end" />
          </Button>
        ) : null}
        {search.runId ? (
          <Button
            variant="secondary"
            onClick={() => setSearch({ runId: undefined })}
          >
            {t("invoices.fromRun")}
            <X data-icon="inline-end" />
          </Button>
        ) : null}
      </div>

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
            icon={Receipt}
            title={filtered ? t("invoices.noMatch") : t("invoices.none")}
            {...(filtered ? {} : { description: t("invoices.noneBody") })}
            filtered={filtered}
            onClearFilters={clear}
          />
        }
      />

      <InvoiceSheet
        id={search.id ?? null}
        onClose={() => setSearch({ id: undefined })}
      />
    </div>
  )
}
