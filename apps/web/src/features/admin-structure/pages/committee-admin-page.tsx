import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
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
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { fmtDate } from "@/features/admin-members/lib"
import { useCommittee, useCommitteeMutations, type CommitteeSeat } from "../api"
import { CommitteeDialog } from "./committees-page"

const ROLES = ["CHAIR", "SECRETARY", "TREASURER", "MEMBER"] as const

export function CommitteeAdminPage() {
  const { t } = useTranslation("admin-structure")
  const { id } = useParams({ strict: false }) as { id: string }
  const committee = useCommittee(id)
  const { addMember, removeMember } = useCommitteeMutations()
  const [editing, setEditing] = React.useState(false)
  const [picking, setPicking] = React.useState(false)
  const [role, setRole] = React.useState<string>("MEMBER")
  const [roleFor, setRoleFor] = React.useState<{
    memberId: string
    name: string
  } | null>(null)
  const [removing, setRemoving] = React.useState<CommitteeSeat | null>(null)

  const back = (
    <Link
      to="/admin/committees"
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t("committees.back")}
    </Link>
  )

  if (committee.isPending)
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        {back}
        <Skeleton className="h-40 w-full" />
      </div>
    )
  if (committee.isError)
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        {back}
        <ErrorState
          error={committee.error}
          onRetry={() => void committee.refetch()}
        />
      </div>
    )

  const data = committee.data
  const seats = data.members
  const current = seats.filter((seat) => !seat.endedAt)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      {back}
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {data.name}
            {data.archivedAt ? (
              <Badge variant="secondary">{t("committees.archived")}</Badge>
            ) : null}
          </span>
        }
        description={
          [data.email, data.description].filter(Boolean).join(" · ") ||
          undefined
        }
        actions={
          !data.archivedAt ? (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil data-icon="inline-start" />
                {t("committees.edit")}
              </Button>
              <Button onClick={() => setPicking(true)}>
                <Plus data-icon="inline-start" />
                {t("committees.addMember")}
              </Button>
            </>
          ) : null
        }
      />
      <p className="text-sm text-muted-foreground">{t("committees.usedFor")}</p>

      <section className="flex flex-col gap-2">
        <h2 className="font-heading text-base font-semibold">
          {t("committees.seats", { count: current.length })}
        </h2>
        {seats.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("committees.noMembers")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {seats.map((seat) => (
              <li
                key={`${seat.memberId}-${seat.startedAt}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
              >
                <div className="min-w-0">
                  <Link
                    to="/admin/members/$id"
                    params={{ id: seat.memberId } as never}
                    className="font-medium hover:underline"
                  >
                    {seat.firstName} {seat.lastName}
                  </Link>
                  <p className="text-sm text-muted-foreground">
                    {t(`roles.${seat.role}`)} · {fmtDate(seat.startedAt)} –{" "}
                    {seat.endedAt
                      ? fmtDate(seat.endedAt)
                      : t("committees.present")}
                  </p>
                </div>
                {!seat.endedAt ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t("committees.removeMember")}
                    onClick={() => setRemoving(seat)}
                  >
                    <Trash2 />
                  </Button>
                ) : (
                  <Badge variant="secondary">{t("committees.ended")}</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <MemberPickerDialog
        open={picking}
        onOpenChange={setPicking}
        title={t("committees.addMember")}
        description={t("committees.addMemberBody")}
        existing={new Set(current.map((seat) => seat.memberId))}
        onPick={(member) => {
          setPicking(false)
          setRoleFor({ memberId: member.id, name: member.displayName })
        }}
      />

      <Dialog
        open={roleFor !== null}
        onOpenChange={(open) => !open && setRoleFor(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!roleFor) return
              addMember.mutate(
                { id, memberId: roleFor.memberId, role },
                {
                  onSuccess: () => {
                    toast.success(
                      t("committees.memberAdded", { name: roleFor.name })
                    )
                    setRoleFor(null)
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t("committees.roleTitle", { name: roleFor?.name })}
              </DialogTitle>
              <DialogDescription>{t("committees.roleBody")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cm-role">{t("committees.role")}</Label>
              <NativeSelect
                id="cm-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {ROLES.map((value) => (
                  <option key={value} value={value}>
                    {t(`roles.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRoleFor(null)}
              >
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={addMember.isPending}>
                {t("committees.addMember")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {editing ? (
        <CommitteeDialog
          committee={data}
          onOpenChange={(open) => !open && setEditing(false)}
        />
      ) : null}

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("committees.removeTitle", {
          name: removing ? `${removing.firstName} ${removing.lastName}` : "",
        })}
        description={t("committees.removeBody")}
        confirmLabel={t("committees.removeMember")}
        pending={removeMember.isPending}
        onConfirm={() =>
          removing &&
          removeMember.mutate(
            { id, memberId: removing.memberId },
            { onSuccess: () => setRemoving(null) }
          )
        }
      />
    </div>
  )
}
