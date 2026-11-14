import { Download, Share, SquarePlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { useInstallApp } from "@/hooks/use-install-app"

/**
 * "Install app" entry for the account menu. Quiet by design: it only exists
 * when installing is possible (a browser prompt is available, or an iPhone/iPad
 * where Safari needs a manual "Add to Home Screen"), never as a pop-up.
 */
export function InstallAppMenuItem({
  onShowIosHelp,
}: {
  onShowIosHelp: () => void
}) {
  const { t } = useTranslation()
  const { state, install } = useInstallApp()
  if (state !== "prompt" && state !== "ios") return null

  return (
    <DropdownMenuItem
      onClick={() => {
        if (state === "ios") onShowIosHelp()
        else void install()
      }}
    >
      <Download />
      {t("pwa.install.menu")}
    </DropdownMenuItem>
  )
}

/** Safari has no install event, so the steps are shown instead. */
export function InstallHelpDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const steps = [
    { icon: Share, text: t("pwa.install.iosStep1") },
    { icon: SquarePlus, text: t("pwa.install.iosStep2") },
    { icon: Download, text: t("pwa.install.iosStep3") },
  ]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("pwa.install.title")}</DialogTitle>
          <DialogDescription>{t("pwa.install.description")}</DialogDescription>
        </DialogHeader>
        <ol className="flex flex-col gap-3">
          {steps.map(({ icon: Icon, text }, index) => (
            <li key={index} className="flex items-start gap-3 text-sm">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                <Icon className="size-4" />
              </span>
              <span className="pt-1.5">{text}</span>
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>
            {t("pwa.install.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
