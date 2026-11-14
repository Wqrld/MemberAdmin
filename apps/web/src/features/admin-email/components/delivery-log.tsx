import * as React from "react"
import type { ColumnDef } from "@tanstack/react-table"
import { Inbox } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { fmtDateTime } from "@/features/admin-members/lib"
import { useCampaignMessages, type CampaignMessage } from "../api"
import { statusVariant } from "../lib"

const STATUSES = [
  "SENT",
  "DELIVERED",
  "QUEUED",
  "SKIPPED",
  "BOUNCED",
  "COMPLAINED",
  "FAILED",
] as const
/** Short codes the worker writes; anything else is provider text, shown as is. */
const KNOWN_REASONS = ["suppressed", "no_newsletter_consent", "member_removed"]

/** Who got the campaign, and for whom it did not work out (and why). */
export function DeliveryLog({
  campaignId,
  live,
}: {
  campaignId: string
  live: boolean
}) {
  const { t } = useTranslation("admin-email")
  const [status, setStatus] = React.useState("")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const query = useCampaignMessages(
    campaignId,
    { ...(status ? { status } : {}), ...(debounced ? { q: debounced } : {}) },
    live
  )
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []

  const columns: ColumnDef<CampaignMessage, unknown>[] = [
    {
      id: "recipient",
      header: t("log.recipient"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">
            {row.original.memberName ?? row.original.toEmail}
          </span>
          {row.original.memberName ? (
            <span className="truncate text-xs text-muted-foreground">
              {row.original.toEmail}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: "status",
      header: t("log.status"),
      cell: ({ row }) => (
        <Badge variant={statusVariant(row.original.status)}>
          {t(`messageStatus.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      id: "detail",
      header: t("log.detail"),
      cell: ({ row }) => {
        const error = row.original.error
        if (
          !error ||
          row.original.status === "SENT" ||
          row.original.status === "DELIVERED"
        )
          return row.original.sentAt ? (
            <span className="text-muted-foreground">
              {fmtDateTime(row.original.sentAt)}
            </span>
          ) : null
        return (
          <span
            className="line-clamp-2 text-sm text-muted-foreground"
            title={error}
          >
            {KNOWN_REASONS.includes(error) ? t(`log.reasons.${error}`) : error}
          </span>
        )
      },
    },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("log.title")}</CardTitle>
        <CardDescription>{t("log.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            type="search"
            value={q}
            placeholder={t("log.search")}
            aria-label={t("log.search")}
            onChange={(event) => setQ(event.target.value)}
            className="sm:max-w-64"
          />
          <NativeSelect
            aria-label={t("log.status")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("log.allStatuses")}</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`messageStatus.${value}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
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
              icon={Inbox}
              title={t("log.none")}
              description={t("log.noneBody")}
              filtered={!!status || !!debounced}
              onClearFilters={() => {
                setStatus("")
                setQ("")
              }}
            />
          }
        />
      </CardContent>
    </Card>
  )
}
