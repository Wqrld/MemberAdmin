import * as React from "react"
import { Handshake, Pencil, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { SponsorView } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { SponsorTile } from "@/components/sponsor-tile"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { fmtDate } from "@/features/admin-members/lib"
import { toastError } from "@/lib/errors"
import { useSponsorMutations, useSponsors } from "../api"
import { SponsorSheet } from "../components/sponsor-sheet"
import { orderFromWeight, sponsorState, type SponsorState } from "../lib"

const STATE_VARIANT: Record<SponsorState, "default" | "secondary" | "outline"> =
  {
    active: "default",
    scheduled: "outline",
    ended: "secondary",
  }

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

function SponsorRow({
  sponsor,
  onEdit,
  onDelete,
}: {
  sponsor: SponsorView
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation("admin-sponsors")
  const state = sponsorState(sponsor)
  const order = orderFromWeight(sponsor.weight)

  const period =
    sponsor.startsAt || sponsor.endsAt
      ? t("list.period", {
          from: sponsor.startsAt
            ? fmtDate(sponsor.startsAt)
            : t("list.noStart"),
          until: sponsor.endsAt ? fmtDate(sponsor.endsAt) : t("list.noEnd"),
        })
      : t("list.always")

  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center">
      <div className="shrink-0">
        <SponsorTile
          preview
          sponsor={{
            name: sponsor.name,
            imageUrl: sponsor.imageUrl,
            targetUrl: null,
          }}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate font-medium">{sponsor.name}</h2>
          <Badge variant={STATE_VARIANT[state]}>{t(`state.${state}`)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {t(`placements.${sponsor.placement}.name`)}
          {" · "}
          {order === "custom"
            ? t("form.order.custom", { weight: sponsor.weight })
            : t(`form.order.${order}`)}
        </p>
        <p className="text-sm text-muted-foreground">{period}</p>
        {sponsor.targetUrl ? (
          <p className="truncate text-sm text-muted-foreground">
            {hostOf(sponsor.targetUrl)}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2 sm:flex-col md:flex-row">
        <Button
          variant="outline"
          onClick={onEdit}
          className="flex-1 sm:flex-none"
        >
          <Pencil data-icon="inline-start" />
          {t("list.edit")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("list.delete", { name: sponsor.name })}
          onClick={onDelete}
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  )
}

export function SponsorsPage() {
  const { t } = useTranslation("admin-sponsors")
  const sponsors = useSponsors()
  const { remove } = useSponsorMutations()
  // `undefined` = closed, `null` = creating, otherwise editing that sponsor.
  const [editing, setEditing] = React.useState<SponsorView | null | undefined>()
  const [deleting, setDeleting] = React.useState<SponsorView | null>(null)

  const add = (
    <Button onClick={() => setEditing(null)}>
      <Plus data-icon="inline-start" />
      {t("add")}
    </Button>
  )

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={sponsors.data && sponsors.data.length > 0 ? add : undefined}
      />

      {sponsors.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : sponsors.isError ? (
        <ErrorState
          error={sponsors.error}
          description={t("loadError")}
          onRetry={() => void sponsors.refetch()}
        />
      ) : sponsors.data.length === 0 ? (
        <EmptyState
          icon={Handshake}
          title={t("empty.title")}
          description={t("empty.body")}
          action={add}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {sponsors.data.map((sponsor) => (
            <SponsorRow
              key={sponsor.id}
              sponsor={sponsor}
              onEdit={() => setEditing(sponsor)}
              onDelete={() => setDeleting(sponsor)}
            />
          ))}
        </ul>
      )}

      <SponsorSheet
        open={editing !== undefined}
        sponsor={editing ?? null}
        onOpenChange={(open) => !open && setEditing(undefined)}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("delete.title", { name: deleting?.name })}
        description={t("delete.body")}
        confirmLabel={t("delete.confirm")}
        pending={remove.isPending}
        onConfirm={() => {
          if (!deleting) return
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(t("deleted"))
              setDeleting(null)
            },
            onError: (error) => {
              toastError(error)
              setDeleting(null)
            },
          })
        }}
      />
    </div>
  )
}
