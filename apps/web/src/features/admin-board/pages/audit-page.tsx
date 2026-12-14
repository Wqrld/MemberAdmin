import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { ScrollText } from "lucide-react"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import type { AuditEntry } from "@memberadmin/contracts"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { ResponsiveList } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { fmtDateTime } from "@/features/admin-members/lib"
import { auditActionLabel } from "@/lib/audit-labels"
import { NativeSelect } from "@/components/ui/native-select"
import { useAudit, type AuditFilters } from "../api"
import { auditActorLabel, diffRows } from "../lib"

const KEYS = [
  "action",
  "entityType",
  "entityId",
  "actorId",
  "from",
  "to",
] as const

/** "TicketOrder" -> "Kaartjesbestelling"; types without a label stay as written. */
const entityTypeLabel = (t: TFunction, type: string): string =>
  t(`audit.entityTypes.${type}`, { defaultValue: type })

export function AuditPage() {
  const { t } = useTranslation(["admin-board", "admin-settings"])
  const filters = useSearch({ strict: false }) as AuditFilters
  const navigate = useNavigate()
  const query = useAudit(filters)
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []
  const [open, setOpen] = React.useState<AuditEntry | null>(null)
  const active = KEYS.filter((key) => filters[key])

  const setFilter = (patch: Partial<AuditFilters>) =>
    void navigate({
      to: "/admin/audit",
      search: ((prev: AuditFilters) => ({ ...prev, ...patch })) as never,
      replace: true,
    })

  const chip = (
    key: keyof AuditFilters,
    value: string | null,
    label?: string
  ) =>
    value ? (
      <span
        role="button"
        tabIndex={0}
        className="cursor-pointer underline-offset-2 hover:underline"
        title={t("audit.filterBy")}
        onClick={(event) => {
          event.stopPropagation()
          setFilter({ [key]: value })
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.stopPropagation()
            setFilter({ [key]: value })
          }
        }}
      >
        {label ?? value}
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    )

  const columns: ColumnDef<AuditEntry, unknown>[] = [
    {
      id: "when",
      header: t("audit.when"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <span className="tabular-nums">
          {fmtDateTime(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: "actor",
      header: t("audit.actor"),
      cell: ({ row }) =>
        chip(
          "actorId",
          row.original.actorId,
          row.original.actorLabel
            ? auditActorLabel(t, row.original.actorLabel)
            : t(`audit.actorTypes.${row.original.actorType}`, {
                defaultValue: row.original.actorType,
              })
        ),
    },
    {
      id: "action",
      header: t("audit.action"),
      cell: ({ row }) => (
        <Badge variant="secondary" title={row.original.action}>
          {chip(
            "action",
            row.original.action,
            auditActionLabel(t, row.original.action)
          )}
        </Badge>
      ),
    },
    {
      id: "entity",
      header: t("audit.entity"),
      cell: ({ row }) => (
        <span>
          {chip(
            "entityType",
            row.original.entityType,
            entityTypeLabel(t, row.original.entityType)
          )}
          {row.original.entityId ? (
            <span className="ml-1 font-mono text-xs">
              {chip(
                "entityId",
                row.original.entityId,
                row.original.entityId.slice(0, 8)
              )}
            </span>
          ) : null}
        </span>
      ),
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("audit.title")}
        description={t("audit.description")}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextFilter
          key={`a-${filters.action ?? ""}`}
          id="f-action"
          label={t("audit.action")}
          value={filters.action ?? ""}
          placeholder="member.updated"
          onCommit={(v) => setFilter({ action: v || (undefined as never) })}
        />
        <Field>
          <FieldLabel htmlFor="f-type">{t("audit.entityType")}</FieldLabel>
          <NativeSelect
            id="f-type"
            className="w-full"
            value={filters.entityType ?? ""}
            onChange={(e) =>
              setFilter({ entityType: e.target.value || (undefined as never) })
            }
          >
            <option value="">{t("audit.allEntityTypes")}</option>
            {entityTypeOptions(t, filters.entityType).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="f-from">{t("audit.from")}</FieldLabel>
          <Input
            id="f-from"
            type="date"
            value={filters.from?.slice(0, 10) ?? ""}
            onChange={(e) =>
              setFilter({
                from: e.target.value
                  ? new Date(`${e.target.value}T00:00:00`).toISOString()
                  : (undefined as never),
              })
            }
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="f-to">{t("audit.to")}</FieldLabel>
          <Input
            id="f-to"
            type="date"
            value={filters.to ? filters.to.slice(0, 10) : ""}
            onChange={(e) =>
              setFilter({
                to: e.target.value
                  ? new Date(`${e.target.value}T23:59:59`).toISOString()
                  : (undefined as never),
              })
            }
          />
        </Field>
      </div>
      {active.some((key) => key === "entityId" || key === "actorId") ? (
        <div className="flex flex-wrap items-center gap-2">
          {(["entityId", "actorId"] as const)
            .filter((key) => filters[key])
            .map((key) => (
              <Badge key={key} variant="outline" className="gap-2 font-mono">
                {t(`audit.${key}`)}: {filters[key]?.slice(0, 8)}
                <button
                  type="button"
                  aria-label={t("audit.clearFilter")}
                  onClick={() => setFilter({ [key]: undefined as never })}
                >
                  ×
                </button>
              </Badge>
            ))}
        </div>
      ) : null}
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
        onRowClick={setOpen}
        empty={
          <EmptyState
            icon={ScrollText}
            title={t("audit.none")}
            description={t("audit.noneBody")}
            filtered={active.length > 0}
            onClearFilters={() =>
              void navigate({ to: "/admin/audit", search: {} as never })
            }
          />
        }
      />
      <Sheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
      >
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          {open ? <AuditDetail entry={open} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}

/** Commits on Enter or blur; `key` on the caller resets it when the URL changes elsewhere. */
function TextFilter({
  id,
  label,
  value,
  placeholder,
  onCommit,
}: {
  id: string
  label: string
  value: string
  placeholder: string
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = React.useState(value)
  const commit = () => draft.trim() !== value && onCommit(draft.trim())
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </Field>
  )
}

/** Labelled types in label order; a type from the URL without a label is kept so the select shows it. */
function entityTypeOptions(
  t: TFunction,
  current: string | undefined
): [string, string][] {
  const labels = t("audit.entityTypes", { returnObjects: true }) as Record<
    string,
    string
  >
  const options = Object.entries(labels).sort((a, b) =>
    a[1].localeCompare(b[1])
  )
  if (current && !(current in labels)) options.push([current, current])
  return options
}

function AuditDetail({ entry }: { entry: AuditEntry }) {
  const { t } = useTranslation(["admin-board", "admin-settings"])
  const changes = diffRows(entry.before, entry.after)
  return (
    <>
      <SheetHeader>
        <SheetTitle className="text-base">
          {auditActionLabel(t, entry.action)}
        </SheetTitle>
        <SheetDescription>
          {fmtDateTime(entry.createdAt)} ·{" "}
          {entry.actorLabel
            ? auditActorLabel(t, entry.actorLabel)
            : entry.actorType}
          {entry.ipAddress ? ` · ${entry.ipAddress}` : ""}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-4 px-4 pb-6 text-sm">
        <p>
          {entityTypeLabel(t, entry.entityType)}
          {entry.entityId ? (
            <code className="ml-2 text-xs">{entry.entityId}</code>
          ) : null}
        </p>
        <p className="text-xs text-muted-foreground">
          {t("audit.actionCode")}: <code>{entry.action}</code>
        </p>
        {changes.length === 0 ? (
          <p className="text-muted-foreground">{t("audit.noDetails")}</p>
        ) : (
          <dl className="flex flex-col gap-2">
            {changes.map((change) => (
              <div key={change.field} className="rounded-lg border p-2">
                <dt className="font-mono text-xs text-muted-foreground">
                  {change.field}
                </dt>
                <dd className="mt-1 grid gap-1">
                  {change.before !== undefined ? (
                    <span className="break-words text-destructive line-through decoration-1">
                      {change.before}
                    </span>
                  ) : null}
                  {change.after !== undefined ? (
                    <span className="break-words">{change.after}</span>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => void navigator.clipboard?.writeText(entry.id)}
        >
          {t("audit.copyId")}
        </Button>
      </div>
    </>
  )
}
