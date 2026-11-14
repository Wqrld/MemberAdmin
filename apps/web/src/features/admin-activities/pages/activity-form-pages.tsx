import { useParams } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Link } from "@tanstack/react-router"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useActivity } from "@/features/activities/api"
import { ActivityForm } from "../components/activity-form"
import { TicketTypesEditor } from "@/features/tickets/components/ticket-types-editor"

function Frame({
  title,
  description,
  back,
  children,
}: {
  title: string
  description?: string
  back: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <div>{back}</div>
      <PageHeader title={title} description={description} />
      {children}
    </div>
  )
}

export function NewActivityPage() {
  const { t } = useTranslation("admin-activities")
  return (
    <Frame
      title={t("form.newTitle")}
      description={t("form.newDescription")}
      back={
        <ButtonLink to="/admin/activities" variant="ghost" size="sm">
          <ArrowLeft data-icon="inline-start" />
          {t("title")}
        </ButtonLink>
      }
    >
      <ActivityForm mode="single" />
    </Frame>
  )
}

export function NewSeriesPage() {
  const { t } = useTranslation("admin-activities")
  return (
    <Frame
      title={t("series.title")}
      description={t("series.description")}
      back={
        <ButtonLink to="/admin/activities" variant="ghost" size="sm">
          <ArrowLeft data-icon="inline-start" />
          {t("title")}
        </ButtonLink>
      }
    >
      <ActivityForm mode="series" />
    </Frame>
  )
}

export function EditActivityPage() {
  const { t } = useTranslation("admin-activities")
  const { id = "" } = useParams({ strict: false }) as { id?: string }
  const query = useActivity(id)
  return (
    <Frame
      title={t("form.editTitle")}
      back={
        <Button
          nativeButton={false}
          variant="ghost"
          size="sm"
          render={
            <Link to="/admin/activities/$id" params={{ id } as never} />
          }
        >
          <ArrowLeft data-icon="inline-start" />
          {query.data?.title ?? t("title")}
        </Button>
      }
    >
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <div className="flex flex-col gap-4" aria-busy>
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <ActivityForm mode="single" activity={query.data} />
          <TicketTypesEditor activityId={query.data.id} timezone={query.data.timezone} />
        </>
      )}
    </Frame>
  )
}
