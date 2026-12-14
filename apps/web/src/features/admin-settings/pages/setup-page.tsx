import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useSetSetupHidden, useSetupStatus } from "../api"
import { SetupChecklist } from "../components/setup-checklist"

/** The checklist at its own address: reachable from the menu even after it was hidden on the overview. */
export function SetupPage() {
  const { t } = useTranslation("admin-settings")
  const status = useSetupStatus()
  const hide = useSetSetupHidden()
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <PageHeader
        title={t("setup.pageTitle")}
        description={t("setup.pageDescription")}
        actions={
          status.data && status.data.total > 0 ? (
            <Button
              variant="outline"
              className="min-h-11 sm:min-h-8"
              disabled={hide.isPending}
              onClick={() => hide.mutate(!status.data.hidden)}
            >
              {status.data.hidden ? t("setup.showOnOverview") : t("setup.hide")}
            </Button>
          ) : null
        }
      />
      {status.isError ? (
        <ErrorState
          error={status.error}
          onRetry={() => void status.refetch()}
        />
      ) : status.isPending ? (
        <Skeleton className="h-96 w-full rounded-xl" />
      ) : status.data.total === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
          {t("setup.nothing")}
        </p>
      ) : (
        <SetupChecklist status={status.data} variant="page" />
      )}
    </div>
  )
}
