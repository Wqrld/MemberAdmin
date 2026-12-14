import * as React from "react"
import { useNavigate, useSearch } from "@tanstack/react-router"
import type { ColumnDef } from "@tanstack/react-table"
import { Ban, Check, MailPlus, Repeat, UserCog, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { createInviteSchema } from "@memberadmin/contracts"
import type { HandoverView, InviteView } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { ResponsiveList } from "@/components/data-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { fmtDate, fmtDateTime } from "@/features/admin-members/lib"
import { errorMessage } from "@/lib/errors"
import {
  useHandoverMutations,
  useHandovers,
  useInviteMutations,
  useInvites,
  useRoleList,
  type RoleItem,
} from "../api"
import { HandoverWizard } from "../components/handover-wizard"
import { RoleChecks } from "../components/role-checks"

type Tab = "handover" | "invites"
const STATUSES = ["PENDING", "ACCEPTED", "REVOKED", "EXPIRED"] as const

export function BoardPage() {
  const { t } = useTranslation("admin-board")
  const search = useSearch({ strict: false }) as { tab?: Tab }
  const navigate = useNavigate()
  const tab: Tab = search.tab === "invites" ? "invites" : "handover"
  const roles = useRoleList()

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("board.title")}
        description={t("board.description")}
      />
      <nav
        aria-label={t("board.tabs.label")}
        className="-mx-4 overflow-x-auto px-4"
      >
        <ul className="flex w-max gap-1 border-b">
          {(["handover", "invites"] as const).map((key) => (
            <li key={key}>
              <button
                type="button"
                aria-current={tab === key ? "page" : undefined}
                onClick={() =>
                  void navigate({
                    to: "/admin/settings/board",
                    search: {
                      tab: key === "handover" ? undefined : key,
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
                {t(`board.tabs.${key}`)}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {roles.isError ? (
        <ErrorState error={roles.error} onRetry={() => void roles.refetch()} />
      ) : !roles.data ? (
        <Skeleton className="h-40 w-full rounded-xl" aria-busy />
      ) : tab === "handover" ? (
        <HandoverTab roles={roles.data} />
      ) : (
        <InvitesTab roles={roles.data} />
      )}
    </div>
  )
}

function inviteVariant(
  status: string
): "default" | "secondary" | "destructive" | "outline" {
  if (status === "ACCEPTED") return "default"
  if (status === "PENDING") return "secondary"
  if (status === "REVOKED") return "destructive"
  return "outline"
}

// --- Invites ----------------------------------------------------------------------

function InvitesTab({ roles }: { roles: RoleItem[] }) {
  const { t } = useTranslation("admin-board")
  const [status, setStatus] = React.useState("")
  const query = useInvites(status || undefined)
  const { revoke } = useInviteMutations()
  const [adding, setAdding] = React.useState(false)
  const [revoking, setRevoking] = React.useState<InviteView | null>(null)
  const rows = query.data?.pages.flatMap((page) => page.items) ?? []

  const columns: ColumnDef<InviteView, unknown>[] = [
    {
      id: "email",
      header: t("invites.email"),
      meta: { mobile: "title" },
      cell: ({ row }) => (
        <div>
          <div className="font-medium">{row.original.email}</div>
          {row.original.firstName || row.original.lastName ? (
            <div className="text-xs text-muted-foreground">
              {[row.original.firstName, row.original.lastName]
                .filter(Boolean)
                .join(" ")}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      id: "roles",
      header: t("invites.roles"),
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {row.original.roleNames.map((name) => (
            <Badge key={name} variant="outline">
              {name}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      id: "status",
      header: t("invites.status"),
      cell: ({ row }) => (
        <Badge variant={inviteVariant(row.original.status)}>
          {t(`invites.statuses.${row.original.status}`)}
        </Badge>
      ),
    },
    {
      id: "expires",
      header: t("invites.expires"),
      cell: ({ row }) =>
        row.original.acceptedAt
          ? t("invites.acceptedOn", { date: fmtDate(row.original.acceptedAt) })
          : fmtDate(row.original.expiresAt),
    },
    {
      id: "actions",
      header: "",
      meta: { className: "w-12" },
      cell: ({ row }) =>
        row.original.status === "PENDING" ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("invites.revoke")}
            onClick={() => setRevoking(row.original)}
          >
            <Ban />
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-48">
          <NativeSelect
            aria-label={t("invites.status")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t("invites.allStatuses")}</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`invites.statuses.${value}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button className="ml-auto" onClick={() => setAdding(true)}>
          <MailPlus data-icon="inline-start" />
          {t("invites.add")}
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
            icon={UserCog}
            title={t("invites.none")}
            description={t("invites.noneBody")}
            filtered={!!status}
            onClearFilters={() => setStatus("")}
            action={
              <Button onClick={() => setAdding(true)}>
                <MailPlus data-icon="inline-start" />
                {t("invites.add")}
              </Button>
            }
          />
        }
      />
      {adding ? (
        <InviteDialog roles={roles} onClose={() => setAdding(false)} />
      ) : null}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={t("invites.revokeTitle")}
        description={t("invites.revokeBody", { email: revoking?.email ?? "" })}
        confirmLabel={t("invites.revoke")}
        pending={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              toast.success(t("invites.revoked"))
              setRevoking(null)
            },
          })
        }
      />
    </div>
  )
}

function InviteDialog({
  roles,
  onClose,
}: {
  roles: RoleItem[]
  onClose: () => void
}) {
  const { t } = useTranslation("admin-board")
  const { create } = useInviteMutations()
  const [email, setEmail] = React.useState("")
  const [firstName, setFirstName] = React.useState("")
  const [lastName, setLastName] = React.useState("")
  const [roleIds, setRoleIds] = React.useState<string[]>([])
  const [days, setDays] = React.useState("14")
  const [errors, setErrors] = React.useState<{
    email?: string
    roles?: string
    form?: string
  }>({})

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const parsed = createInviteSchema.safeParse({
      email: email.trim(),
      ...(firstName.trim() ? { firstName: firstName.trim() } : {}),
      ...(lastName.trim() ? { lastName: lastName.trim() } : {}),
      roleIds,
      expiresInDays: Number(days) || 14,
    })
    if (!parsed.success) {
      const next: typeof errors = {}
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "email") next.email = t("invites.errors.email")
        else if (issue.path[0] === "roleIds")
          next.roles = t("invites.errors.roles")
        else next.form = t("invites.errors.invalid")
      }
      setErrors(next)
      return
    }
    setErrors({})
    create.mutate(parsed.data, {
      onSuccess: () => {
        toast.success(t("invites.sent", { email: parsed.data.email }))
        onClose()
      },
      onError: (e) => setErrors({ form: errorMessage(e) }),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("invites.addTitle")}</DialogTitle>
          <DialogDescription>{t("invites.addBody")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <Field data-invalid={!!errors.email}>
            <FieldLabel htmlFor="inv-email">{t("invites.email")}</FieldLabel>
            <Input
              id="inv-email"
              type="email"
              autoFocus
              value={email}
              aria-invalid={!!errors.email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <FieldError>{errors.email}</FieldError>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="inv-first">
                {t("invites.firstName")}
              </FieldLabel>
              <Input
                id="inv-first"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="inv-last">
                {t("invites.lastName")}
              </FieldLabel>
              <Input
                id="inv-last"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
              />
            </Field>
          </div>
          <div data-invalid={!!errors.roles}>
            <p className="mb-2 text-sm font-medium">{t("invites.roles")}</p>
            <RoleChecks
              roles={roles}
              idPrefix="inv-role"
              value={roleIds}
              onChange={setRoleIds}
            />
            <FieldError>{errors.roles}</FieldError>
          </div>
          <Field className="max-w-40">
            <FieldLabel htmlFor="inv-days">{t("invites.validDays")}</FieldLabel>
            <Input
              id="inv-days"
              type="number"
              min={1}
              max={60}
              value={days}
              onChange={(event) => setDays(event.target.value)}
            />
          </Field>
          {errors.form ? <FieldError>{errors.form}</FieldError> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("invites.send")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// --- Handover ---------------------------------------------------------------------

function HandoverTab({ roles }: { roles: RoleItem[] }) {
  const { t } = useTranslation("admin-board")
  const list = useHandovers()
  const { complete, cancel } = useHandoverMutations()
  const [wizard, setWizard] = React.useState(false)
  const [action, setAction] = React.useState<{
    kind: "complete" | "cancel"
    item: HandoverView
  } | null>(null)
  const roleName = (id: string) =>
    roles.find((role) => role.id === id)?.name ?? id

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("handover.introTitle")}</CardTitle>
          <CardDescription>{t("handover.introBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={() => setWizard(true)}>
            <Repeat data-icon="inline-start" />
            {t("handover.start")}
          </Button>
        </CardContent>
      </Card>

      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton className="h-32 w-full rounded-xl" aria-busy />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title={t("handover.none")}
          description={t("handover.noneBody")}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {list.data.map((item) => {
            const accepted = item.invites.filter(
              (invite) => invite.status === "ACCEPTED"
            ).length
            return (
              <li key={item.id}>
                <Card>
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      {t(`handover.modes.${item.mode}.name`)}
                      <Badge
                        variant={
                          item.status === "COMPLETED"
                            ? "default"
                            : item.status === "PENDING"
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {t(`handover.statuses.${item.status}`)}
                      </Badge>
                    </CardTitle>
                    <CardDescription>
                      {t("handover.createdOn", {
                        date: fmtDateTime(item.createdAt),
                      })}
                      {item.effectiveAt
                        ? ` · ${t("handover.effectiveOn", { date: fmtDateTime(item.effectiveAt) })}`
                        : ""}
                      {item.completedAt
                        ? ` · ${t("handover.completedOn", { date: fmtDateTime(item.completedAt) })}`
                        : ""}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3 text-sm">
                    <p>
                      {t("handover.progress", {
                        accepted,
                        total: item.invites.length,
                      })}
                    </p>
                    <ul className="flex flex-col gap-1">
                      {item.invites.map((invite) => (
                        <li
                          key={invite.id}
                          className="flex flex-wrap items-center gap-2"
                        >
                          {invite.status === "ACCEPTED" ? (
                            <Check
                              className="size-4 text-green-600"
                              aria-hidden
                            />
                          ) : invite.status === "PENDING" ? null : (
                            <X
                              className="size-4 text-muted-foreground"
                              aria-hidden
                            />
                          )}
                          <span>{invite.email}</span>
                          <Badge variant={inviteVariant(invite.status)}>
                            {t(`invites.statuses.${invite.status}`)}
                          </Badge>
                          {invite.roleNames.map((name) => (
                            <Badge key={name} variant="outline">
                              {name}
                            </Badge>
                          ))}
                        </li>
                      ))}
                    </ul>
                    <p className="text-muted-foreground">
                      {t("handover.outgoingSummary", {
                        count: item.outgoingMemberIds.length,
                        roles: item.outgoingRoleIds.map(roleName).join(", "),
                      })}
                    </p>
                    {item.note ? <p className="italic">{item.note}</p> : null}
                    {item.status === "PENDING" ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => setAction({ kind: "complete", item })}
                        >
                          {t("handover.completeNow")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setAction({ kind: "cancel", item })}
                        >
                          {t("handover.cancel")}
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      {wizard ? (
        <HandoverWizard roles={roles} onClose={() => setWizard(false)} />
      ) : null}
      <ConfirmDialog
        open={action !== null}
        onOpenChange={(open) => !open && setAction(null)}
        title={t(
          action?.kind === "complete"
            ? "handover.completeTitle"
            : "handover.cancelTitle"
        )}
        description={t(
          action?.kind === "complete"
            ? "handover.completeBody"
            : "handover.cancelBody"
        )}
        confirmLabel={t(
          action?.kind === "complete"
            ? "handover.completeNow"
            : "handover.cancel"
        )}
        pending={complete.isPending || cancel.isPending}
        onConfirm={() => {
          if (!action) return
          const mutation = action.kind === "complete" ? complete : cancel
          mutation.mutate(action.item.id, {
            onSuccess: () => {
              toast.success(
                t(
                  action.kind === "complete"
                    ? "handover.completed"
                    : "handover.cancelled"
                )
              )
              setAction(null)
            },
            onError: (e) => {
              toast.error(errorMessage(e))
              setAction(null)
            },
          })
        }}
      />
    </div>
  )
}
