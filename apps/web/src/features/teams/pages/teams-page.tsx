import { Link, Navigate } from "@tanstack/react-router"
import { ChevronRight, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useSession } from "@/app/session"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { PERMISSIONS } from "@memberadmin/contracts"
import { useMyTeams } from "../api"
import { NextAnswer } from "../components/quick-answer-card"

/** My teams. One team goes straight to the team: nobody wants a list of one. */
export function TeamsPage() {
  const { t } = useTranslation("teams")
  const { can } = useSession()
  const teams = useMyTeams()

  if (teams.data?.length === 1)
    return (
      <Navigate to="/teams/$id" params={{ id: teams.data[0]!.id }} replace />
    )

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("title")} description={t("description")} />
      {teams.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : teams.isError ? (
        <ErrorState error={teams.error} onRetry={() => void teams.refetch()} />
      ) : teams.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("list.emptyTitle")}
          description={t("list.emptyBody")}
          action={
            can(PERMISSIONS.GROUPS_WRITE) ? (
              <Link
                to="/admin/teams"
                className={buttonVariants({ className: "h-11" })}
              >
                {t("list.manage")}
              </Link>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {teams.data.map((team) => (
            <li
              key={team.id}
              className="flex flex-col gap-3 rounded-xl border bg-card p-4"
            >
              <Link
                to="/teams/$id"
                params={{ id: team.id }}
                className="group -m-1 flex items-center gap-3 rounded-lg p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-full bg-[var(--brand-ink)]"
                  style={
                    team.color ? { backgroundColor: team.color } : undefined
                  }
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-heading text-lg font-semibold group-hover:underline">
                      {team.name}
                    </span>
                    {team.myRole ? (
                      <Badge variant="secondary">
                        {t(`role.${team.myRole}`)}
                      </Badge>
                    ) : null}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {team.season.name} ·{" "}
                    {t("list.players", { count: team.rosterCount })}
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-5 text-muted-foreground"
                />
              </Link>
              {team.nextSession && team.myRole ? (
                <NextAnswer team={team} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
