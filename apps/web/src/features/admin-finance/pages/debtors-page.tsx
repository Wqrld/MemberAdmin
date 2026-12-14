import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ArrowDown, ArrowUp, Search, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Toggle } from "@/components/ui/toggle"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import { flatten, useDebtors, type DebtorPage } from "../api"
import { MemberLink, Stat } from "../components/bits"
import { fmtDay } from "../lib"
import type { DebtorsSearch } from "../search"

type Row = DebtorPage["items"][number]
const BUCKETS = ["not_due", "d0_30", "d31_60", "d61_90", "d90_plus"] as const
const ROUTE = "/admin/finance/debtors" as const

export function DebtorsPage() {
  const { t } = useTranslation("admin-finance")
  const search = useSearch({ strict: false }) as DebtorsSearch
  const navigate = useNavigate()
  const mobile = useIsMobile()

  const setSearch = React.useCallback(
    (patch: Partial<DebtorsSearch>) =>
      void navigate({
        to: ROUTE,
        search: ((previous: DebtorsSearch) => ({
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

  const sort = search.sort ?? "openCents"
  const direction = search.dir ?? (sort === "name" ? "asc" : "desc")

  const list = useDebtors({
    bucket: search.bucket,
    overdueOnly: search.overdue,
    hasMandate:
      search.mandate === "with"
        ? true
        : search.mandate === "without"
          ? false
          : undefined,
    q: search.q,
    sort,
    direction,
  })
  const rows = flatten(list.data)
  const first = list.data?.pages[0] as unknown as DebtorPage | undefined
  const totals = first?.totals
  const currency = first?.currency ?? "EUR"
  const filtered = !!(
    search.bucket ||
    search.overdue ||
    search.mandate ||
    search.q
  )

  const sortHeader = (key: DebtorsSearch["sort"], label: string) => (
    <button
      type="button"
      className="inline-flex items-center gap-1 font-medium"
      onClick={() =>
        setSearch({
          sort: key,
          dir: sort === key && direction === "desc" ? "asc" : "desc",
        })
      }
    >
      {label}
      {sort === key ? (
        direction === "desc" ? (
          <ArrowDown className="size-3.5" />
        ) : (
          <ArrowUp className="size-3.5" />
        )
      ) : null}
    </button>
  )

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(() => {
    const money = (cents: number) =>
      cents === 0 ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="tabular-nums">{formatMoney(cents, currency)}</span>
      )
    const base: ColumnDef<Row, unknown>[] = [
      {
        id: "member",
        header: mobile
          ? t("debtors.member")
          : () => sortHeader("name", t("debtors.member")),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col">
            <MemberLink
              id={row.original.member.id}
              name={row.original.member.displayName}
              className="truncate"
            />
            <span className="truncate text-xs text-muted-foreground">
              {row.original.member.email}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-1">
              <Badge
                variant={row.original.hasMandate ? "secondary" : "outline"}
              >
                {row.original.hasMandate
                  ? t("debtors.hasMandate")
                  : t("debtors.noMandate")}
              </Badge>
              {row.original.lastReminderAt ? (
                <span className="text-xs text-muted-foreground">
                  {t("debtors.remindedOn", {
                    date: fmtDay(row.original.lastReminderAt),
                  })}
                </span>
              ) : null}
            </span>
          </div>
        ),
      },
      {
        id: "open",
        header: mobile
          ? t("debtors.open")
          : () => sortHeader("openCents", t("debtors.open")),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <Link
            to="/admin/finance/invoices"
            search={
              { memberId: row.original.member.id, status: "OPEN" } as never
            }
            className="font-medium tabular-nums hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {formatMoney(row.original.openCents, currency)}
          </Link>
        ),
      },
    ]
    const ageing: ColumnDef<Row, unknown>[] = mobile
      ? [
          {
            id: "ageing",
            header: t("debtors.ageing"),
            cell: ({ row }) => (
              <span className="text-xs">
                {BUCKETS.filter((b) => row.original.buckets[b] > 0)
                  .map(
                    (b) =>
                      `${t(`debtors.bucket.${b}`)}: ${formatMoney(row.original.buckets[b], currency)}`
                  )
                  .join(" · ") || "—"}
              </span>
            ),
          },
        ]
      : BUCKETS.map((bucket) => ({
          id: bucket,
          header: t(`debtors.bucket.${bucket}`),
          meta: { className: "text-right" },
          cell: ({ row }: { row: { original: Row } }) =>
            money(row.original.buckets[bucket]),
        }))
    return [
      ...base,
      ...ageing,
      {
        id: "oldest",
        header: mobile
          ? t("debtors.oldest")
          : () => sortHeader("oldest", t("debtors.oldest")),
        cell: ({ row }) => (
          <span className="flex flex-col whitespace-nowrap">
            <span>{fmtDay(row.original.oldestDueAt)}</span>
            {row.original.maxDaysOverdue > 0 ? (
              <span className="text-xs text-destructive">
                {t("debtors.daysOverdue", {
                  count: row.original.maxDaysOverdue,
                })}
              </span>
            ) : null}
          </span>
        ),
      },
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, mobile, currency, sort, direction])

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("debtors.title")}
        description={t("debtors.description")}
        actions={
          <Link
            to="/admin/members"
            search={{ overdue: true } as never}
            className={buttonVariants({ variant: "outline" })}
          >
            <Users data-icon="inline-start" />
            {t("debtors.registerLink")}
          </Link>
        }
      />

      {totals ? (
        <section
          aria-label={t("debtors.totals")}
          className="grid grid-cols-2 gap-4 rounded-xl border bg-card p-4 sm:grid-cols-3 lg:grid-cols-7"
        >
          <Stat
            label={t("debtors.totalOpen")}
            value={formatMoney(totals.openCents, currency)}
            hint={t("debtors.debtorCount", { count: totals.debtors })}
          />
          <Stat
            label={t("debtors.totalOverdue")}
            value={formatMoney(totals.overdueCents, currency)}
            {...(totals.overdueCents > 0 ? { tone: "warn" as const } : {})}
          />
          {BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              aria-pressed={search.bucket === bucket}
              className={cn(
                "rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                search.bucket === bucket && "bg-muted"
              )}
              onClick={() =>
                setSearch({
                  bucket: search.bucket === bucket ? undefined : bucket,
                })
              }
            >
              <Stat
                label={t(`debtors.bucket.${bucket}`)}
                value={formatMoney(totals.buckets[bucket], currency)}
              />
            </button>
          ))}
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={typed}
            placeholder={t("debtors.search")}
            aria-label={t("debtors.search")}
            className="pl-8"
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
        <Toggle
          variant="outline"
          pressed={search.overdue === true}
          onPressedChange={(pressed) =>
            setSearch({ overdue: pressed ? true : undefined })
          }
        >
          {t("debtors.overdueOnly")}
        </Toggle>
        <NativeSelect
          className="w-auto"
          aria-label={t("debtors.mandate")}
          value={search.mandate ?? ""}
          onChange={(event) =>
            setSearch({
              mandate: (event.target.value ||
                undefined) as DebtorsSearch["mandate"],
            })
          }
        >
          <option value="">{t("debtors.mandateAny")}</option>
          <option value="with">{t("debtors.hasMandate")}</option>
          <option value="without">{t("debtors.noMandate")}</option>
        </NativeSelect>
        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setTyped("")
              setSearch({
                bucket: undefined,
                overdue: undefined,
                mandate: undefined,
                q: undefined,
              })
            }}
          >
            {t("common.clear")}
          </Button>
        ) : null}
      </div>

      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.member.id}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        hasNextPage={list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
        empty={
          <EmptyState
            title={filtered ? t("debtors.noMatch") : t("debtors.none")}
            description={filtered ? undefined : t("debtors.noneBody")}
            filtered={filtered}
            onClearFilters={() => {
              setTyped("")
              setSearch({
                bucket: undefined,
                overdue: undefined,
                mandate: undefined,
                q: undefined,
              })
            }}
          />
        }
      />
    </div>
  )
}
