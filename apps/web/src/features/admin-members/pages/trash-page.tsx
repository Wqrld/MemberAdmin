import * as React from "react"
import { Link } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ArchiveRestore, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { useMemberActions, useMemberList, type MemberRow } from "../api"
import { fmtDate } from "../lib"

export function TrashPage() {
  const { t } = useTranslation("admin-members")
  const list = useMemberList({
    filter: undefined,
    asOf: undefined,
    trashed: true,
  })
  const { restore } = useMemberActions()
  const rows = React.useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data]
  )

  const columns = React.useMemo<ColumnDef<MemberRow, unknown>[]>(
    () => [
      {
        id: "name",
        header: t("list.name"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <Link
            to="/admin/members/$id"
            params={{ id: row.original.id } as never}
            className="flex min-w-0 flex-col"
          >
            <span className="truncate font-medium hover:underline">
              {row.original.displayName}
            </span>
            <span className="truncate text-xs font-normal text-muted-foreground">
              {row.original.email}
            </span>
          </Link>
        ),
      },
      {
        id: "deleted",
        header: t("trash.deletedAt"),
        cell: ({ row }) => fmtDate(row.original.deletedAt),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("list.actions")}</span>,
        meta: { className: "w-32 text-right" },
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="outline"
            disabled={restore.isPending}
            onClick={() =>
              restore.mutate(row.original.id, {
                onSuccess: () =>
                  toast.success(
                    t("trash.restoredName", { name: row.original.displayName })
                  ),
              })
            }
          >
            <ArchiveRestore data-icon="inline-start" />
            {t("trash.restore")}
          </Button>
        ),
      },
    ],
    [t, restore]
  )

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title={t("trash.pageTitle")}
        description={t("trash.pageBody")}
      />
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
            icon={Trash2}
            title={t("trash.emptyTitle")}
            description={t("trash.emptyBody")}
          />
        }
      />
    </div>
  )
}
