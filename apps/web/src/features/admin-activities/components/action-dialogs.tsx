import * as React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type { Activity } from "@/features/activities/api"
import { useCancelActivity, usePublishActivity } from "../api"

export function PublishActivityDialog({
  activity,
  open,
  onOpenChange,
}: {
  activity: Activity
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-activities")
  const publish = usePublishActivity()
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("publish.title", { title: activity.title })}
      description={t(`publish.body.${activity.visibility}`)}
      confirmLabel={t("publish.confirm")}
      destructive={false}
      pending={publish.isPending}
      onConfirm={() =>
        publish.mutate(activity.id, {
          onSuccess: () => {
            toast.success(t("publish.done"))
            onOpenChange(false)
          },
        })
      }
    />
  )
}

export function CancelActivityDialog({
  activity,
  open,
  onOpenChange,
}: {
  activity: Activity
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-activities")
  const cancel = useCancelActivity()
  const [reason, setReason] = React.useState("")
  const [notify, setNotify] = React.useState(true)
  const people = activity.registeredCount + activity.waitlistCount

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("cancel.title", { title: activity.title })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("cancel.body", { count: people })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cancel-reason">{t("cancel.reason")}</Label>
            <Textarea
              id="cancel-reason"
              maxLength={500}
              value={reason}
              placeholder={t("cancel.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="cancel-notify">{t("cancel.notify")}</Label>
              <p className="text-sm text-muted-foreground">
                {notify
                  ? t("cancel.notifyOn", { count: people })
                  : t("cancel.notifyOff")}
              </p>
            </div>
            <Switch
              id="cancel-notify"
              checked={notify}
              onCheckedChange={setNotify}
            />
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel.keep")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={cancel.isPending}
            onClick={() =>
              cancel.mutate(
                {
                  id: activity.id,
                  notifyParticipants: notify,
                  ...(reason.trim() ? { reason: reason.trim() } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(t("cancel.done"))
                    onOpenChange(false)
                  },
                }
              )
            }
          >
            {t("cancel.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
