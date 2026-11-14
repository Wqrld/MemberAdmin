import { TriangleAlert } from "lucide-react"
import { CopyField } from "@/features/admin-settings/components/copy-field"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * One-time reveal of a credential. It cannot be dismissed by clicking outside
 * or pressing Escape: only the explicit button closes it, so the secret is not
 * lost by accident.
 */
export function SecretDialog({
  title,
  warning,
  label,
  doneLabel,
  secret,
  extra,
  onDone,
}: {
  title: string
  warning: string
  label: string
  doneLabel: string
  secret: string
  extra?: React.ReactNode
  onDone: () => void
}) {
  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[92svh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
        <CopyField label={label} value={secret} multiline />
        {extra}
        <DialogFooter>
          <Button onClick={onDone}>{doneLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
