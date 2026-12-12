import { Link } from "@tanstack/react-router"
import { ChevronRight, Plus, ReceiptEuro } from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERMISSIONS, type ExpenseClaimSummary } from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { formatMoney } from "@/lib/format"
import { useMyClaims } from "../api"
import { ClaimStatusBadge } from "../components/status-badge"
import { formatMomentDay } from "../lib/dates"

export function ExpensesPage() {
  const { t } = useTranslation("expenses")
  const { can } = useSession()
  const claims = useMyClaims()
  const items = claims.data?.pages.flatMap((page) => page.items) ?? []
  const canSubmit = can(PERMISSIONS.EXPENSES_SUBMIT)

  const newButton = canSubmit ? (
    <ButtonLink to="/expenses/new">
      <Plus data-icon="inline-start" />
      {t("new")}
    </ButtonLink>
  ) : null

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={items.length > 0 ? newButton : null}
      />

      {claims.isError ? (
        <ErrorState
          error={claims.error}
          onRetry={() => void claims.refetch()}
        />
      ) : claims.isPending ? (
        <div className="flex flex-col gap-2" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ReceiptEuro />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.body")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <ol className="flex w-full max-w-sm flex-col gap-2 text-left text-sm text-muted-foreground">
              {(["step1", "step2", "step3"] as const).map((step, index) => (
                <li key={step} className="flex gap-3">
                  <span
                    aria-hidden
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-foreground tabular-nums"
                  >
                    {index + 1}
                  </span>
                  <span className="pt-0.5">{t(`empty.${step}`)}</span>
                </li>
              ))}
            </ol>
            {newButton}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
            {items.map((claim) => (
              <li key={claim.id}>
                <ClaimRow claim={claim} />
              </li>
            ))}
          </ul>
          {claims.hasNextPage ? (
            <Button
              variant="outline"
              className="self-center"
              disabled={claims.isFetchingNextPage}
              onClick={() => void claims.fetchNextPage()}
            >
              {claims.isFetchingNextPage ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              {t("list.loadMore")}
            </Button>
          ) : null}
        </>
      )}
    </div>
  )
}

function ClaimRow({ claim }: { claim: ExpenseClaimSummary }) {
  const { t } = useTranslation("expenses")
  return (
    <Link
      to="/expenses/$id"
      params={{ id: claim.id }}
      className="flex min-h-16 items-center gap-2 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* The title gets the width; only the amount sits beside it. */}
        <div className="flex items-baseline gap-3">
          <span className="min-w-0 flex-1 truncate font-medium">
            {claim.description}
          </span>
          <span className="shrink-0 font-heading font-semibold tabular-nums">
            {formatMoney(claim.totalCents, claim.currency)}
          </span>
        </div>
        {/* Separate items with a gap, so a wrap never leaves a dangling separator. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <ClaimStatusBadge status={claim.status} />
          <span className="tabular-nums">{claim.number}</span>
          <span>
            {t("list.submittedOn", {
              date: formatMomentDay(claim.submittedAt),
            })}
          </span>
          <span>{t("list.lines", { count: claim.lineCount })}</span>
        </div>
        {claim.status === "RETURNED" ? (
          <span className="text-sm font-medium">{t("list.actionNeeded")}</span>
        ) : null}
      </div>
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
    </Link>
  )
}
