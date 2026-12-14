import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import {
  CalendarClock,
  ListFilter,
  Search,
  SlidersHorizontal,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  PERMISSIONS,
  type MemberFilter,
  type SavedFilterView,
} from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Toggle } from "@/components/ui/toggle"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  useCommitteeOptions,
  useFilterCount,
  useGroupOptions,
  useMemberList,
  useTierOptions,
  type MemberRow,
} from "../api"
import { AddMemberDialog } from "../components/add-member-dialog"
import {
  BulkBar,
  BulkDialog,
  type BulkKind,
  type BulkSelection,
} from "../components/bulk-actions"
import { FilterBuilder } from "../components/filter-builder"
import { MultiSelect } from "../components/multi-select"
import { SavedFilters } from "../components/saved-filters"
import {
  countLeaves,
  effectiveFilter,
  emptyGroup,
  fromFilter,
  toFilter,
  type BGroup,
  type QuickFilters,
} from "../filter"
import { MEMBER_STATUSES, fmtDate, statusVariant } from "../lib"
import type { MembersSearch } from "../search"

const ROUTE = "/admin/members" as const

export function MembersPage() {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as MembersSearch
  const mobile = useIsMobile()

  const setSearch = React.useCallback(
    (patch: Partial<MembersSearch>) =>
      void navigate({
        to: ROUTE,
        search: ((previous: MembersSearch) => ({
          ...previous,
          ...patch,
        })) as never,
        replace: true,
      }),
    [navigate]
  )

  // --- filters ----------------------------------------------------------------
  const [typed, setTyped] = React.useState(search.q ?? "")
  const [builder, setBuilder] = React.useState<BGroup>(() =>
    search.f ? fromFilter(search.f) : emptyGroup()
  )
  const [advancedOpen, setAdvancedOpen] = React.useState(
    () => !!search.f && countLeaves(fromFilter(search.f)) > 0
  )

  const quick: QuickFilters = {
    q: search.q,
    status: search.status ?? [],
    tier: search.tier ?? [],
    group: search.group ?? [],
    committee: search.committee ?? [],
    overdue: search.overdue === true,
  }
  const advanced = React.useMemo(() => toFilter(builder), [builder])
  const filter = React.useMemo(
    () => effectiveFilter(quick, advanced),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      search.q,
      search.status,
      search.tier,
      search.group,
      search.committee,
      search.overdue,
      advanced,
    ]
  )
  const filterKey = JSON.stringify([filter, search.asOf])

  const changeBuilder = (next: BGroup) => {
    setBuilder(next)
    setSearch({ f: (toFilter(next) as MemberFilter | null) ?? undefined })
  }

  const applySaved = (saved: SavedFilterView | null) => {
    setTyped("")
    if (!saved) {
      setBuilder(emptyGroup())
      setSearch({
        sf: undefined,
        f: undefined,
        q: undefined,
        status: undefined,
        tier: undefined,
        group: undefined,
        committee: undefined,
        overdue: undefined,
      })
      return
    }
    const next = fromFilter(saved.definition)
    setBuilder(next)
    setAdvancedOpen(true)
    setSearch({
      sf: saved.id,
      f: saved.definition,
      q: undefined,
      status: undefined,
      tier: undefined,
      group: undefined,
      committee: undefined,
      overdue: undefined,
    })
  }

  const clearAll = () => {
    setTyped("")
    setBuilder(emptyGroup())
    setSearch({
      sf: undefined,
      f: undefined,
      q: undefined,
      status: undefined,
      tier: undefined,
      group: undefined,
      committee: undefined,
      overdue: undefined,
      asOf: undefined,
    })
  }

  React.useEffect(() => {
    const handle = setTimeout(() => {
      if ((search.q ?? "") !== typed.trim())
        setSearch({ q: typed.trim() || undefined })
    }, 300)
    return () => clearTimeout(handle)
  }, [typed, search.q, setSearch])

  // --- data -------------------------------------------------------------------
  const groups = useGroupOptions()
  const committees = useCommitteeOptions(can(PERMISSIONS.COMMITTEES_READ))
  const tiers = useTierOptions(can(PERMISSIONS.MEMBERSHIPS_MANAGE))
  const list = useMemberList({ filter, asOf: search.asOf })
  const count = useFilterCount(filter, search.asOf)
  const rows = React.useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  )
  const names = React.useMemo(
    () => new Map(rows.map((row) => [row.id, row.displayName])),
    [rows]
  )

  // --- selection (scoped to the filter it was made under) -------------------------
  const [selection, setSelection] = React.useState<{
    key: string
    ids: string[]
    all: boolean
  }>({ key: "", ids: [], all: false })
  const current =
    selection.key === filterKey
      ? selection
      : { key: filterKey, ids: [], all: false }
  const selected = new Set(current.ids)
  const total = count.data ?? rows.length
  const selectedCount = current.all ? total : current.ids.length
  const allLoadedSelected =
    rows.length > 0 && rows.every((row) => selected.has(row.id))

  const setIds = (ids: string[], all = false) =>
    setSelection({ key: filterKey, ids, all })
  const toggle = (id: string, on: boolean) =>
    setIds(
      on
        ? [...current.ids, id]
        : current.ids.filter((existing) => existing !== id)
    )

  const [bulkKind, setBulkKind] = React.useState<BulkKind | null>(null)
  const [adding, setAdding] = React.useState(false)
  const bulkSelection: BulkSelection = current.all
    ? { filter: filter ?? { and: [] }, asOf: search.asOf }
    : { ids: current.ids }

  // --- columns -------------------------------------------------------------------
  const columns = React.useMemo<ColumnDef<MemberRow, unknown>[]>(
    () => [
      {
        id: "select",
        meta: { mobile: "hidden", className: "w-10" },
        header: () => (
          <Checkbox
            aria-label={t("list.selectAll")}
            checked={allLoadedSelected}
            indeterminate={!allLoadedSelected && current.ids.length > 0}
            onCheckedChange={(checked) =>
              setIds(checked ? rows.map((row) => row.id) : [])
            }
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={t("list.select", { name: row.original.displayName })}
            checked={selected.has(row.original.id)}
            onCheckedChange={(checked) => toggle(row.original.id, !!checked)}
          />
        ),
      },
      {
        id: "name",
        header: t("list.name"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <div className="flex items-start gap-3">
            {mobile ? (
              <Checkbox
                className="mt-1"
                aria-label={t("list.select", {
                  name: row.original.displayName,
                })}
                checked={selected.has(row.original.id)}
                onCheckedChange={(checked) =>
                  toggle(row.original.id, !!checked)
                }
              />
            ) : null}
            <Link
              to="/admin/members/$id"
              params={{ id: row.original.id } as never}
              className="flex min-w-0 flex-col rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="truncate font-medium hover:underline">
                {row.original.displayName}
              </span>
              <span className="truncate text-xs font-normal text-muted-foreground">
                {row.original.email}
              </span>
            </Link>
          </div>
        ),
      },
      {
        id: "status",
        header: t("list.status"),
        cell: ({ row }) => (
          <Badge variant={statusVariant(row.original.status)}>
            {t(`status.${row.original.status}`)}
          </Badge>
        ),
      },
      {
        id: "studentNumber",
        header: t("list.studentNumber"),
        cell: ({ row }) => row.original.studentNumber ?? "—",
      },
      {
        id: "joinedAt",
        header: t("list.joined"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {fmtDate(row.original.joinedAt)}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, mobile, rows, current.ids, allLoadedSelected, filterKey]
  )

  const filtered = filter !== undefined || !!search.asOf
  const activeLeaves = countLeaves(builder)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("list.title")}
        description={t("list.description")}
        actions={
          <Can permission={PERMISSIONS.MEMBERS_WRITE}>
            <ButtonLink to="/admin/members/import" variant="outline">
              <Upload data-icon="inline-start" />
              {t("list.import")}
            </ButtonLink>
            <Button onClick={() => setAdding(true)}>
              <UserPlus data-icon="inline-start" />
              {t("list.add")}
            </Button>
          </Can>
        }
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={typed}
              placeholder={t("list.search")}
              aria-label={t("list.search")}
              className="pl-8"
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
          <MultiSelect
            label={t("list.status")}
            options={MEMBER_STATUSES.map((status) => ({
              value: status,
              label: t(`status.${status}`),
            }))}
            value={quick.status}
            onChange={(next) =>
              setSearch({ status: next.length ? next : undefined })
            }
          />
          <MultiSelect
            label={t("filters.tier")}
            options={(tiers.data ?? []).map((tier) => ({
              value: tier.id,
              label: tier.name,
            }))}
            value={quick.tier}
            onChange={(next) =>
              setSearch({ tier: next.length ? next : undefined })
            }
          />
          <MultiSelect
            label={t("filters.group")}
            options={(groups.data ?? []).map((group) => ({
              value: group.id,
              label: group.name,
            }))}
            value={quick.group}
            onChange={(next) =>
              setSearch({ group: next.length ? next : undefined })
            }
          />
          {can(PERMISSIONS.COMMITTEES_READ) ? (
            <MultiSelect
              label={t("filters.committee")}
              options={(committees.data ?? []).map((committee) => ({
                value: committee.id,
                label: committee.name,
              }))}
              value={quick.committee}
              onChange={(next) =>
                setSearch({ committee: next.length ? next : undefined })
              }
            />
          ) : null}
          <Toggle
            variant="outline"
            pressed={quick.overdue}
            onPressedChange={(pressed) =>
              setSearch({ overdue: pressed ? true : undefined })
            }
          >
            {t("filters.overdue")}
          </Toggle>
          <Button
            variant={advancedOpen || activeLeaves > 0 ? "secondary" : "outline"}
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((open) => !open)}
          >
            <SlidersHorizontal data-icon="inline-start" />
            {t("filters.advanced")}
            {activeLeaves > 0 ? (
              <Badge variant="outline">{activeLeaves}</Badge>
            ) : null}
          </Button>
        </div>

        {advancedOpen ? (
          <section
            aria-label={t("filters.advanced")}
            className="rounded-xl border bg-muted/30 p-3"
          >
            <FilterBuilder root={builder} onChange={changeBuilder} />
          </section>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SavedFilters
            current={filter}
            activeId={search.sf}
            onSelect={applySaved}
          />
          <div className="flex items-center gap-2">
            <CalendarClock
              aria-hidden
              className="size-4 text-muted-foreground"
            />
            <Label htmlFor="as-of" className="text-sm text-muted-foreground">
              {t("filters.asOf")}
            </Label>
            <Input
              id="as-of"
              type="date"
              className="w-40"
              value={search.asOf ?? ""}
              onChange={(event) =>
                setSearch({ asOf: event.target.value || undefined })
              }
            />
            {search.asOf ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("filters.asOfClear")}
                onClick={() => setSearch({ asOf: undefined })}
              >
                <X />
              </Button>
            ) : null}
          </div>
          <p
            className="ml-auto text-sm text-muted-foreground"
            aria-live="polite"
          >
            {count.data !== undefined
              ? t("list.count", { count: count.data })
              : count.isError
                ? ""
                : t("list.counting")}
          </p>
        </div>
        {search.asOf ? (
          <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
            {t("filters.asOfNote", { date: fmtDate(search.asOf) })}
          </p>
        ) : null}
      </div>

      {allLoadedSelected && !current.all && total > rows.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span>{t("list.pageSelected", { count: rows.length })}</span>
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => setIds(current.ids, true)}
          >
            {t("list.selectAllMatching", { count: total })}
          </Button>
        </div>
      ) : null}
      {current.all ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span>{t("list.allSelected", { count: total })}</span>
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => setIds(current.ids, false)}
          >
            {t("list.onlyPage")}
          </Button>
        </div>
      ) : null}

      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={list.isPending}
        error={list.isError ? list.error : undefined}
        onRetry={() => void list.refetch()}
        hasNextPage={!!list.hasNextPage}
        isFetchingNextPage={list.isFetchingNextPage}
        onLoadMore={() => void list.fetchNextPage()}
        empty={
          <EmptyState
            icon={filtered ? ListFilter : Users}
            title={t(filtered ? "list.emptyFilteredTitle" : "list.emptyTitle")}
            description={t(
              filtered ? "list.emptyFilteredBody" : "list.emptyBody"
            )}
            filtered={filtered}
            onClearFilters={clearAll}
            action={
              <Can permission={PERMISSIONS.MEMBERS_WRITE}>
                <Button onClick={() => setAdding(true)}>
                  <UserPlus data-icon="inline-start" />
                  {t("list.add")}
                </Button>
              </Can>
            }
          />
        }
      />

      {selectedCount > 0 ? (
        <BulkBar
          count={selectedCount}
          onAction={setBulkKind}
          onClear={() => setIds([])}
        />
      ) : null}
      <BulkDialog
        key={bulkKind ?? "none"}
        kind={bulkKind}
        selection={bulkSelection}
        count={selectedCount}
        names={names}
        onClose={() => setBulkKind(null)}
        onDone={() => {
          setBulkKind(null)
          setIds([])
        }}
      />
      <AddMemberDialog
        key={adding ? "open" : "closed"}
        open={adding}
        onOpenChange={setAdding}
      />
    </div>
  )
}
