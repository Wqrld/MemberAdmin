import { Link, useParams } from "@tanstack/react-router"
import {
  CircleCheck,
  CircleX,
  Clock,
  Hourglass,
  MapPin,
  TicketX,
  Users,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { useTenant } from "@/app/tenant"
import { BrandMark } from "@/components/brand-mark"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { LanguageSwitch } from "@/components/language-switch"
import { OfflineBanner } from "@/components/offline-banner"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"
import { formatWhen } from "@/lib/format"
import { cn } from "@/lib/utils"
import { usePublicTicket, type PublicTicketView } from "../api"
import { TicketQr } from "../components/ticket-qr"
import { useWakeLock } from "../lib/use-wake-lock"

/**
 * `/ticket/:token`: the page behind the link in the confirmation email. Works
 * signed out (the token is the capability) and shows the first name only, so
 * a forwarded link or a glance over a shoulder gives nothing away.
 */
export function PublicTicketPage() {
  const { t } = useTranslation("checkin")
  const tenant = useTenant()
  const { token = "" } = useParams({ strict: false }) as { token?: string }
  const query = usePublicTicket(token)
  const ticket = query.data
  useWakeLock(!!ticket && ticket.state === "VALID")

  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <header className="flex h-14 items-center gap-3 border-b bg-background px-4">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <BrandMark name={tenant.name} logoUrl={tenant.branding.logoUrl} />
          <span className="truncate font-medium">{tenant.name}</span>
        </Link>
        <div className="ml-auto">
          <LanguageSwitch />
        </div>
      </header>
      <OfflineBanner />
      <main className="flex flex-1 flex-col items-center px-4 py-6">
        <div className="w-full max-w-sm">
          {query.isPending ? (
            <div
              className="flex flex-col items-center gap-4 rounded-2xl border bg-card p-6"
              aria-busy
            >
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-8 w-3/4" />
              <Skeleton className="aspect-square w-full max-w-72 rounded-xl" />
            </div>
          ) : query.isError || !ticket ? (
            isApiError(query.error) && query.error.status === 404 ? (
              <EmptyState
                icon={TicketX}
                title={t("public.notFound.title")}
                description={t("public.notFound.body")}
              />
            ) : (
              <ErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
              />
            )
          ) : (
            <TicketBody ticket={ticket} />
          )}
        </div>
      </main>
    </div>
  )
}

const STATE_STYLE: Record<
  PublicTicketView["state"],
  { icon: typeof CircleCheck; className: string }
> = {
  VALID: { icon: CircleCheck, className: "" },
  CHECKED_IN: {
    icon: CircleCheck,
    className:
      "border-emerald-600/30 bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100",
  },
  WAITLISTED: {
    icon: Hourglass,
    className:
      "border-amber-600/30 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  },
  CANCELLED: {
    icon: CircleX,
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  },
  ACTIVITY_CANCELLED: {
    icon: CircleX,
    className: "border-destructive/30 bg-destructive/10 text-destructive",
  },
}

function TicketBody({ ticket }: { ticket: PublicTicketView }) {
  const { t } = useTranslation("checkin")
  const usable = ticket.state === "VALID" || ticket.state === "CHECKED_IN"
  const style = STATE_STYLE[ticket.state] ?? STATE_STYLE.VALID
  const StateIcon = style.icon

  return (
    <article
      className="flex flex-col items-center gap-5 rounded-2xl border bg-card p-5 text-center shadow-sm"
      aria-labelledby="ticket-holder"
    >
      <div className="flex flex-col gap-1">
        {ticket.firstName ? (
          <p className="text-sm text-muted-foreground">
            {t("public.ticketFor")}
          </p>
        ) : null}
        <h1
          id="ticket-holder"
          className="font-heading text-3xl font-semibold tracking-tight text-balance"
        >
          {/* Null in privacy mode: no name on a page anyone with the link can open. */}
          {ticket.firstName ?? t("public.yourTicket")}
        </h1>
      </div>

      {ticket.state !== "VALID" ? (
        <p
          role="status"
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium",
            style.className
          )}
        >
          <StateIcon className="size-4 shrink-0" aria-hidden />
          {t(`public.state.${ticket.state}`)}
        </p>
      ) : null}

      {usable ? (
        <TicketQr
          value={ticket.qrPayload}
          label={t("ticket.qrLabel", { title: ticket.activityTitle })}
        />
      ) : null}

      <div className="flex w-full flex-col gap-2 border-t pt-4 text-left">
        <h2 className="font-heading text-lg font-semibold text-balance">
          {ticket.activityTitle}
        </h2>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" aria-hidden />
          <span className="capitalize">
            {formatWhen(
              new Date(ticket.startsAt),
              new Date(ticket.endsAt),
              ticket.timezone
            )}
          </span>
        </p>
        {ticket.locationName ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <MapPin className="size-4 shrink-0" aria-hidden />
            {ticket.locationName}
          </p>
        ) : null}
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users className="size-4 shrink-0" aria-hidden />
          {ticket.expectedCount > 1
            ? t("ticket.party", { count: ticket.expectedCount })
            : t("ticket.justYou")}
        </p>
      </div>
      {usable ? (
        <p className="text-xs text-muted-foreground">{t("public.hint")}</p>
      ) : null}
    </article>
  )
}
