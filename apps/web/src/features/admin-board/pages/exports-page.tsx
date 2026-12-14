import * as React from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Archive, Download, FileDown } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, type ExportJobView } from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { ResponsiveList } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { fmtDateTime } from "@/features/admin-members/lib"
import { useCreateExport, useExports } from "../api"
import { statusVariant } from "../lib"

type Kind = "MEMBERS" | "CHARGES" | "SIGNUPS" | "FULL"

export function ExportsPage() {
  const { t } = useTranslation("admin-board")
  const { can } = useSession()
  const query = useExports()
  const create = useCreateExport()
  const [format, setFormat] = React.useState<"csv" | "xlsx">("csv")
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []

  // The API only lets you create (and see) kinds you hold every permission for.
  const kinds: { kind: Kind; allowed: boolean }[] = [
    { kind: "MEMBERS", allowed: can(PERMISSIONS.MEMBERS_EXPORT) },
    { kind: "CHARGES", allowed: can(PERMISSIONS.PAYMENTS_MANAGE) },
    { kind: "SIGNUPS", allowed: can(PERMISSIONS.SIGNUPS_READ) },
    {
      kind: "FULL",
      allowed:
        can(PERMISSIONS.SETTINGS_MANAGE) && can(PERMISSIONS.MEMBERS_EXPORT),
    },
  ]

  function start(kind: Kind) {
    create.mutate(
      { kind, params: kind === "FULL" ? { format } : {} },
      { onSuccess: () => toast.success(t("exports.started")) }
    )
  }

  const columns: ColumnDef<ExportJobView, unknown>[] = [
    {
      id: "kind",
      header: t("exports.kind"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <span className="font-medium">
          {t(`exports.kinds.${row.original.kind}.name`, {
            defaultValue: row.original.kind,
          })}
        </span>
      ),
    },
    {
      id: "status",
      header: t("exports.status"),
      cell: ({ row }) => (
        <Badge variant={statusVariant(row.original.status)} className="gap-1">
          {row.original.status === "PENDING" ||
          row.original.status === "RUNNING" ? (
            <Spinner className="size-3" />
          ) : null}
          {t(`exports.statuses.${row.original.status}`, {
            defaultValue: row.original.status,
          })}
        </Badge>
      ),
    },
    {
      id: "rows",
      header: t("exports.rows"),
      meta: { className: "text-right tabular-nums" },
      cell: ({ row }) => row.original.rowCount ?? "—",
    },
    {
      id: "created",
      header: t("exports.created"),
      cell: ({ row }) => fmtDateTime(row.original.createdAt),
    },
    {
      id: "download",
      header: "",
      meta: { className: "w-36 text-right" },
      cell: ({ row }) =>
        row.original.downloadUrl ? (
          <a
            href={row.original.downloadUrl}
            download
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <Download data-icon="inline-start" />
            {t("exports.download")}
          </a>
        ) : row.original.status === "FAILED" ? (
          <span className="text-xs text-destructive">
            {row.original.error ?? t("exports.failed")}
          </span>
        ) : row.original.expiresAt &&
          new Date(row.original.expiresAt) < new Date() ? (
          <span className="text-xs text-muted-foreground">
            {t("exports.expired")}
          </span>
        ) : null,
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("exports.title")}
        description={t("exports.description")}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {kinds
          .filter((entry) => entry.allowed)
          .map(({ kind }) => (
            <Card
              key={kind}
              className={kind === "FULL" ? "sm:col-span-2" : undefined}
            >
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {kind === "FULL" ? (
                    <Archive className="size-4" />
                  ) : (
                    <FileDown className="size-4" />
                  )}
                  {t(`exports.kinds.${kind}.name`)}
                </CardTitle>
                <CardDescription>
                  {t(`exports.kinds.${kind}.body`)}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-3">
                {kind === "FULL" ? (
                  <div className="w-44">
                    <NativeSelect
                      aria-label={t("exports.format")}
                      value={format}
                      onChange={(event) =>
                        setFormat(event.target.value as "csv" | "xlsx")
                      }
                    >
                      <option value="csv">{t("exports.formats.csv")}</option>
                      <option value="xlsx">{t("exports.formats.xlsx")}</option>
                    </NativeSelect>
                  </div>
                ) : null}
                <Button
                  variant={kind === "FULL" ? "default" : "outline"}
                  disabled={create.isPending}
                  onClick={() => start(kind)}
                >
                  {create.isPending && create.variables?.kind === kind ? (
                    <Spinner data-icon="inline-start" />
                  ) : null}
                  {t("exports.create")}
                </Button>
              </CardContent>
            </Card>
          ))}
      </div>
      <p className="text-sm text-muted-foreground">{t("exports.retention")}</p>
      <ResponsiveList
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        hasNextPage={query.hasNextPage}
        isFetchingNextPage={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
        empty={
          <EmptyState
            icon={Archive}
            title={t("exports.none")}
            description={t("exports.noneBody")}
          />
        }
      />
    </div>
  )
}
