import { WifiOff } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useOnlineStatus } from "@/hooks/use-online-status"

/**
 * A thin strip, not a modal: offline is a normal state at a sports hall door,
 * and the agenda and tickets keep working from the saved copy.
 */
export function OfflineBanner() {
  const { t } = useTranslation()
  const online = useOnlineStatus()
  if (online) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b bg-muted px-4 py-2 text-sm text-muted-foreground"
    >
      <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        <span className="font-medium text-foreground">
          {t("pwa.offline.title")}
        </span>{" "}
        {t("pwa.offline.body")}
      </p>
    </div>
  )
}
