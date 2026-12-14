import * as React from "react"
import { Pencil, Plus, Tags, Trash2, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Link } from "@tanstack/react-router"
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
import { NativeSelect } from "@/components/ui/native-select"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { fmtDate, todayInput } from "@/features/admin-members/lib"
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useGroupList,
  useGroupMemberMutations,
  useGroupMembers,
  useGroupMutations,
  type GroupItem,
} from "../api"

function GroupDialog({
  group,
  open,
  onOpenChange,
}: {
  group: GroupItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-structure")
  const { create, update } = useGroupMutations()
  const [name, setName] = React.useState(group?.name ?? "")
  const [kind, setKind] = React.useState<"GROUP" | "TAG">(group?.kind ?? "TAG")
  const [color, setColor] = React.useState(group?.color ?? "")
  const [description, setDescription] = React.useState(group?.description ?? "")
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const pending = create.isPending || update.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const body = {
      name: name.trim(),
      kind,
      color: color || null,
      description: description.trim() || null,
    }
    const onSuccess = () => {
      toast.success(t(group ? "groups.saved" : "groups.created"))
      onOpenChange(false)
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (Object.keys(server).length > 0) setErrors(server)
      else toastError(error)
    }
    if (group) update.mutate({ id: group.id, ...body }, { onSuccess, onError })
    else create.mutate(body, { onSuccess, onError })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {t(group ? "groups.editTitle" : "groups.newTitle")}
            </DialogTitle>
            <DialogDescription>{t("groups.kindHelp")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="g-name">{t("groups.name")}</Label>
            <Input
              id="g-name"
              autoFocus
              maxLength={100}
              value={name}
              aria-invalid={!!errors.name}
              onChange={(event) => setName(event.target.value)}
            />
            {errors.name ? (
              <p className="text-sm text-destructive">{errors.name}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="g-kind">{t("groups.kind")}</Label>
            <NativeSelect
              id="g-kind"
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as "GROUP" | "TAG")
              }
            >
              <option value="GROUP">{t("groups.kinds.GROUP")}</option>
              <option value="TAG">{t("groups.kinds.TAG")}</option>
            </NativeSelect>
            <p className="text-sm text-muted-foreground">
              {t(`groups.kindHint.${kind}`)}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="g-color">{t("groups.color")}</Label>
            <div className="flex items-center gap-2">
              <input
                id="g-color"
                type="color"
                className="h-9 w-14 rounded-md border bg-transparent p-1"
                value={color || "#64748b"}
                onChange={(event) => setColor(event.target.value)}
              />
              {color ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setColor("")}
                >
                  {t("groups.noColor")}
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">
                  {t("groups.noColorSet")}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="g-desc">{t("groups.description")}</Label>
            <Textarea
              id="g-desc"
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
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
            <Button type="submit" disabled={pending || !name.trim()}>
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function GroupMembersSheet({
  group,
  onClose,
}: {
  group: GroupItem | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-structure")
  const [includeEnded, setIncludeEnded] = React.useState(false)
  const members = useGroupMembers(group?.id, includeEnded)
  const m = useGroupMemberMutations(group?.id ?? "")
  const [picking, setPicking] = React.useState(false)
  const [ending, setEnding] = React.useState<{
    id: string
    name: string
  } | null>(null)
  const [endDate, setEndDate] = React.useState(todayInput())
  const [removing, setRemoving] = React.useState<{
    id: string
    name: string
  } | null>(null)
  const [startedAt, setStartedAt] = React.useState(todayInput())
  const [endedAt, setEndedAt] = React.useState("")
  const rows = members.data?.pages.flatMap((page) => page.items) ?? []
  const existing = new Set(
    rows.filter((row) => !row.endedAt).map((row) => row.memberId)
  )

  return (
    <Sheet open={group !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t("members.title", { name: group?.name })}</SheetTitle>
          <SheetDescription>{t("members.body")}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-3 px-4 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={includeEnded}
                onCheckedChange={(checked) => setIncludeEnded(!!checked)}
              />
              {t("members.includeEnded")}
            </label>
            <Button onClick={() => setPicking(true)}>
              <Plus data-icon="inline-start" />
              {t("members.add")}
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="gm-start">{t("members.startedAt")}</Label>
              <Input
                id="gm-start"
                type="date"
                value={startedAt}
                onChange={(e) => setStartedAt(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="gm-end">{t("members.endedAt")}</Label>
              <Input
                id="gm-end"
                type="date"
                value={endedAt}
                onChange={(e) => setEndedAt(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("members.datesHint")}
          </p>

          {members.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : members.isError ? (
            <ErrorState
              error={members.error}
              onRetry={() => void members.refetch()}
            />
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("members.none")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li
                  key={`${row.memberId}-${row.startedAt}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div className="min-w-0">
                    <Link
                      to="/admin/members/$id"
                      params={{ id: row.memberId } as never}
                      className="font-medium hover:underline"
                    >
                      {row.displayName}
                    </Link>
                    <p className="text-sm text-muted-foreground">
                      {fmtDate(row.startedAt)} –{" "}
                      {row.endedAt
                        ? fmtDate(row.endedAt)
                        : t("members.present")}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {!row.endedAt ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEnding({ id: row.memberId, name: row.displayName })
                          setEndDate(todayInput())
                        }}
                      >
                        {t("members.end")}
                      </Button>
                    ) : (
                      <Badge variant="secondary">{t("members.ended")}</Badge>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("members.remove")}
                      onClick={() =>
                        setRemoving({ id: row.memberId, name: row.displayName })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {members.hasNextPage ? (
            <Button
              variant="outline"
              disabled={members.isFetchingNextPage}
              onClick={() => void members.fetchNextPage()}
            >
              {t("loadMore")}
            </Button>
          ) : null}
        </div>

        <MemberPickerDialog
          open={picking}
          onOpenChange={setPicking}
          title={t("members.add")}
          description={t("members.addBody", { name: group?.name })}
          existing={existing}
          pending={m.add.isPending}
          onPick={(member) =>
            m.add.mutate(
              {
                memberId: member.id,
                ...(startedAt ? { startedAt } : {}),
                endedAt: endedAt || null,
              },
              {
                onSuccess: () => {
                  toast.success(
                    t("members.added", { name: member.displayName })
                  )
                  setPicking(false)
                },
              }
            )
          }
        />

        <Dialog
          open={ending !== null}
          onOpenChange={(open) => !open && setEnding(null)}
        >
          <DialogContent className="sm:max-w-sm">
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                if (!ending) return
                m.end.mutate(
                  { memberId: ending.id, endedAt: endDate },
                  {
                    onSuccess: () => {
                      toast.success(t("members.endedToast"))
                      setEnding(null)
                    },
                  }
                )
              }}
            >
              <DialogHeader>
                <DialogTitle>
                  {t("members.endTitle", { name: ending?.name })}
                </DialogTitle>
                <DialogDescription>{t("members.endBody")}</DialogDescription>
              </DialogHeader>
              <Input
                type="date"
                aria-label={t("members.endedAt")}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEnding(null)}
                >
                  {t("cancel")}
                </Button>
                <Button type="submit" disabled={!endDate || m.end.isPending}>
                  {t("members.end")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(open) => !open && setRemoving(null)}
          title={t("members.removeTitle", { name: removing?.name })}
          description={t("members.removeBody")}
          confirmLabel={t("members.remove")}
          pending={m.remove.isPending}
          onConfirm={() =>
            removing &&
            m.remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })
          }
        />
      </SheetContent>
    </Sheet>
  )
}

export function GroupsPage() {
  const { t } = useTranslation("admin-structure")
  const list = useGroupList()
  const { remove } = useGroupMutations()
  const [editing, setEditing] = React.useState<GroupItem | "new" | null>(null)
  const [deleting, setDeleting] = React.useState<GroupItem | null>(null)
  const [managing, setManaging] = React.useState<GroupItem | null>(null)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("groups.title")}
        description={t("groups.subtitle")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("groups.new")}
          </Button>
        }
      />
      {list.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon={Tags}
          title={t("groups.emptyTitle")}
          description={t("groups.emptyBody")}
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("groups.new")}
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {list.data.map((group) => (
            <li
              key={group.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden
                  className="mt-1.5 size-3 shrink-0 rounded-full border"
                  style={
                    group.color ? { backgroundColor: group.color } : undefined
                  }
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{group.name}</span>
                    <Badge variant="outline">
                      {t(`groups.kinds.${group.kind}`)}
                    </Badge>
                  </div>
                  {group.description ? (
                    <p className="text-sm text-muted-foreground">
                      {group.description}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setManaging(group)}
                >
                  <Users data-icon="inline-start" />
                  {t("groups.members")}
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("groups.edit")}
                  onClick={() => setEditing(group)}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t("groups.delete")}
                  onClick={() => setDeleting(group)}
                >
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing !== null ? (
        <GroupDialog
          key={editing === "new" ? "new" : editing.id}
          group={editing === "new" ? null : editing}
          open
          onOpenChange={(open) => !open && setEditing(null)}
        />
      ) : null}
      <GroupMembersSheet
        key={managing?.id ?? "none"}
        group={managing}
        onClose={() => setManaging(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("groups.deleteTitle", { name: deleting?.name })}
        description={t("groups.deleteBody")}
        confirmLabel={t("groups.delete")}
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(t("groups.deleted"))
              setDeleting(null)
            },
          })
        }
      />
    </div>
  )
}
