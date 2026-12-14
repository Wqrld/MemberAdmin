import * as React from "react"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import {
  ArrowLeft,
  ArchiveRestore,
  Eraser,
  MoreHorizontal,
  Repeat,
  Trash2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS } from "@memberadmin/contracts"
import { Can, useSession } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toastError } from "@/lib/errors"
import { useMember, useMemberMutations, type MemberDetailDto } from "../api"
import { DetailsForm } from "../components/details-form"
import { ExpiryPanel } from "../components/expiry-panel"
import {
  ConsentsTab,
  GroupsTab,
  HistoryTab,
  MembershipsTab,
  NotesTab,
  VerificationCard,
} from "../components/member-tabs"
import {
  MEMBER_STATUSES,
  fmtDate,
  memberFullName,
  statusVariant,
  todayInput,
} from "../lib"

function StatusDialog({
  member,
  open,
  onOpenChange,
}: {
  member: MemberDetailDto
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-members")
  const { update } = useMemberMutations(member.id)
  const [status, setStatus] = React.useState(member.status)
  const [effective, setEffective] = React.useState(todayInput())
  const [reason, setReason] = React.useState("")

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            update.mutate(
              {
                status,
                statusEffectiveAt: effective,
                ...(reason.trim() ? { statusReason: reason.trim() } : {}),
              },
              {
                onSuccess: () => {
                  toast.success(t("status.changed"))
                  onOpenChange(false)
                  setReason("")
                },
                onError: toastError,
              }
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("status.changeTitle")}</DialogTitle>
            <DialogDescription>{t("status.changeBody")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="st-status">{t("fields.status")}</Label>
              <NativeSelect
                id="st-status"
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value as typeof status)
                }
              >
                {MEMBER_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`status.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="st-date">{t("status.effectiveAt")}</Label>
              <Input
                id="st-date"
                type="date"
                value={effective}
                onChange={(event) => setEffective(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="st-reason">{t("status.reason")}</Label>
            <Textarea
              id="st-reason"
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={update.isPending || status === member.status}
            >
              {t("status.change")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TrashDialog({
  member,
  open,
  onOpenChange,
}: {
  member: MemberDetailDto
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-members")
  const navigate = useNavigate()
  const { trash } = useMemberMutations(member.id)
  const [reason, setReason] = React.useState("")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("trash.title", { name: member.displayName })}
          </DialogTitle>
          <DialogDescription>{t("trash.body")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tr-reason">{t("trash.reason")}</Label>
          <Textarea
            id="tr-reason"
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={trash.isPending}
            onClick={() =>
              trash.mutate(reason.trim() || undefined, {
                onSuccess: () => {
                  toast.success(t("trash.done"))
                  void navigate({ to: "/admin/members" })
                },
              })
            }
          >
            <Trash2 data-icon="inline-start" />
            {t("trash.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MemberDetailPage() {
  const { t } = useTranslation("admin-members")
  const { id } = useParams({ strict: false }) as { id: string }
  const { can } = useSession()
  const navigate = useNavigate()
  const member = useMember(id)
  const { restore, anonymise } = useMemberMutations(id)
  const [statusOpen, setStatusOpen] = React.useState(false)
  const [trashOpen, setTrashOpen] = React.useState(false)
  const [anonymiseOpen, setAnonymiseOpen] = React.useState(false)

  const back = (
    <Link
      to="/admin/members"
      className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" />
      {t("detail.back")}
    </Link>
  )

  if (member.isPending)
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        {back}
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  if (member.isError)
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-6">
        {back}
        <ErrorState
          error={member.error}
          onRetry={() => void member.refetch()}
        />
      </div>
    )

  const data = member.data
  const canWrite = can(PERMISSIONS.MEMBERS_WRITE)
  const canDelete = can(PERMISSIONS.MEMBERS_DELETE)
  const trashed = data.deletedAt !== null
  const fullName = memberFullName(data)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      {back}
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {data.displayName}
            <Badge variant={statusVariant(data.status)}>
              {t(`status.${data.status}`)}
            </Badge>
          </span>
        }
        description={
          <>
            {data.email}
            {data.joinedAt
              ? ` · ${t("detail.joined", { date: fmtDate(data.joinedAt) })}`
              : ""}
          </>
        }
        actions={
          canWrite || canDelete ? (
            <>
              <Can permission={PERMISSIONS.MEMBERS_WRITE}>
                <Button variant="outline" onClick={() => setStatusOpen(true)}>
                  <Repeat data-icon="inline-start" />
                  {t("status.change")}
                </Button>
              </Can>
              <Can permission={PERMISSIONS.MEMBERS_DELETE}>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label={t("detail.moreActions")}
                      />
                    }
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-56">
                    {trashed ? (
                      <DropdownMenuItem
                        onClick={() =>
                          restore.mutate(undefined, {
                            onSuccess: () => toast.success(t("trash.restored")),
                          })
                        }
                      >
                        <ArchiveRestore />
                        {t("trash.restore")}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => setTrashOpen(true)}>
                        <Trash2 />
                        {t("trash.action")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setAnonymiseOpen(true)}
                    >
                      <Eraser />
                      {t("anonymise.action")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </Can>
            </>
          ) : null
        }
      />

      {trashed ? (
        <Alert>
          <AlertTitle>{t("trash.banner")}</AlertTitle>
          <AlertDescription>
            {t("trash.bannerBody", { date: fmtDate(data.deletedAt) })}
          </AlertDescription>
        </Alert>
      ) : null}

      {canWrite && !trashed ? <ExpiryPanel member={data} /> : null}

      <Tabs defaultValue="details">
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList variant="line" className="w-max">
            <TabsTrigger value="details">{t("tabs.details")}</TabsTrigger>
            <TabsTrigger value="memberships">
              {t("tabs.memberships")}
            </TabsTrigger>
            <TabsTrigger value="groups">{t("tabs.groups")}</TabsTrigger>
            {canWrite ? (
              <TabsTrigger value="notes">{t("tabs.notes")}</TabsTrigger>
            ) : null}
            <TabsTrigger value="history">{t("tabs.history")}</TabsTrigger>
            <TabsTrigger value="consents">{t("tabs.consents")}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="details" className="flex flex-col gap-8 pt-4">
          <DetailsForm
            key={JSON.stringify([
              data.firstName,
              data.lastName,
              data.email,
              data.phone,
              data.dateOfBirth,
              data.addressLine1,
              data.addressLine2,
              data.postalCode,
              data.city,
              data.country,
              data.studentNumber,
              data.institution,
              data.preferredName,
              data.pronouns,
              data.emergencyContactName,
              data.emergencyContactPhone,
              data.iban,
              data.bic,
              data.accountHolder,
              data.locale,
              data.joinedAt,
              data.leftAt,
              data.photoConsent,
              data.customFields,
            ])}
            member={data}
            readOnly={!canWrite}
          />
          <Can permission={PERMISSIONS.MEMBERS_APPROVE}>
            <VerificationCard member={data} />
          </Can>
        </TabsContent>
        <TabsContent value="memberships" className="pt-4">
          <MembershipsTab member={data} />
        </TabsContent>
        <TabsContent value="groups" className="pt-4">
          <GroupsTab member={data} />
        </TabsContent>
        {canWrite ? (
          <TabsContent value="notes" className="pt-4">
            <NotesTab member={data} />
          </TabsContent>
        ) : null}
        <TabsContent value="history" className="pt-4">
          <HistoryTab member={data} />
        </TabsContent>
        <TabsContent value="consents" className="pt-4">
          <ConsentsTab member={data} />
        </TabsContent>
      </Tabs>

      <StatusDialog
        key={`status-${data.status}`}
        member={data}
        open={statusOpen}
        onOpenChange={setStatusOpen}
      />
      <TrashDialog member={data} open={trashOpen} onOpenChange={setTrashOpen} />
      <ConfirmDialog
        open={anonymiseOpen}
        onOpenChange={setAnonymiseOpen}
        title={t("anonymise.title", { name: fullName })}
        description={t("anonymise.body")}
        typedConfirmation={fullName}
        confirmLabel={t("anonymise.confirm")}
        pending={anonymise.isPending}
        onConfirm={() =>
          anonymise.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("anonymise.done"))
              void navigate({ to: "/admin/members" })
            },
          })
        }
      />
    </div>
  )
}
