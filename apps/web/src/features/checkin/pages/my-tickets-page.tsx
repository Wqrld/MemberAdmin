import { Ticket } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { useMyTickets } from "../api"
import { TicketCard } from "../components/ticket-card"

/** `/tickets`: every entry ticket the member holds, soonest first. */
export function MyTicketsPage() {
  const { t } = useTranslation("checkin")
  const query = useMyTickets()

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("mine.title")} description={t("mine.description")} />
      {query.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2" aria-busy>
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="hidden h-96 rounded-xl sm:block" />
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.length === 0 ? (
        <EmptyState
          icon={Ticket}
          title={t("mine.empty.title")}
          description={t("mine.empty.body")}
          action={
            <ButtonLink to="/agenda">{t("mine.empty.action")}</ButtonLink>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {query.data.map((ticket) => (
            <li key={ticket.signupId}>
              <TicketCard ticket={ticket} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
