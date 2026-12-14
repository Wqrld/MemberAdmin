import * as React from "react"
import { Link } from "@tanstack/react-router"
import { Archive, Pencil, Plus, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useCommitteeList,
  useCommitteeMutations,
  type CommitteeItem,
} from "../api"

export function CommitteeDialog({
  committee,
  onOpenChange,
}: {
  committee: CommitteeItem | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-structure")
  const { create, update } = useCommitteeMutations()
  const [name, setName] = React.useState(committee?.name ?? "")
  const [description, setDescription] = React.useState(
    committee?.description ?? ""
  )
  const [email, setEmail] = React.useState(committee?.email ?? "")
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const body = {
      name: name.trim(),
      description: description.trim() || null,
      email: email.trim() || null,
    }
    const onSuccess = () => {
      toast.success(t(committee ? "committees.saved" : "committees.created"))
      onOpenChange(false)
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (Object.keys(server).length > 0) setErrors(server)
      else toastError(error)
    }
    if (committee)
      update.mutate({ id: committee.id, ...body }, { onSuccess, onError })
    else create.mutate(body, { onSuccess, onError })
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {t(committee ? "committees.editTitle" : "committees.newTitle")}
            </DialogTitle>
            <DialogDescription>{t("committees.formHint")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-name">{t("committees.name")}</Label>
            <Input
              id="c-name"
              autoFocus
              maxLength={150}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {errors.name ? (
              <p className="text-sm text-destructive">{errors.name}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-email">{t("committees.email")}</Label>
            <Input
              id="c-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {errors.email ? (
              <p className="text-sm text-destructive">{errors.email}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="c-desc">{t("committees.description")}</Label>
            <Textarea
              id="c-desc"
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!name.trim() || create.isPending || update.isPending}
            >
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CommitteesAdminPage() {
  const { t } = useTranslation("admin-structure")
  const [archived, setArchived] = React.useState(false)
  const list = useCommitteeList(archived)
  const { archive } = useCommitteeMutations()
  const [editing, setEditing] = React.useState<CommitteeItem | "new" | null>(
    null
  )
  const [archiving, setArchiving] = React.useState<CommitteeItem | null>(null)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("committees.title")}
        description={t("committees.subtitle")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("committees.new")}
          </Button>
        }
      />
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={archived}
          onCheckedChange={(checked) => setArchived(!!checked)}
        />
        {t("committees.showArchived")}
      </label>
      {list.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("committees.emptyTitle")}
          description={t("committees.emptyBody")}
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("committees.new")}
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {list.data.map((committee) => (
            <li
              key={committee.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to="/admin/committees/$id"
                    params={{ id: committee.id } as never}
                    className="font-medium hover:underline"
                  >
                    {committee.name}
                  </Link>
                  {committee.archivedAt ? (
                    <Badge variant="secondary">
                      {t("committees.archived")}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {[committee.email, committee.description]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Link
                  to="/admin/committees/$id"
                  params={{ id: committee.id } as never}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[0.8rem] font-medium hover:bg-muted"
                >
                  <Users className="size-3.5" />
                  {t("committees.members")}
                </Link>
                {!committee.archivedAt ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("committees.edit")}
                      onClick={() => setEditing(committee)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("committees.archive")}
                      onClick={() => setArchiving(committee)}
                    >
                      <Archive />
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing !== null ? (
        <CommitteeDialog
          key={editing === "new" ? "new" : editing.id}
          committee={editing === "new" ? null : editing}
          onOpenChange={(open) => !open && setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("committees.archiveTitle", { name: archiving?.name })}
        description={t("committees.archiveBody")}
        confirmLabel={t("committees.archive")}
        pending={archive.isPending}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success(t("committees.archivedToast"))
              setArchiving(null)
            },
          })
        }
      />
    </div>
  )
}
