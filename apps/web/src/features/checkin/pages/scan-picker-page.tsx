import * as React from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import { ChevronRight, MapPin, ScanLine, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatWhen } from "@/lib/format"
import { useCheckInActivities } from "../api"

/**
 * `/scan`: which door are you on? Lists what the check-in rules let this
 * person run (now-ish); with exactly one, it goes straight to the scanner.
 */
export function ScanPickerPage() {
  const { t } = useTranslation("checkin")
  const navigate = useNavigate()
  const query = useCheckInActivities()
  const items = query.data ?? []
  const only = query.isSuccess && items.length === 1 ? items[0] : undefined

  React.useEffect(() => {
    if (only)
      void navigate({
        to: "/scan/$id",
        params: { id: only.id } as never,
        replace: true,
      })
  }, [only, navigate])

  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background/95 px-2 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
        <Link
          to="/"
          className={buttonVariants({
            variant: "ghost",
            size: "icon-lg",
            className: "size-11 shrink-0",
          })}
          aria-label={t("scan.close")}
        >
          <X className="size-5" />
        </Link>
        <h1 className="py-3 font-heading text-base font-semibold">
          {t("scan.title")}
        </h1>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-col gap-3 p-4">
        {query.isPending || only ? (
          <div className="flex flex-col gap-3" aria-busy>
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
          </div>
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={ScanLine}
            title={t("picker.empty.title")}
            description={t("picker.empty.body")}
          />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {t("picker.description")}
            </p>
            <ul className="flex flex-col gap-2">
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    to="/scan/$id"
                    params={{ id: item.id } as never}
                    className="flex min-h-20 items-center gap-3 rounded-xl border bg-card p-4 hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {item.title}
                      </span>
                      <span className="block text-sm text-muted-foreground capitalize">
                        {formatWhen(
                          new Date(item.startsAt),
                          new Date(item.endsAt),
                          item.timezone
                        )}
                      </span>
                      {item.locationName ? (
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="size-3" aria-hidden />
                          {item.locationName}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      <span className="block font-heading text-xl font-semibold">
                        {item.totals.arrivedPeople + item.totals.walkInGuests}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t("counter.ofExpected", {
                          count: item.totals.expectedPeople,
                        })}
                      </span>
                    </span>
                    <ChevronRight
                      className="size-5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  )
}
