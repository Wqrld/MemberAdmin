import { useRouter } from "@tanstack/react-router"
import { FileQuestion, ShieldX } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ForbiddenRouteError } from "@/app/guards"
import { PublicLayout } from "@/app/layouts/public-layout"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Skeleton } from "@/components/ui/skeleton"
import { isApiError } from "@/lib/api-client"

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 items-center p-6">
      {children}
    </div>
  )
}

export function ForbiddenPage() {
  const { t } = useTranslation()
  return (
    <Centered>
      <EmptyState
        icon={ShieldX}
        title={t("forbidden.title")}
        description={t("forbidden.body")}
        action={<ButtonLink to="/">{t("actions.home")}</ButtonLink>}
      />
    </Centered>
  )
}

function NotFoundContent() {
  const { t } = useTranslation()
  return (
    <Centered>
      <EmptyState
        icon={FileQuestion}
        title={t("notFound.title")}
        description={t("notFound.body")}
        action={<ButtonLink to="/">{t("actions.home")}</ButtonLink>}
      />
    </Centered>
  )
}

/** Unknown URL: framed by the public layout, which adapts to signed-in visitors. */
export function NotFoundPage() {
  return (
    <PublicLayout>
      <NotFoundContent />
    </PublicLayout>
  )
}

/**
 * Default route error boundary. A thrown 403 (guard or API) keeps the session
 * and shows the 403 page; a 404 from a detail request is a route-level
 * not-found, not a toast; anything else gets the message, request id and retry.
 */
export function RouteErrorPage({
  error,
  reset,
}: {
  error: Error
  reset: () => void
}) {
  const router = useRouter()

  const body = (() => {
    if (error instanceof ForbiddenRouteError) return <ForbiddenPage />
    if (isApiError(error)) {
      if (error.status === 403 && error.code !== "mfa_required")
        return <ForbiddenPage />
      if (error.status === 404) return <NotFoundContent />
    }
    return (
      <Centered>
        <ErrorState
          error={error}
          onRetry={() => {
            reset()
            void router.invalidate()
          }}
        />
      </Centered>
    )
  })()

  return <div className="flex min-h-full flex-1 flex-col">{body}</div>
}

/** Matches the shape of a typical page so the swap does not jump. */
export function RoutePending() {
  return (
    <div
      className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-6"
      aria-busy
    >
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-48 w-full" />
    </div>
  )
}
