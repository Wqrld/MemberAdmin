import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"

/**
 * The one error presentation: a message from the code map, the request id in
 * small print so a member can quote it, and a retry when one makes sense.
 */
export function ErrorState({
  title,
  description,
  error,
  onRetry,
  action,
  className,
}: {
  title?: string
  description?: string
  error?: unknown
  onRetry?: () => void
  action?: React.ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const requestId = isApiError(error) ? error.requestId : undefined

  return (
    <Empty className={className}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlert />
        </EmptyMedia>
        <EmptyTitle>{title ?? t("error.title")}</EmptyTitle>
        <EmptyDescription>
          {description ?? (error ? errorMessage(error) : t("error.body"))}
        </EmptyDescription>
      </EmptyHeader>
      {onRetry || action ? (
        <div className="flex flex-wrap justify-center gap-2">
          {onRetry ? (
            <Button variant="outline" onClick={onRetry}>
              {t("actions.retry")}
            </Button>
          ) : null}
          {action}
        </div>
      ) : null}
      {requestId ? (
        <p className="text-xs text-muted-foreground">
          {t("reference", { id: requestId })}
        </p>
      ) : null}
    </Empty>
  )
}
