import * as React from "react"
import { QrCode } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorState } from "@/components/error-state"
import { useMyTickets } from "../api"
import { TicketCard } from "./ticket-card"

/**
 * "Show ticket" on the activity page, once the member has a seat. The ticket
 * is fetched with the page (and kept for offline use), so the code is there
 * at the door even when the hall has no signal.
 */
export function TicketButton({
  activityId,
  title,
  className,
}: {
  activityId: string
  title: string
  className?: string
}) {
  const { t } = useTranslation("checkin")
  const [open, setOpen] = React.useState(false)
  const query = useMyTickets({ activityId })
  const ticket = query.data?.[0]

  // A team training or a signup the server has no ticket for: no button.
  if (query.isSuccess && !ticket) return null

  return (
    <>
      <Button
        size="lg"
        variant="secondary"
        className={className}
        onClick={() => setOpen(true)}
      >
        <QrCode data-icon="inline-start" />
        {t("ticket.show")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{t("ticket.showHint")}</DialogDescription>
          </DialogHeader>
          {ticket ? (
            <TicketCard ticket={ticket} compact />
          ) : query.isError ? (
            <ErrorState
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <Skeleton className="mx-auto aspect-square w-full max-w-72 rounded-xl" />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
