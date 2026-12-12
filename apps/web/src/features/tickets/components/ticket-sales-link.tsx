import { Link } from "@tanstack/react-router"
import { Ticket } from "lucide-react"
import { useTranslation } from "react-i18next"
import { buttonVariants } from "@/components/ui/button"
import { useTicketTypes } from "../api"

/** Run page header: a way to the ticket sales, only when the activity sells tickets. */
export function TicketSalesLink({ activityId }: { activityId: string }) {
  const { t } = useTranslation("tickets")
  const types = useTicketTypes(activityId)
  if (!types.data?.length) return null
  return (
    <Link
      to={"/admin/activities/$id/tickets" as never}
      params={{ id: activityId } as never}
      className={buttonVariants({ variant: "outline" })}
    >
      <Ticket data-icon="inline-start" />
      {t("sales.title")}
    </Link>
  )
}
