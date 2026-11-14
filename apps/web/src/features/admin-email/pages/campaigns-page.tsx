import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Megaphone, Plus, Trash2, UserPlus, ShieldBan } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { addSuppressionSchema } from "@memberadmin/contracts"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { PageHeader } from "@/components/page-header"
import { ResponsiveList } from "@/components/data-table"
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { fmtDateTime } from "@/features/admin-members/lib"
import { errorMessage } from "@/lib/errors"
import {
  CAMPAIGN_STATUSES,
  useCampaigns,
  useSuppressionMutations,
  useSuppressions,
  type Campaign,
  type CampaignStatus,
  type Suppression,
} from "../api"
import { statusVariant } from "../lib"

type Tab = "campaigns" | "suppressions"

export function CampaignsPage() {
  const { t } = useTranslation("admin-email")
  const search = useSearch({ strict: false }) as { tab?: Tab }
  const navigate = useNavigate()
  const tab: Tab = search.tab === "suppressions" ? "suppressions" : "campaigns"

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("list.title")}
        description={t("list.description")}
        actions={
          <ButtonLink to={"/admin/campaigns/new" as never}>
            <Plus data-icon="inline-start" />
            {t("list.new")}
          </ButtonLink>
        }
      />
      <nav aria-label={t("tabs.label")} className="-mx-4 overflow-x-auto px-4">
        <ul className="flex w-max gap-1 border-b">
          {(["campaigns", "suppressions"] as const).map((key) => (
            <li key={key}>
              <button
                type="button"
                aria-current={tab === key ? "page" : undefined}
                onClick={() =>
                  void navigate({
                    to: "/admin/campaigns",
                    search: {
                      tab: key === "campaigns" ? undefined : key,
                    } as never,
                  })
                }
                className={
                  "inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium transition-colors " +
                  (tab === key
                    ? "border-[var(--brand-solid)] text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground")
                }
              >
                {t(`tabs.${key}`)}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {tab === "campaigns" ? <CampaignList /> : <SuppressionList />}
    </div>
  )
}

function CampaignList() {
  const { t } = useTranslation("admin-email")
  const navigate = useNavigate()
  const [status, setStatus] = React.useState<CampaignStatus | "">("")
  const query = useCampaigns(status || undefined)
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []

  const columns: ColumnDef<Campaign, unknown>[] = [
    {
      id: "subject",
      header: t("list.subject"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <span className="font-medium">{row.original.subject}</span>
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
      id: "recipients",
      header: t("list.recipients"),
      meta: { className: "text-right tabular-nums" },
      cell: ({ row }) =>
        row.original.status === "SENT" || row.original.status === "SENDING"
          ? row.original.recipientCount
          : "—",
    },
    {
      id: "when",
      header: t("list.when"),
      cell: ({ row }) =>
        fmtDateTime(
          row.original.sentAt ??
            row.original.scheduledAt ??
            row.original.createdAt
        ),
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="max-w-56">
        <NativeSelect
          aria-label={t("list.status")}
          value={status}
          onChange={(event) =>
            setStatus(event.target.value as CampaignStatus | "")
          }
        >
          <option value="">{t("list.allStatuses")}</option>
          {CAMPAIGN_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`status.${value}`)}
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
        onRowClick={(row) =>
          void navigate({
            to: "/admin/campaigns/$id" as never,
            params: { id: row.id } as never,
          })
        }
        empty={
          <EmptyState
            icon={Megaphone}
            title={t("list.none")}
            description={t("list.noneBody")}
            filtered={!!status}
            onClearFilters={() => setStatus("")}
            action={
              <ButtonLink to={"/admin/campaigns/new" as never}>
                <Plus data-icon="inline-start" />
                {t("list.new")}
              </ButtonLink>
            }
          />
        }
      />
    </div>
  )
}

const REASONS = ["UNSUBSCRIBED", "BOUNCED", "COMPLAINED", "MANUAL"] as const

function SuppressionList() {
  const { t } = useTranslation("admin-email")
  const [reason, setReason] = React.useState("")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const query = useSuppressions({
    ...(reason ? { reason } : {}),
    ...(debounced ? { q: debounced } : {}),
  })
  const { remove } = useSuppressionMutations()
  const [adding, setAdding] = React.useState(false)
  const [removing, setRemoving] = React.useState<Suppression | null>(null)
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []

  const columns: ColumnDef<Suppression, unknown>[] = [
    {
      id: "email",
      header: t("suppressions.email"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <span className="font-medium">{row.original.email}</span>
      ),
    },
    {
      id: "reason",
      header: t("suppressions.reason"),
      cell: ({ row }) => (
        <Badge
          variant={row.original.reason === "MANUAL" ? "outline" : "secondary"}
        >
          {t(`suppressions.reasons.${row.original.reason}`)}
        </Badge>
      ),
    },
    {
      id: "detail",
      header: t("suppressions.detail"),
      meta: { mobile: "hidden" },
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.detail ?? row.original.source ?? "—"}
        </span>
      ),
    },
    {
      id: "added",
      header: t("suppressions.added"),
      cell: ({ row }) => fmtDateTime(row.original.createdAt),
    },
    {
      id: "actions",
      header: "",
      meta: { className: "w-12" },
      cell: ({ row }) => (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("suppressions.remove")}
          onClick={(event) => {
            event.stopPropagation()
            setRemoving(row.original)
          }}
        >
          <Trash2 />
        </Button>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t("suppressions.intro")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          value={q}
          placeholder={t("suppressions.search")}
          aria-label={t("suppressions.search")}
          className="h-9 max-w-64"
          onChange={(event) => setQ(event.target.value)}
        />
        <div className="w-48">
          <NativeSelect
            aria-label={t("suppressions.reason")}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          >
            <option value="">{t("suppressions.allReasons")}</option>
            {REASONS.map((value) => (
              <option key={value} value={value}>
                {t(`suppressions.reasons.${value}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button className="ml-auto" onClick={() => setAdding(true)}>
          <UserPlus data-icon="inline-start" />
          {t("suppressions.add")}
        </Button>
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
            icon={ShieldBan}
            title={t("suppressions.none")}
            description={t("suppressions.noneBody")}
            filtered={!!reason || !!debounced}
            onClearFilters={() => {
              setReason("")
              setQ("")
            }}
          />
        }
      />
      {adding ? (
        <AddSuppressionDialog onClose={() => setAdding(false)} />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("suppressions.removeTitle")}
        description={t("suppressions.removeBody", {
          email: removing?.email ?? "",
        })}
        confirmLabel={t("suppressions.remove")}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: () => {
              toast.success(t("suppressions.removed"))
              setRemoving(null)
            },
          })
        }
      />
    </div>
  )
}

function AddSuppressionDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("admin-email")
  const { add } = useSuppressionMutations()
  const [email, setEmail] = React.useState("")
  const [detail, setDetail] = React.useState("")
  const [error, setError] = React.useState<string>()

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const parsed = addSuppressionSchema.safeParse({
      email,
      ...(detail.trim() ? { detail: detail.trim() } : {}),
    })
    if (!parsed.success) {
      setError(t("suppressions.invalidEmail"))
      return
    }
    add.mutate(parsed.data, {
      onSuccess: () => {
        toast.success(t("suppressions.added_toast"))
        onClose()
      },
      onError: (e) => setError(errorMessage(e)),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("suppressions.addTitle")}</DialogTitle>
          <DialogDescription>{t("suppressions.addBody")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="s-email">{t("suppressions.email")}</FieldLabel>
            <Input
              id="s-email"
              type="email"
              autoFocus
              value={email}
              aria-invalid={!!error}
              onChange={(event) => setEmail(event.target.value)}
            />
            <FieldError>{error}</FieldError>
          </Field>
          <Field>
            <FieldLabel htmlFor="s-detail">{t("suppressions.note")}</FieldLabel>
            <Input
              id="s-detail"
              maxLength={500}
              value={detail}
              onChange={(event) => setDetail(event.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("suppressions.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
