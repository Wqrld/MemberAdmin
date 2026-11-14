import * as React from "react"
import { useTranslation } from "react-i18next"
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
import { Input } from "@/components/ui/input"

/**
 * Destructive confirmation. The description must state the consequence in full
 * ("this will email 143 members"); pass `typedConfirmation` for irreversible
 * actions so the confirm button stays disabled until the phrase is typed.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive = true,
  typedConfirmation,
  pending,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  confirmLabel?: string
  destructive?: boolean
  typedConfirmation?: string
  pending?: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  const [typed, setTyped] = React.useState("")
  const blocked = typedConfirmation !== undefined && typed !== typedConfirmation

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped("")
        onOpenChange(next)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {typedConfirmation !== undefined ? (
          <Input
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={typedConfirmation}
            aria-label={typedConfirmation}
            autoComplete="off"
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            disabled={blocked || pending}
            onClick={onConfirm}
          >
            {confirmLabel ?? t("actions.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
