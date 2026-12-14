import * as React from "react"
import { UserMinus, UserPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { Can } from "@/app/session"
import { PERMISSIONS } from "@memberadmin/contracts"
import { useMemberList } from "@/features/admin-members/api"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { ErrorState } from "@/components/error-state"
import { useMemberRoleChange, type RoleItem } from "../api"
import { roleFilter } from "../lib"

/** Who holds this role, with add and remove (the API takes a member's full role list). */
export function MembersOfRoleDialog({
  role,
  onClose,
}: {
  role: RoleItem
  onClose: () => void
}) {
  const { t } = useTranslation("admin-board")
  const list = useMemberList({
    filter: roleFilter(role.id),
    asOf: undefined,
    pageSize: 50,
  })
  const change = useMemberRoleChange()
  const [picking, setPicking] = React.useState(false)
  const rows = list.data?.pages.flatMap((page) => page.items) ?? []

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("roles.membersTitle", { name: role.name })}
          </DialogTitle>
          <DialogDescription>{t("roles.membersBody")}</DialogDescription>
        </DialogHeader>
        <Can permission={PERMISSIONS.MEMBERS_WRITE}>
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPicking(true)}
            >
              <UserPlus data-icon="inline-start" />
              {t("roles.addMember")}
            </Button>
          </div>
        </Can>
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : list.isPending ? (
          <Skeleton className="h-24 w-full" aria-busy />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("roles.noMembers")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((member) => (
              <li
                key={member.id}
                className="flex items-center justify-between gap-3 rounded-lg border p-2"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {member.displayName}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {member.email}
                  </div>
                </div>
                <Can permission={PERMISSIONS.MEMBERS_WRITE}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("roles.removeMember", {
                      name: member.displayName,
                    })}
                    disabled={change.isPending}
                    onClick={() =>
                      change.mutate(
                        { memberId: member.id, roleId: role.id, grant: false },
                        { onSuccess: () => void list.refetch() }
                      )
                    }
                  >
                    <UserMinus />
                  </Button>
                </Can>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage ? (
          <Button variant="outline" onClick={() => void list.fetchNextPage()}>
            {t("loadMore")}
          </Button>
        ) : null}
        <MemberPickerDialog
          open={picking}
          onOpenChange={setPicking}
          title={t("roles.addMember")}
          existing={new Set(rows.map((member) => member.id))}
          pending={change.isPending}
          onPick={(member) =>
            change.mutate(
              { memberId: member.id, roleId: role.id, grant: true },
              {
                onSuccess: () => {
                  toast.success(
                    t("roles.memberAdded", { name: member.displayName })
                  )
                  void list.refetch()
                },
              }
            )
          }
        />
      </DialogContent>
    </Dialog>
  )
}
