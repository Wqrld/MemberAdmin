import * as React from "react"
import { Link } from "@tanstack/react-router"
import { Lock, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { createRoleSchema, type Permission } from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useFilterCount } from "@/features/admin-members/api"
import { errorMessage, fieldErrors } from "@/lib/errors"
import { useRoleList, useRoleMutations, type RoleItem } from "../api"
import { MembersOfRoleDialog } from "../components/members-of-role"
import { PERMISSION_GROUPS, permKey, roleFilter, slugify } from "../lib"

export function RolesPage() {
  const { t } = useTranslation("admin-board")
  const roles = useRoleList()
  const { remove } = useRoleMutations()
  const [editing, setEditing] = React.useState<RoleItem | "new" | null>(null)
  const [members, setMembers] = React.useState<RoleItem | null>(null)
  const [deleting, setDeleting] = React.useState<RoleItem | null>(null)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("roles.title")}
        description={t("roles.description")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("roles.add")}
          </Button>
        }
      />
      <Alert>
        <ShieldCheck />
        <AlertTitle>{t("roles.explainTitle")}</AlertTitle>
        <AlertDescription>{t("roles.explainBody")}</AlertDescription>
      </Alert>
      {roles.isError ? (
        <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />
      ) : !roles.data ? (
        <Skeleton className="h-48 w-full rounded-xl" aria-busy />
      ) : roles.data.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t("roles.none")} />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {roles.data.map((role) => (
            <li key={role.id}>
              <RoleCard
                role={role}
                onEdit={() => setEditing(role)}
                onMembers={() => setMembers(role)}
                onDelete={() => setDeleting(role)}
              />
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <RoleDialog
          key={editing === "new" ? "new" : editing.id}
          role={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {members ? (
        <MembersOfRoleDialog role={members} onClose={() => setMembers(null)} />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("roles.deleteTitle")}
        description={t("roles.deleteBody", { name: deleting?.name ?? "" })}
        confirmLabel={t("roles.delete")}
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success(t("roles.deleted"))
              setDeleting(null)
            },
          })
        }
      />
    </div>
  )
}

function RoleCard({
  role,
  onEdit,
  onMembers,
  onDelete,
}: {
  role: RoleItem
  onEdit: () => void
  onMembers: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation("admin-board")
  // Needs members:read; a roles-only manager simply sees no count.
  const count = useFilterCount(roleFilter(role.id))
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {role.name}
          {role.isSystem ? (
            <Badge variant="secondary">
              <Lock className="size-3" />
              {t("roles.system")}
            </Badge>
          ) : null}
          {role.isDefault ? (
            <Badge variant="outline">{t("roles.default")}</Badge>
          ) : null}
        </CardTitle>
        {role.description ? (
          <CardDescription>{role.description}</CardDescription>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {t("roles.permCount", { count: role.permissions.length })}
          {typeof count.data === "number"
            ? ` · ${t("roles.memberCount", { count: count.data })}`
            : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}>
            <Pencil data-icon="inline-start" />
            {t("roles.edit")}
          </Button>
          <Button size="sm" variant="outline" onClick={onMembers}>
            <Users data-icon="inline-start" />
            {t("roles.members")}
          </Button>
          <Link
            to="/admin/members"
            search={{ f: roleFilter(role.id) } as never}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {t("roles.openRegister")}
          </Link>
          {!role.isSystem ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("roles.delete")}
              onClick={onDelete}
            >
              <Trash2 />
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

function RoleDialog({
  role,
  onClose,
}: {
  role: RoleItem | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-board")
  const { user } = useSession()
  const { create, update } = useRoleMutations()
  const [name, setName] = React.useState(role?.name ?? "")
  const [key, setKey] = React.useState(role?.key ?? "")
  const [keyTouched, setKeyTouched] = React.useState(false)
  const [description, setDescription] = React.useState(role?.description ?? "")
  const [isDefault, setIsDefault] = React.useState(role?.isDefault ?? false)
  const [selected, setSelected] = React.useState<Set<Permission>>(
    new Set(role?.permissions ?? [])
  )
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const pending = create.isPending || update.isPending
  const ownRole = role
    ? user.roles.includes(role.key) || user.roles.includes(role.name)
    : false
  const losesManage =
    ownRole &&
    role?.permissions.includes("roles:manage") &&
    !selected.has("roles:manage")

  const toggle = (permission: Permission, on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous)
      if (on) next.add(permission)
      else next.delete(permission)
      return next
    })

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const payload = {
      key: role ? role.key : key,
      name,
      description: description.trim() || null,
      permissions: [...selected],
      isDefault,
    }
    const parsed = createRoleSchema.safeParse(payload)
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const issue of parsed.error.issues)
        next[String(issue.path[0])] =
          issue.path[0] === "key"
            ? t("roles.errors.key")
            : t("roles.errors.name")
      setErrors(next)
      return
    }
    setErrors({})
    const done = () => {
      toast.success(t("roles.saved"))
      onClose()
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (server.key || server.name)
        setErrors({
          ...(server.key ? { key: server.key } : {}),
          ...(server.name ? { name: server.name } : {}),
        })
      else toast.error(errorMessage(error))
    }
    if (role) {
      const { key: _key, ...body } = parsed.data
      void _key
      update.mutate({ id: role.id, ...body }, { onSuccess: done, onError })
    } else create.mutate(parsed.data, { onSuccess: done, onError })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {role
              ? t("roles.editTitle", { name: role.name })
              : t("roles.addTitle")}
          </DialogTitle>
          <DialogDescription>
            {role?.isSystem ? t("roles.systemHint") : t("roles.formHint")}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="role-name">{t("roles.name")}</FieldLabel>
              <Input
                id="role-name"
                value={name}
                maxLength={100}
                aria-invalid={!!errors.name}
                onChange={(event) => {
                  setName(event.target.value)
                  if (!role && !keyTouched) setKey(slugify(event.target.value))
                }}
              />
              <FieldError>{errors.name}</FieldError>
            </Field>
            {!role ? (
              <Field data-invalid={!!errors.key}>
                <FieldLabel htmlFor="role-key">{t("roles.key")}</FieldLabel>
                <Input
                  id="role-key"
                  value={key}
                  maxLength={40}
                  aria-invalid={!!errors.key}
                  className="font-mono"
                  onChange={(event) => {
                    setKeyTouched(true)
                    setKey(event.target.value)
                  }}
                />
                <FieldDescription>{t("roles.keyHint")}</FieldDescription>
                <FieldError>{errors.key}</FieldError>
              </Field>
            ) : null}
          </div>
          <Field>
            <FieldLabel htmlFor="role-desc">
              {t("roles.descriptionLabel")}
            </FieldLabel>
            <Textarea
              id="role-desc"
              rows={2}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field orientation="horizontal">
            <Switch
              id="role-default"
              checked={isDefault}
              onCheckedChange={setIsDefault}
            />
            <div className="flex flex-col gap-0.5">
              <FieldLabel htmlFor="role-default">
                {t("roles.isDefault")}
              </FieldLabel>
              <FieldDescription>{t("roles.isDefaultHint")}</FieldDescription>
            </div>
          </Field>

          <fieldset className="flex flex-col gap-4">
            <legend className="mb-1 font-medium">
              {t("roles.permissions")}
            </legend>
            {PERMISSION_GROUPS.map((group) => (
              <div
                key={group.key}
                className="flex flex-col gap-2 rounded-lg border p-3"
              >
                <p className="text-sm font-medium">
                  {t(`roles.groups.${group.key}`)}
                </p>
                {group.permissions.map((permission) => {
                  const id = `perm-${permKey(permission)}`
                  return (
                    <div key={permission} className="flex items-start gap-3">
                      <Checkbox
                        id={id}
                        checked={selected.has(permission)}
                        onCheckedChange={(checked) =>
                          toggle(permission, checked === true)
                        }
                        className="mt-0.5"
                      />
                      <label
                        htmlFor={id}
                        className="flex min-w-0 flex-col gap-0.5"
                      >
                        <span className="text-sm font-medium">
                          {t(`perm.${permKey(permission)}.name`)}
                          <code className="ml-2 text-xs font-normal text-muted-foreground">
                            {permission}
                          </code>
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {t(`perm.${permKey(permission)}.hint`)}
                        </span>
                      </label>
                    </div>
                  )
                })}
              </div>
            ))}
          </fieldset>
          {losesManage ? (
            <Alert variant="destructive">
              <AlertTitle>{t("roles.lockoutTitle")}</AlertTitle>
              <AlertDescription>{t("roles.lockoutBody")}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
