import { CalendarPlus, Download, ExternalLink, Share2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { googleCalendarUrl, outlookCalendarUrl } from "@memberadmin/contracts"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Activity } from "../api"
import { formatFullWhen } from "../lib"

/** Public link to the activity page (the origin is the association's own address). */
function activityUrl(id: string): string {
  return `${window.location.origin}/activities/${id}`
}

/**
 * Share button: the phone's own share sheet where there is one (WhatsApp,
 * Instagram, Messages), otherwise the link goes to the clipboard. The link
 * preview itself is rendered by the server (`/api/pwa/shell`), so what the
 * recipient sees is decided there, not here.
 */
export function ShareButton({ activity }: { activity: Activity }) {
  const { t } = useTranslation("activities")

  const share = async () => {
    const url = activityUrl(activity.id)
    const text = t("share.text", {
      title: activity.title,
      when: formatFullWhen(activity),
    })
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: activity.title, text, url })
        return
      } catch (error) {
        // Closing the sheet is not an error; anything else falls back to copying.
        if (error instanceof DOMException && error.name === "AbortError") return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      toast.success(t("share.copied"), {
        description:
          activity.visibility === "PUBLIC"
            ? undefined
            : t("share.membersOnly"),
      })
    } catch {
      toast.error(t("share.failed"))
    }
  }

  return (
    <Button variant="outline" onClick={() => void share()}>
      <Share2 data-icon="inline-start" />
      {t("share.button")}
    </Button>
  )
}

/** "Add to calendar": a .ics file for Apple and everything else, plus Google and Outlook links. */
export function AddToCalendarMenu({ activity }: { activity: Activity }) {
  const { t } = useTranslation("activities")
  const location = [activity.locationName, activity.locationAddress]
    .filter(Boolean)
    .join(", ")
  const event = {
    title: activity.title,
    description: activity.description,
    location,
    startsAt: activity.startsAt,
    endsAt: activity.endsAt,
    allDay: activity.allDay,
    timezone: activity.timezone,
    url: activityUrl(activity.id),
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="outline">
            <CalendarPlus data-icon="inline-start" />
            {t("calendar.button")}
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuItem
          render={
            <a
              href={`/api/activities/${activity.id}/calendar.ics`}
              download
            />
          }
        >
          <Download />
          {t("calendar.ics")}
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <a
              href={googleCalendarUrl(event)}
              target="_blank"
              rel="noreferrer noopener"
            />
          }
        >
          <ExternalLink />
          {t("calendar.google")}
        </DropdownMenuItem>
        <DropdownMenuItem
          render={
            <a
              href={outlookCalendarUrl(event)}
              target="_blank"
              rel="noreferrer noopener"
            />
          }
        >
          <ExternalLink />
          {t("calendar.outlook")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
