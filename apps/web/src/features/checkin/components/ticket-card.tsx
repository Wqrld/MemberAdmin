import { Link } from "@tanstack/react-router"
import { CircleCheck, Clock, Expand, MapPin, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { formatTime, formatWhen } from "@/lib/format"
import type { TicketView } from "../api"
import { tokenFromTicketUrl } from "../lib/token"
import { TicketQr } from "./ticket-qr"

/** One of the member's own tickets: what, when, who comes along, and the code. */
export function TicketCard({
  ticket,
  compact = false,
}: {
  ticket: TicketView
  /** Inside a dialog: no title block, the dialog already names the activity. */
  compact?: boolean
}) {
  const { t } = useTranslation("checkin")
  const { activity } = ticket
  const starts = new Date(activity.startsAt)
  const ends = new Date(activity.endsAt)
  const token = tokenFromTicketUrl(ticket.url)
  const checkedIn = ticket.status === "ATTENDED"

  const body = (
    <div className="flex flex-col items-center gap-4">
      {checkedIn ? (
        <Badge variant="secondary" className="gap-1">
          <CircleCheck />
          {ticket.checkedInAt
            ? t("ticket.checkedInAt", {
                time: formatTime(
                  new Date(ticket.checkedInAt),
                  activity.timezone
                ),
              })
            : t("ticket.checkedIn")}
        </Badge>
      ) : null}
      <TicketQr
        value={ticket.qrPayload}
        label={t("ticket.qrLabel", { title: activity.title })}
      />
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Users className="size-4" aria-hidden />
        {ticket.expectedCount > 1
          ? t("ticket.party", { count: ticket.expectedCount })
          : t("ticket.justYou")}
      </p>
    </div>
  )

  if (compact) return body

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-heading text-lg text-balance">
          {activity.title}
        </CardTitle>
        <CardDescription className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <Clock className="size-4 shrink-0" aria-hidden />
            <span className="capitalize">
              {formatWhen(starts, ends, activity.timezone)}
            </span>
          </span>
          {activity.locationName ? (
            <span className="flex items-center gap-2">
              <MapPin className="size-4 shrink-0" aria-hidden />
              {activity.locationName}
            </span>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
      {token ? (
        <CardFooter>
          <Link
            to="/ticket/$token"
            params={{ token } as never}
            className={buttonVariants({
              variant: "outline",
              className: "min-h-11 w-full",
            })}
          >
            <Expand data-icon="inline-start" />
            {t("ticket.fullScreen")}
          </Link>
        </CardFooter>
      ) : null}
    </Card>
  )
}
