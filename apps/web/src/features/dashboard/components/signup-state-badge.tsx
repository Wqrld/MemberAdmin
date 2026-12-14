import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import type { Activity } from "@/features/activities/api"

export function SignupStateBadge({ activity }: { activity: Activity }) {
  const { t } = useTranslation("dashboard")
  if (!activity.signedUp) return null
  if (activity.mySignup?.status === "WAITLISTED")
    return (
      <Badge variant="outline">
        {activity.mySignup.waitlistPosition
          ? t("signup.waitlistedAt", {
              position: activity.mySignup.waitlistPosition,
            })
          : t("signup.waitlisted")}
      </Badge>
    )
  return <Badge variant="secondary">{t("signup.in")}</Badge>
}
