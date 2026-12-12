import * as React from "react"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  PERMISSIONS,
  expenseClaimActionAllowed,
  type ExpenseClaimDetail,
} from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { useSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import {
  useClaim,
  useExpenseCategories,
  useLinkableActivities,
  useOwnPayoutDetail,
} from "../api"
import {
  ClaimForm,
  type ActivityOption,
  type CommitteeOption,
} from "../components/claim-form"
import { formatDate } from "@/lib/format"

function Shell({
  back,
  title,
  description,
  children,
}: {
  back: { to: string; params?: Record<string, string>; label: string }
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 p-4 md:p-6">
      <Link
        to={back.to}
        params={back.params}
        className="flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {back.label}
      </Link>
      <PageHeader title={title} description={description} />
      {children}
    </div>
  )
}

function FormSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <Skeleton className="h-44 w-full rounded-xl" />
      <Skeleton className="h-80 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}

/** Profile (IBAN, committees), categories and linkable activities, plus the options derived from them. */
function useFormData(claim: ExpenseClaimDetail | undefined) {
  const { can } = useSession()
  const profile = useOwnPayoutDetail()
  const categories = useExpenseCategories()
  const committeesOn = useModule("committees")
  const activitiesOn =
    useModule("activities") && can(PERMISSIONS.ACTIVITIES_READ)
  const activities = useLinkableActivities(activitiesOn)

  const committees = React.useMemo<CommitteeOption[] | null>(() => {
    if (!committeesOn || !profile.data) return null
    const now = new Date().toISOString()
    const options = new Map<string, string>()
    for (const seat of profile.data.committees) {
      if (seat.startedAt <= now && (!seat.endedAt || seat.endedAt > now))
        options.set(seat.committeeId, seat.name)
    }
    // A member who has since left keeps the link the claim already has.
    if (
      claim?.committeeId &&
      claim.committeeName &&
      !options.has(claim.committeeId)
    )
      options.set(claim.committeeId, claim.committeeName)
    return [...options].map(([id, name]) => ({ id, name }))
  }, [committeesOn, profile.data, claim])

  const activityOptions = React.useMemo<ActivityOption[] | null>(() => {
    if (!activitiesOn || activities.isError) {
      return claim?.activityId && claim.activityTitle
        ? [{ id: claim.activityId, label: claim.activityTitle }]
        : null
    }
    const options: ActivityOption[] = (activities.data ?? []).map(
      (activity) => ({
        id: activity.id,
        label: `${activity.title} · ${formatDate(new Date(activity.startsAt), activity.timezone)}`,
      })
    )
    if (
      claim?.activityId &&
      claim.activityTitle &&
      !options.some((o) => o.id === claim.activityId)
    )
      options.unshift({ id: claim.activityId, label: claim.activityTitle })
    return options
  }, [activitiesOn, activities.data, activities.isError, claim])

  const error = profile.error ?? categories.error
  const pending =
    profile.isPending ||
    categories.isPending ||
    (activitiesOn && activities.isPending)
  return {
    error,
    pending,
    retry: () => {
      void profile.refetch()
      void categories.refetch()
    },
    profile: profile.data,
    categories: categories.data,
    committees,
    activities: activityOptions,
  }
}

export function NewClaimPage() {
  const { t } = useTranslation("expenses")
  const navigate = useNavigate()
  const data = useFormData(undefined)

  return (
    <Shell
      back={{ to: "/expenses", label: t("back") }}
      title={t("form.newTitle")}
      description={t("form.newDescription")}
    >
      {data.error ? (
        <ErrorState error={data.error} onRetry={data.retry} />
      ) : data.pending || !data.profile || !data.categories ? (
        <FormSkeleton />
      ) : data.categories.length === 0 ? (
        <Alert>
          <AlertDescription>{t("form.noCategories")}</AlertDescription>
        </Alert>
      ) : (
        <ClaimForm
          profile={data.profile}
          categories={data.categories}
          committees={data.committees}
          activities={data.activities}
          onSaved={(claim) =>
            void navigate({ to: "/expenses/$id", params: { id: claim.id } })
          }
          onCancel={() => void navigate({ to: "/expenses" })}
        />
      )}
    </Shell>
  )
}

export function EditClaimPage() {
  const { t } = useTranslation("expenses")
  const { id } = useParams({ strict: false }) as { id: string }
  const claim = useClaim(id)

  return claim.isError ? (
    <Shell
      back={{ to: "/expenses", label: t("back") }}
      title={t("title")}
      description=""
    >
      <ErrorState error={claim.error} onRetry={() => void claim.refetch()} />
    </Shell>
  ) : claim.isPending ? (
    <Shell
      back={{ to: "/expenses", label: t("back") }}
      title={t("title")}
      description=""
    >
      <FormSkeleton />
    </Shell>
  ) : (
    <EditClaim claim={claim.data} />
  )
}

function EditClaim({ claim }: { claim: ExpenseClaimDetail }) {
  const { t } = useTranslation("expenses")
  const navigate = useNavigate()
  const data = useFormData(claim)
  // Keep the version the member started editing: a background refetch must not reset the form.
  const [initial] = React.useState(claim)
  const toDetail = () =>
    void navigate({ to: "/expenses/$id", params: { id: claim.id } })

  return (
    <Shell
      back={{
        to: "/expenses/$id",
        params: { id: claim.id },
        label: claim.number,
      }}
      title={t("form.editTitle", { number: claim.number })}
      description={t("form.editDescription")}
    >
      {!expenseClaimActionAllowed(claim.status, "update") ? (
        <Alert>
          <AlertDescription className="flex flex-col items-start gap-3">
            {t("form.notEditable")}
            <ButtonLink to={`/expenses/${claim.id}`} variant="outline">
              {claim.number}
            </ButtonLink>
          </AlertDescription>
        </Alert>
      ) : data.error ? (
        <ErrorState error={data.error} onRetry={data.retry} />
      ) : data.pending || !data.profile || !data.categories ? (
        <FormSkeleton />
      ) : (
        <ClaimForm
          claim={initial}
          profile={data.profile}
          categories={data.categories}
          committees={data.committees}
          activities={data.activities}
          onSaved={toDetail}
          onCancel={toDetail}
        />
      )}
    </Shell>
  )
}
