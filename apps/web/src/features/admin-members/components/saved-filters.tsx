import * as React from "react"
import { Bookmark, ChevronDown, Globe, Lock, Save } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  type MemberFilter,
  type SavedFilterView,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useSaveFilter, useSavedFilters } from "../api"

/** JSON with sorted keys: the server stores definitions with its own key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a.localeCompare(b)
          )
        )
      : v
  )
}

function sameFilter(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b)
}

function SaveDialog({
  open,
  onOpenChange,
  initial,
  title,
  withShared,
  pending,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial: { name: string; description: string; shared: boolean }
  title: string
  withShared: boolean
  pending: boolean
  onSubmit: (value: {
    name: string
    description: string
    shared: boolean
  }) => void
}) {
  const { t } = useTranslation("admin-members")
  const [name, setName] = React.useState(initial.name)
  const [description, setDescription] = React.useState(initial.description)
  const [shared, setShared] = React.useState(initial.shared)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (name.trim())
              onSubmit({ name: name.trim(), description, shared })
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t("saved.dialogBody")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sf-name">{t("saved.name")}</Label>
            <Input
              id="sf-name"
              autoFocus
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sf-desc">{t("saved.description")}</Label>
            <Textarea
              id="sf-desc"
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          {withShared ? (
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="sf-shared">{t("saved.shared")}</Label>
                <p className="text-sm text-muted-foreground">
                  {shared ? t("saved.sharedOn") : t("saved.sharedOff")}
                </p>
              </div>
              <Switch
                id="sf-shared"
                checked={shared}
                onCheckedChange={setShared}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {t("actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Pick, save, update, rename and delete saved filters. The saved definition is
 * the complete effective filter (quick filters and builder together).
 */
export function SavedFilters({
  current,
  activeId,
  onSelect,
}: {
  current: MemberFilter | undefined
  activeId: string | undefined
  onSelect: (filter: SavedFilterView | null) => void
}) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const list = useSavedFilters()
  const { create, update, remove } = useSaveFilter()
  const [dialog, setDialog] = React.useState<"save" | "rename" | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const items = list.data ?? []
  const active = items.find((item) => item.id === activeId)
  const modified = active
    ? !sameFilter(active.definition, current ?? { and: [] })
    : false
  const personal = items.filter((item) => !item.shared)
  const shared = items.filter((item) => item.shared)

  const item = (filter: SavedFilterView) => (
    <DropdownMenuItem key={filter.id} onClick={() => onSelect(filter)}>
      {filter.shared ? <Globe /> : <Lock />}
      <span className="truncate">{filter.name}</span>
    </DropdownMenuItem>
  )

  return (
    <div className="flex flex-wrap items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" />}>
          <Bookmark data-icon="inline-start" />
          <span className="max-w-40 truncate">
            {active ? active.name : t("saved.title")}
          </span>
          <ChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-80 min-w-56 overflow-y-auto"
        >
          {items.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {t("saved.none")}
            </p>
          ) : null}
          {personal.length > 0 ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("saved.personal")}</DropdownMenuLabel>
              {personal.map(item)}
            </DropdownMenuGroup>
          ) : null}
          {personal.length > 0 && shared.length > 0 ? (
            <DropdownMenuSeparator />
          ) : null}
          {shared.length > 0 ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel>{t("saved.sharedGroup")}</DropdownMenuLabel>
              {shared.map(item)}
            </DropdownMenuGroup>
          ) : null}
          {active ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onSelect(null)}>
                {t("saved.clear")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {active ? (
        <>
          {modified ? (
            <Badge variant="outline">{t("saved.modified")}</Badge>
          ) : null}
          {active.editable ? (
            <>
              {modified ? (
                <Button
                  variant="outline"
                  disabled={update.isPending}
                  onClick={() =>
                    update.mutate(
                      { id: active.id, definition: current ?? { and: [] } },
                      { onSuccess: () => toast.success(t("saved.updated")) }
                    )
                  }
                >
                  <Save data-icon="inline-start" />
                  {t("saved.update")}
                </Button>
              ) : null}
              <Button variant="ghost" onClick={() => setDialog("rename")}>
                {t("saved.rename")}
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(true)}>
                {t("saved.delete")}
              </Button>
            </>
          ) : null}
        </>
      ) : null}

      <Button
        variant="outline"
        disabled={!current}
        onClick={() => setDialog("save")}
      >
        <Save data-icon="inline-start" />
        {t("saved.saveNew")}
      </Button>

      <SaveDialog
        key={`save-${dialog === "save"}`}
        open={dialog === "save"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={t("saved.saveTitle")}
        withShared={can(PERMISSIONS.MEMBERS_WRITE)}
        pending={create.isPending}
        initial={{ name: "", description: "", shared: false }}
        onSubmit={(value) =>
          current &&
          create.mutate(
            {
              name: value.name,
              description: value.description || null,
              definition: current,
              shared: value.shared,
            },
            {
              onSuccess: (created) => {
                toast.success(t("saved.saved"))
                setDialog(null)
                onSelect(created)
              },
            }
          )
        }
      />

      {active ? (
        <>
          <SaveDialog
            key={`rename-${dialog === "rename"}-${active.id}`}
            open={dialog === "rename"}
            onOpenChange={(open) => !open && setDialog(null)}
            title={t("saved.renameTitle")}
            withShared={false}
            pending={update.isPending}
            initial={{
              name: active.name,
              description: active.description ?? "",
              shared: active.shared,
            }}
            onSubmit={(value) =>
              update.mutate(
                {
                  id: active.id,
                  name: value.name,
                  description: value.description || null,
                },
                {
                  onSuccess: () => {
                    toast.success(t("saved.renamed"))
                    setDialog(null)
                  },
                }
              )
            }
          />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={t("saved.deleteTitle", { name: active.name })}
            description={
              active.shared
                ? t("saved.deleteSharedBody")
                : t("saved.deleteBody")
            }
            confirmLabel={t("saved.delete")}
            pending={remove.isPending}
            onConfirm={() =>
              remove.mutate(active.id, {
                onSuccess: () => {
                  toast.success(t("saved.deleted"))
                  setDeleting(false)
                  onSelect(null)
                },
              })
            }
          />
        </>
      ) : null}
    </div>
  )
}
