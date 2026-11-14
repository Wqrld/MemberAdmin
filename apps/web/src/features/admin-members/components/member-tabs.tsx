import * as React from "react"
import { useModule } from "@/app/modules"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Plus, ShieldCheck, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useTenant } from "@/app/tenant"
import { api } from "@/lib/api-client"
import { isApiError } from "@/lib/api-client"
import { toastError } from "@/lib/errors"
import {
  memberKeys,
  useCommitteeOptions,
  useConsents,
  useGroupOptions,
  useMemberMutations,
  useNotes,
  useStatusHistory,
  useTierOptions,
  useVerifications,
  type MemberDetailDto,
} from "../api"
import { fmtDate, fmtDateTime, statusVariant, todayInput } from "../lib"

function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>
}

function Loading() {
  return <Skeleton className="h-24 w-full" />
}

// --- Memberships ---------------------------------------------------------------

export function MembershipsTab({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const { startMembership } = useMemberMutations(member.id)
  const tiers = useTierOptions(can(PERMISSIONS.MEMBERSHIPS_MANAGE))
  const [open, setOpen] = React.useState(false)
  const [tierId, setTierId] = React.useState("")
  const [startsAt, setStartsAt] = React.useState(todayInput())
  const [openCharge, setOpenCharge] = React.useState(true)

  return (
    <Section
      title={t("memberships.title")}
      action={
        <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Plus data-icon="inline-start" />
            {t("memberships.assign")}
          </Button>
        </Can>
      }
    >
      {member.memberships.length === 0 ? (
        <Muted>{t("memberships.none")}</Muted>
      ) : (
        <ul className="flex flex-col gap-2">
          {member.memberships.map((membership) => (
            <li
              key={membership.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-col">
                <span className="font-medium">{membership.tierName}</span>
                <span className="text-sm text-muted-foreground">
                  {t("memberships.since", {
                    date: fmtDate(membership.startsAt),
                  })}
                  {membership.endsAt
                    ? ` · ${t("memberships.until", { date: fmtDate(membership.endsAt) })}`
                    : ""}
                  {membership.currentPeriodEnd
                    ? ` · ${t("memberships.paidUntil", { date: fmtDate(membership.currentPeriodEnd) })}`
                    : ""}
                </span>
              </div>
              <Badge variant="outline">{membership.status}</Badge>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!tierId) return
              startMembership.mutate(
                {
                  tierId,
                  openCharge,
                  ...(startsAt ? { startsAt } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(t("memberships.assigned"))
                    setOpen(false)
                  },
                  onError: toastError,
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("memberships.assign")}</DialogTitle>
              <DialogDescription>
                {t("memberships.assignBody")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ms-tier">{t("memberships.tier")}</Label>
              <NativeSelect
                id="ms-tier"
                value={tierId}
                onChange={(event) => setTierId(event.target.value)}
              >
                <option value="">{t("memberships.chooseTier")}</option>
                {(tiers.data ?? []).map((tier) => (
                  <option key={tier.id} value={tier.id}>
                    {tier.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ms-start">{t("memberships.startsAt")}</Label>
              <Input
                id="ms-start"
                type="date"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
              />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="flex flex-col gap-0.5">
                <Label htmlFor="ms-charge">{t("memberships.openCharge")}</Label>
                <p className="text-sm text-muted-foreground">
                  {t("memberships.openChargeHint")}
                </p>
              </div>
              <Switch
                id="ms-charge"
                checked={openCharge}
                onCheckedChange={setOpenCharge}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={!tierId || startMembership.isPending}
              >
                {t("memberships.assignSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Section>
  )
}

// --- Groups & committees ---------------------------------------------------------

function useStructureMutations(memberId: string) {
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: memberKeys.all(tenantId) })
  const opts = { onSuccess: refresh, onError: toastError }
  return {
    addGroup: useMutation({
      mutationFn: (input: {
        groupId: string
        startedAt?: string
        endedAt?: string | null
      }) => {
        const { groupId, ...body } = input
        return api.post(`/groups/${groupId}/members`, { memberId, ...body })
      },
      ...opts,
    }),
    endGroup: useMutation({
      mutationFn: (input: { groupId: string; endedAt: string }) =>
        api.patch(`/groups/${input.groupId}/members/${memberId}`, {
          endedAt: input.endedAt,
        }),
      ...opts,
    }),
    removeGroup: useMutation({
      mutationFn: (groupId: string) =>
        api.delete(`/groups/${groupId}/members/${memberId}`),
      ...opts,
    }),
    addSeat: useMutation({
      mutationFn: (input: { committeeId: string; role: string }) =>
        api.post(`/committees/${input.committeeId}/members`, {
          memberId,
          role: input.role,
        }),
      ...opts,
    }),
    removeSeat: useMutation({
      mutationFn: (committeeId: string) =>
        api.delete(`/committees/${committeeId}/members/${memberId}`),
      ...opts,
    }),
  }
}

export function GroupsTab({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const m = useStructureMutations(member.id)
  const groups = useGroupOptions(can(PERMISSIONS.GROUPS_WRITE))
  const committees = useCommitteeOptions(can(PERMISSIONS.COMMITTEES_WRITE))
  const committeesOn = useModule("committees")

  const [addGroup, setAddGroup] = React.useState(false)
  const [groupId, setGroupId] = React.useState("")
  const [startedAt, setStartedAt] = React.useState(todayInput())
  const [endedAt, setEndedAt] = React.useState("")
  const [ending, setEnding] = React.useState<{
    id: string
    name: string
  } | null>(null)
  const [endDate, setEndDate] = React.useState(todayInput())
  const [removing, setRemoving] = React.useState<string | null>(null)

  const [addSeat, setAddSeat] = React.useState(false)
  const [committeeId, setCommitteeId] = React.useState("")
  const [role, setRole] = React.useState("MEMBER")
  const [removingSeat, setRemovingSeat] = React.useState<string | null>(null)

  const currentGroupIds = new Set(
    member.groups
      .filter((group) => !group.endedAt)
      .map((group) => group.groupId)
  )
  const currentSeatIds = new Set(
    member.committees.filter((c) => !c.endedAt).map((c) => c.committeeId)
  )

  return (
    <div className="flex flex-col gap-8">
      <Section
        title={t("groups.title")}
        action={
          <Can permission={PERMISSIONS.GROUPS_WRITE}>
            <Button variant="outline" onClick={() => setAddGroup(true)}>
              <Plus data-icon="inline-start" />
              {t("groups.add")}
            </Button>
          </Can>
        }
      >
        {member.groups.length === 0 ? (
          <Muted>{t("groups.none")}</Muted>
        ) : (
          <ul className="flex flex-col gap-2">
            {member.groups.map((group) => (
              <li
                key={`${group.groupId}-${group.startedAt}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
              >
                <div className="flex flex-col">
                  <span className="font-medium">{group.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {fmtDate(group.startedAt)}
                    {" – "}
                    {group.endedAt
                      ? fmtDate(group.endedAt)
                      : t("groups.present")}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={group.endedAt ? "secondary" : "default"}>
                    {group.endedAt ? t("groups.ended") : t("groups.current")}
                  </Badge>
                  <Can permission={PERMISSIONS.GROUPS_WRITE}>
                    {!group.endedAt ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEnding({ id: group.groupId, name: group.name })
                          setEndDate(todayInput())
                        }}
                      >
                        {t("groups.end")}
                      </Button>
                    ) : null}
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t("groups.remove")}
                      onClick={() => setRemoving(group.groupId)}
                    >
                      <Trash2 />
                    </Button>
                  </Can>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {committeesOn ? (
        <Section
          title={t("committees.title")}
          action={
            <Can permission={PERMISSIONS.COMMITTEES_WRITE}>
              <Button variant="outline" onClick={() => setAddSeat(true)}>
                <Plus data-icon="inline-start" />
                {t("committees.add")}
              </Button>
            </Can>
          }
        >
          {member.committees.length === 0 ? (
            <Muted>{t("committees.none")}</Muted>
          ) : (
            <ul className="flex flex-col gap-2">
              {member.committees.map((seat) => (
                <li
                  key={`${seat.committeeId}-${seat.startedAt}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                >
                  <div className="flex flex-col">
                    <span className="font-medium">{seat.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {t(`committees.roles.${seat.role}`, {
                        defaultValue: seat.role,
                      })}
                      {" · "}
                      {fmtDate(seat.startedAt)}
                      {" – "}
                      {seat.endedAt
                        ? fmtDate(seat.endedAt)
                        : t("groups.present")}
                    </span>
                  </div>
                  <Can permission={PERMISSIONS.COMMITTEES_WRITE}>
                    {!seat.endedAt ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t("committees.remove")}
                        onClick={() => setRemovingSeat(seat.committeeId)}
                      >
                        <Trash2 />
                      </Button>
                    ) : null}
                  </Can>
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      <Dialog open={addGroup} onOpenChange={setAddGroup}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!groupId) return
              m.addGroup.mutate(
                {
                  groupId,
                  ...(startedAt ? { startedAt } : {}),
                  endedAt: endedAt || null,
                },
                {
                  onSuccess: () => {
                    toast.success(t("groups.added"))
                    setAddGroup(false)
                    setGroupId("")
                    setEndedAt("")
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("groups.add")}</DialogTitle>
              <DialogDescription>{t("groups.addBody")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="g-group">{t("groups.group")}</Label>
              <NativeSelect
                id="g-group"
                value={groupId}
                onChange={(event) => setGroupId(event.target.value)}
              >
                <option value="">{t("groups.chooseGroup")}</option>
                {(groups.data ?? [])
                  .filter((group) => !currentGroupIds.has(group.id))
                  .map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="g-start">{t("groups.startedAt")}</Label>
                <Input
                  id="g-start"
                  type="date"
                  value={startedAt}
                  onChange={(event) => setStartedAt(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="g-end">{t("groups.endedAt")}</Label>
                <Input
                  id="g-end"
                  type="date"
                  value={endedAt}
                  onChange={(event) => setEndedAt(event.target.value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddGroup(false)}
              >
                {t("actions.cancel")}
              </Button>
              <Button type="submit" disabled={!groupId || m.addGroup.isPending}>
                {t("groups.addSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={ending !== null}
        onOpenChange={(o) => !o && setEnding(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!ending || !endDate) return
              m.endGroup.mutate(
                { groupId: ending.id, endedAt: endDate },
                {
                  onSuccess: () => {
                    toast.success(t("groups.endedToast"))
                    setEnding(null)
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t("groups.endTitle", { name: ending?.name })}
              </DialogTitle>
              <DialogDescription>{t("groups.endBody")}</DialogDescription>
            </DialogHeader>
            <Input
              type="date"
              aria-label={t("groups.endedAt")}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEnding(null)}
              >
                {t("actions.cancel")}
              </Button>
              <Button type="submit" disabled={!endDate || m.endGroup.isPending}>
                {t("groups.end")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("groups.removeTitle")}
        description={t("groups.removeBody")}
        confirmLabel={t("groups.remove")}
        pending={m.removeGroup.isPending}
        onConfirm={() =>
          removing &&
          m.removeGroup.mutate(removing, { onSuccess: () => setRemoving(null) })
        }
      />

      <Dialog open={addSeat} onOpenChange={setAddSeat}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!committeeId) return
              m.addSeat.mutate(
                { committeeId, role },
                {
                  onSuccess: () => {
                    toast.success(t("committees.added"))
                    setAddSeat(false)
                    setCommitteeId("")
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("committees.add")}</DialogTitle>
              <DialogDescription>{t("committees.addBody")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="c-committee">{t("committees.committee")}</Label>
              <NativeSelect
                id="c-committee"
                value={committeeId}
                onChange={(event) => setCommitteeId(event.target.value)}
              >
                <option value="">{t("committees.choose")}</option>
                {(committees.data ?? [])
                  .filter((c) => !c.archivedAt && !currentSeatIds.has(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="c-role">{t("committees.role")}</Label>
              <NativeSelect
                id="c-role"
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                {["CHAIR", "SECRETARY", "TREASURER", "MEMBER"].map((value) => (
                  <option key={value} value={value}>
                    {t(`committees.roles.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddSeat(false)}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={!committeeId || m.addSeat.isPending}
              >
                {t("committees.addSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removingSeat !== null}
        onOpenChange={(open) => !open && setRemovingSeat(null)}
        title={t("committees.removeTitle")}
        description={t("committees.removeBody")}
        confirmLabel={t("committees.remove")}
        pending={m.removeSeat.isPending}
        onConfirm={() =>
          removingSeat &&
          m.removeSeat.mutate(removingSeat, {
            onSuccess: () => setRemovingSeat(null),
          })
        }
      />
    </div>
  )
}

// --- Notes ------------------------------------------------------------------------

export function NotesTab({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const { user } = useSession()
  const notes = useNotes(member.id, true)
  const { addNote, deleteNote } = useMemberMutations(member.id)
  const [body, setBody] = React.useState("")
  const [deleting, setDeleting] = React.useState<string | null>(null)

  return (
    <Section title={t("notes.title")}>
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!body.trim()) return
          addNote.mutate(body.trim(), {
            onSuccess: () => {
              setBody("")
              toast.success(t("notes.added"))
            },
          })
        }}
      >
        <Label htmlFor="note-body">{t("notes.new")}</Label>
        <Textarea
          id="note-body"
          maxLength={5000}
          value={body}
          placeholder={t("notes.placeholder")}
          onChange={(event) => setBody(event.target.value)}
        />
        <div>
          <Button type="submit" disabled={!body.trim() || addNote.isPending}>
            {t("notes.add")}
          </Button>
        </div>
      </form>
      {notes.isPending ? (
        <Loading />
      ) : notes.isError ? (
        <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />
      ) : notes.data.items.length === 0 ? (
        <Muted>{t("notes.none")}</Muted>
      ) : (
        <ul className="flex flex-col gap-2">
          {notes.data.items.map((note) => (
            <li key={note.id} className="rounded-lg border p-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm whitespace-pre-wrap">{note.body}</p>
                {note.authorId === user.memberId ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("notes.delete")}
                    onClick={() => setDeleting(note.id)}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {note.authorLabel} · {fmtDateTime(note.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("notes.deleteTitle")}
        description={t("notes.deleteBody")}
        confirmLabel={t("notes.delete")}
        pending={deleteNote.isPending}
        onConfirm={() =>
          deleting &&
          deleteNote.mutate(deleting, { onSuccess: () => setDeleting(null) })
        }
      />
    </Section>
  )
}

// --- Status history ------------------------------------------------------------------

export function HistoryTab({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const history = useStatusHistory(member.id, true)
  // The API stores English labels/reasons for system-written entries.
  const actorLabel = (label: string) =>
    label === "anonymous" || label === "system"
      ? t(`history.actor.${label}`)
      : label
  const reasonLabel = (reason: string) => {
    const form = /^Signed up via form "(.+)"$/.exec(reason)
    if (form) return t("history.signedUpForm", { form: form[1] })
    const known: Record<string, string> = {
      "Signed up": "signedUp",
      Anonymised: "anonymised",
      "Bulk status change": "bulkStatus",
      "Unpaid contribution": "unpaidExpiry",
      "Paid outstanding contribution": "paidReactivation",
      "Reactivated manually by the board": "manualReactivation",
    }
    const key = known[reason]
    return key ? t(`history.${key}`) : reason
  }
  return (
    <Section title={t("history.title")}>
      {history.isPending ? (
        <Loading />
      ) : history.isError ? (
        <ErrorState
          error={history.error}
          onRetry={() => void history.refetch()}
        />
      ) : history.data.items.length === 0 ? (
        <Muted>{t("history.none")}</Muted>
      ) : (
        <ol className="relative flex flex-col gap-4 border-l pl-5">
          {history.data.items.map((change) => (
            <li key={change.id} className="relative">
              <span
                aria-hidden
                className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-background bg-primary"
              />
              <div className="flex flex-wrap items-center gap-2">
                {change.fromStatus ? (
                  <>
                    <Badge variant="secondary">
                      {t(`status.${change.fromStatus}`)}
                    </Badge>
                    <span aria-hidden>→</span>
                  </>
                ) : null}
                <Badge variant={statusVariant(change.toStatus)}>
                  {t(`status.${change.toStatus}`)}
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {fmtDate(change.effectiveAt)}
                {change.changedByLabel
                  ? ` · ${actorLabel(change.changedByLabel)}`
                  : ""}
              </p>
              {change.reason ? (
                <p className="text-sm">{reasonLabel(change.reason)}</p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Section>
  )
}

// --- Consents (read only) ----------------------------------------------------------------

export function ConsentsTab({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const consents = useConsents(member.id, true)
  return (
    <Section title={t("consents.title")}>
      <Muted>{t("consents.readOnly")}</Muted>
      {consents.isPending ? (
        <Loading />
      ) : consents.isError ? (
        <ErrorState
          error={consents.error}
          onRetry={() => void consents.refetch()}
        />
      ) : consents.data.history.length === 0 ? (
        <Muted>{t("consents.none")}</Muted>
      ) : (
        <ul className="flex flex-col gap-2">
          {consents.data.history.map((consent) => (
            <li
              key={consent.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-col">
                <span className="font-medium">
                  {t(`consents.purposes.${consent.purpose}`, {
                    defaultValue: consent.purpose,
                  })}
                </span>
                <span className="text-sm text-muted-foreground">
                  {t("consents.given", { date: fmtDate(consent.givenAt) })}
                  {" · "}
                  {t(`consents.sources.${consent.source}`, {
                    defaultValue: consent.source,
                  })}
                  {consent.withdrawnAt
                    ? ` · ${t("consents.withdrawn", { date: fmtDate(consent.withdrawnAt) })}`
                    : ""}
                </span>
                {consent.textSnapshot ? (
                  <span className="mt-1 text-xs text-muted-foreground">
                    “{consent.textSnapshot}”
                  </span>
                ) : null}
              </div>
              <Badge variant={consent.withdrawnAt ? "secondary" : "default"}>
                {consent.withdrawnAt
                  ? t("consents.stateWithdrawn")
                  : t("consents.stateActive")}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

// --- Student verification ----------------------------------------------------------------

export function VerificationCard({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const list = useVerifications(member.id, true)
  const { verify } = useMemberMutations(member.id)
  const queryClient = useQueryClient()
  const { tenantId } = useTenant()
  const items = list.data?.items ?? []
  if (items.length === 0 && !member.studentNumber) return null

  return (
    <Section
      title={t("verification.title")}
      action={
        <Button
          variant="outline"
          disabled={verify.isPending}
          onClick={() =>
            verify.mutate(undefined, {
              onSuccess: () => {
                toast.success(t("verification.queued"))
                void queryClient.invalidateQueries({
                  queryKey: memberKeys.sub(
                    tenantId,
                    member.id,
                    "verifications"
                  ),
                })
              },
              onError: (error) =>
                isApiError(error) &&
                error.code === "verification.not_configured"
                  ? toast.error(t("verification.notConfigured"))
                  : toastError(error),
            })
          }
        >
          <ShieldCheck data-icon="inline-start" />
          {t("verification.run")}
        </Button>
      }
    >
      {list.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <Muted>{t("verification.none")}</Muted>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
            >
              <div className="flex flex-col">
                <span className="font-medium">{item.provider}</span>
                <span className="text-muted-foreground">
                  {fmtDateTime(item.checkedAt ?? item.createdAt)}
                  {item.failureReason ? ` · ${item.failureReason}` : ""}
                </span>
              </div>
              <Badge
                variant={
                  item.status === "VERIFIED"
                    ? "default"
                    : item.status === "FAILED" || item.status === "REJECTED"
                      ? "destructive"
                      : "outline"
                }
              >
                {item.status}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
