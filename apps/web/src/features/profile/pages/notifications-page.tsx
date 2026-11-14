import { useTranslation } from "react-i18next"
import type { NotificationPreferencesInput } from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import {
  useNotificationPreferences,
  useUpdateNotificationPreferences,
} from "../api"

const SWITCHES = [
  "newsletters",
  "activityReminders",
  "paymentReminders",
  "waitlistAlerts",
] as const

export function NotificationsPage() {
  const { t } = useTranslation("profile")
  const prefs = useNotificationPreferences()
  const update = useUpdateNotificationPreferences()

  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("notifications.title")}
        description={t("notifications.description")}
      />

      {prefs.isError ? (
        <ErrorState
          error={prefs.error}
          onRetry={() => void prefs.refetch()}
        />
      ) : prefs.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          {SWITCHES.map((key) => (
            <Skeleton key={key} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {SWITCHES.map((key) => (
            <li
              key={key}
              className="flex items-start justify-between gap-4 rounded-xl border bg-card p-4"
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`pref-${key}`} className="text-base">
                  {t(`notifications.${key}.label`)}
                </Label>
                <p className="text-sm text-muted-foreground">
                  {t(`notifications.${key}.body`)}
                </p>
              </div>
              <Switch
                id={`pref-${key}`}
                checked={prefs.data[key]}
                onCheckedChange={(checked) =>
                  update.mutate({
                    ...(prefs.data as NotificationPreferencesInput),
                    [key]: checked,
                  })
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
