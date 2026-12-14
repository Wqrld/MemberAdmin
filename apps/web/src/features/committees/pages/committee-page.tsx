import { Link, useParams } from "@tanstack/react-router"
import { ArrowLeft, Mail } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { useCommittee } from "@/features/admin-structure/api"
import { fmtDate } from "@/features/admin-members/lib"

const ORDER = ["CHAIR", "SECRETARY", "TREASURER", "MEMBER"]

export function CommitteePage() {
  const { t } = useTranslation("committees")
  const { id } = useParams({ strict: false }) as { id: string }
  const committee = useCommittee(id)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <Link
        to="/committees"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("back")}
      </Link>
      {committee.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : committee.isError ? (
        <ErrorState
          error={committee.error}
          onRetry={() => void committee.refetch()}
        />
      ) : (
        <>
          <PageHeader
            title={committee.data.name}
            description={committee.data.description ?? undefined}
            actions={
              committee.data.email ? (
                <a
                  href={`mailto:${committee.data.email}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium hover:bg-muted"
                >
                  <Mail className="size-4" aria-hidden />
                  {committee.data.email}
                </a>
              ) : null
            }
          />
          <section className="flex flex-col gap-2">
            <h2 className="font-heading text-base font-semibold">
              {t("members")}
            </h2>
            {committee.data.membersHidden ? (
              <p
                className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground"
                data-testid="committee-members-hidden"
              >
                {t("membersHidden", { count: committee.data.memberCount ?? 0 })}
              </p>
            ) : (
              (() => {
                const seats = committee.data.members
                  .filter((seat) => !seat.endedAt)
                  .sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role))
                return seats.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("noMembers")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {seats.map((seat) => (
                      <li
                        key={`${seat.memberId}-${seat.startedAt}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
                      >
                        <span className="font-medium">
                          {seat.firstName} {seat.lastName}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {t(`roles.${seat.role}`)} ·{" "}
                          {t("since", { date: fmtDate(seat.startedAt) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                )
              })()
            )}
          </section>
        </>
      )}
    </div>
  )
}
