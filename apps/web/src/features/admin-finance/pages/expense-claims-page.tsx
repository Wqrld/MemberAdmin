import * as React from "react"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Landmark, ReceiptText, Tags, UserSearch, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERMISSIONS } from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatMoney } from "@/lib/format"
import { flatten } from "../api"
import { MemberSearch } from "../components/bits"
import {
  ClaimStatusBadge,
  ExpenseClaimSheet,
} from "../components/expense-claim-sheet"
import {
  useCategories,
  useClaims,
  useCommitteeFilterOptions,
  type Claim,
} from "../expenses-api"
import { CLAIM_STATUS_TABS } from "../expenses-lib"
import { fmtDay } from "../lib"
import type { ClaimStatusFilter, ExpensesSearch } from "../search"

const ROUTE = "/admin/finance/expenses" as const

export function ExpenseClaimsPage() {
  const { t } = useTranslation("admin-finance")
  const { can } = useSession()
  const search = useSearch({ strict: false }) as ExpensesSearch
  const navigate = useNavigate()
  const setSearch = React.useCallback(
    (patch: Partial<ExpensesSearch>) =>
      void navigate({
        to: ROUTE,
        search: ((previous: ExpensesSearch) => ({
          ...previous,
          ...patch,
        })) as never,
        replace: true,
      }),
    [navigate]
  )

  const status: ClaimStatusFilter = search.status ?? "SUBMITTED"
  const list = useClaims({
    status: status === "all" ? undefined : status,
    memberId: search.memberId,
    committeeId: search.committeeId,
    categoryId: search.categoryId,
    from: search.from,
    to: search.to,
  })
  const rows = flatten(list.data)

  const committeesOn = useModule("committees")
  const canSeeCommittees = committeesOn && can(PERMISSIONS.COMMITTEES_READ)
  const committees = useCommitteeFilterOptions(canSeeCommittees)
  const categories = useCategories(true)
  const canFindMembers = can(PERMISSIONS.MEMBERS_READ)
  const [pickingMember, setPickingMember] = React.useState(false)

  const filtered = !!(
    search.memberId ||
    search.committeeId ||
    search.categoryId ||
    search.from ||
    search.to
  )
  const memberName =
    search.memberName ??
    (search.memberId
      ? rows.find((row) => row.memberId === search.memberId)?.memberName
      : undefined)

  const clear = () =>
    setSearch({
      memberId: undefined,
      memberName: undefined,
      committeeId: undefined,
      categoryId: undefined,
      from: undefined,
      to: undefined,
    })

  const columns = React.useMemo<ColumnDef<Claim, unknown>[]>(
    () => [
      {
        id: "number",
        header: t("expenses.colNumber"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-medium tabular-nums">
              {row.original.number}
            </span>
            <span className="md:hidden">
              <ClaimStatusBadge status={row.original.status} />
            </span>
          </span>
        ),
      },
      {
        id: "member",
        header: t("expenses.member"),
        cell: ({ row }) => row.original.memberName,
      },
      {
        id: "description",
        header: t("expenses.colDescription"),
        cell: ({ row }) => (
          <span className="flex max-w-xs min-w-0 flex-col">
            <span className="line-clamp-2">{row.original.description}</span>
            {row.original.committeeName || row.original.activityTitle ? (
              <span className="truncate text-xs text-muted-foreground">
                {[row.original.committeeName, row.original.activityTitle]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "total",
        header: t("expenses.total"),
        meta: { className: "text-right" },
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">
            {formatMoney(row.original.totalCents, row.original.currency)}
          </span>
        ),
      },
      {
        id: "submitted",
        header: t("expenses.submitted"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {fmtDay(row.original.submittedAt)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("expenses.statusLabel"),
        meta: { mobile: "hidden" },
        cell: ({ row }) => <ClaimStatusBadge status={row.original.status} />,
      },
    ],
    [t]
  )

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("expenses.title")}
        description={t("expenses.description")}
        actions={
          <>
            <ButtonLink
              to={"/admin/finance/expenses/categories" as never}
              variant="outline"
            >
              <Tags data-icon="inline-start" />
              {t("expenseCategories.title")}
            </ButtonLink>
            <ButtonLink
              to={"/admin/finance/payouts" as never}
              variant="outline"
            >
              <Landmark data-icon="inline-start" />
              {t("payouts.title")}
            </ButtonLink>
          </>
        }
      />

      <Tabs
        value={status}
        onValueChange={(value) =>
          setSearch({
            status:
              value === "SUBMITTED" ? undefined : (value as ClaimStatusFilter),
          })
        }
      >
        {/* Eight statuses: wrap onto a second row on a phone rather than hide some off-screen. */}
        <TabsList className="flex-wrap justify-start group-data-horizontal/tabs:h-auto">
          {CLAIM_STATUS_TABS.map((value) => (
            <TabsTrigger key={value} value={value} className="h-7 flex-none">
              {t(`expenses.tabs.${value}`)}
            </TabsTrigger>
          ))}
          <TabsTrigger value="all" className="h-7 flex-none">
            {t("expenses.tabs.all")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        {search.memberId ? (
          <Button
            variant="secondary"
            className="col-span-2 justify-between sm:col-span-1"
            onClick={() =>
              setSearch({ memberId: undefined, memberName: undefined })
            }
          >
            <span className="truncate">
              {memberName ?? t("expenses.oneMember")}
            </span>
            <X data-icon="inline-end" />
            <span className="sr-only">{t("expenses.clearMember")}</span>
          </Button>
        ) : canFindMembers ? (
          <Button
            variant="outline"
            className="col-span-2 justify-start sm:col-span-1"
            onClick={() => setPickingMember(true)}
          >
            <UserSearch data-icon="inline-start" />
            {t("expenses.pickMember")}
          </Button>
        ) : null}
        {canSeeCommittees && (committees.data?.length ?? 0) > 0 ? (
          <div className="min-w-0 sm:w-48">
            <NativeSelect
              aria-label={t("expenses.committee")}
              className="truncate"
              value={search.committeeId ?? ""}
              onChange={(event) =>
                setSearch({ committeeId: event.target.value || undefined })
              }
            >
              <option value="">{t("expenses.anyCommittee")}</option>
              {committees.data?.map((committee) => (
                <option key={committee.id} value={committee.id}>
                  {committee.name}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        <div className="min-w-0 sm:w-48">
          <NativeSelect
            aria-label={t("expenses.category")}
            className="truncate"
            value={search.categoryId ?? ""}
            onChange={(event) =>
              setSearch({ categoryId: event.target.value || undefined })
            }
          >
            <option value="">{t("expenses.anyCategory")}</option>
            {categories.data?.map((category) => (
              <option key={category.id} value={category.id}>
                {category.archived
                  ? t("expenses.archivedCategory", { name: category.name })
                  : category.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-2">
          {t("expenses.from")}
          <Input
            type="date"
            value={search.from ?? ""}
            max={search.to}
            className="sm:w-40"
            onChange={(event) =>
              setSearch({ from: event.target.value || undefined })
            }
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-2">
          {t("expenses.to")}
          <Input
            type="date"
            value={search.to ?? ""}
            min={search.from}
            className="sm:w-40"
            onChange={(event) =>
              setSearch({ to: event.target.value || undefined })
            }
          />
        </label>
        {filtered ? (
          <Button variant="ghost" className="col-span-2" onClick={clear}>
            {t("common.clear")}
          </Button>
        ) : null}
      </div>

      {status === "APPROVED" && rows.length > 0 ? (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
          {t("expenses.approvedQueueHint")}
          <Link
            to="/admin/finance/payouts"
            search={{ new: true } as never}
            className={buttonVariants({ size: "sm" })}
          >
            {t("payouts.new")}
          </Link>
        </p>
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
            icon={ReceiptText}
            title={
              filtered ? t("expenses.noMatch") : t(`expenses.empty.${status}`)
            }
            {...(filtered
              ? {}
              : { description: t(`expenses.emptyBody.${status}`) })}
            filtered={filtered}
            onClearFilters={clear}
          />
        }
      />

      <Dialog open={pickingMember} onOpenChange={setPickingMember}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("expenses.pickMember")}</DialogTitle>
            <DialogDescription>
              {t("expenses.pickMemberBody")}
            </DialogDescription>
          </DialogHeader>
          <MemberSearch
            autoFocus
            onPick={(member) => {
              setPickingMember(false)
              setSearch({ memberId: member.id, memberName: member.displayName })
            }}
          />
        </DialogContent>
      </Dialog>

      <ExpenseClaimSheet
        id={search.id ?? null}
        onClose={() => setSearch({ id: undefined })}
        onFilterMember={(member) =>
          setSearch({
            id: undefined,
            memberId: member.id,
            memberName: member.name,
            status: "all",
          })
        }
      />
    </div>
  )
}
