import { Link } from "@tanstack/react-router"
import { Mail, Users } from "lucide-react"
import { useTranslation } from "react-i18next"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { useCommitteeList } from "@/features/admin-structure/api"

export function CommitteesPage() {
  const { t } = useTranslation("committees")
  const list = useCommitteeList(false)
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader title={t("title")} description={t("description")} />
      {list.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("emptyTitle")}
          description={t("emptyBody")}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.data.map((committee) => (
            <li key={committee.id}>
              <Link
                to="/committees/$id"
                params={{ id: committee.id } as never}
                className="flex h-full flex-col gap-1.5 rounded-xl border p-4 transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="font-heading text-lg font-semibold">
                  {committee.name}
                </span>
                {committee.description ? (
                  <span className="line-clamp-3 text-sm text-muted-foreground">
                    {committee.description}
                  </span>
                ) : null}
                {committee.email ? (
                  <span className="mt-auto flex items-center gap-1.5 pt-2 text-sm">
                    <Mail className="size-3.5" aria-hidden />
                    {committee.email}
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
