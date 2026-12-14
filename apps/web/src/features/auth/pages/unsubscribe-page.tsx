import { useParams } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { ErrorState } from "@/components/error-state"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "@/lib/errors"
import { useUnsubscribe, useUnsubscribeInfo } from "../api"

/**
 * Confirm-style unsubscribe. The emailed link points at the API's own HTML page
 * (`/api/email/unsubscribe/:token`); this is the same flow inside the SPA, and
 * a GET never changes anything.
 */
export function UnsubscribePage() {
  const { t } = useTranslation("auth")
  const { token } = useParams({ strict: false }) as { token: string }
  const info = useUnsubscribeInfo(token)
  const unsubscribe = useUnsubscribe(token)

  if (info.isError)
    return (
      <ErrorState
        title={t("unsubscribe.failedTitle")}
        description={t("unsubscribe.failedBody")}
        className="bg-card"
      />
    )
  if (!info.data)
    return <Skeleton className="h-48 w-full rounded-xl" aria-busy />

  const done = unsubscribe.isSuccess || info.data.alreadyUnsubscribed
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{info.data.associationName}</CardTitle>
        <CardDescription>
          {done
            ? t("unsubscribe.done", { email: info.data.email })
            : t("unsubscribe.ask", { email: info.data.email })}
        </CardDescription>
      </CardHeader>
      {!done ? (
        <>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {t("unsubscribe.note")}
            </p>
            {unsubscribe.isError ? (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {errorMessage(unsubscribe.error)}
              </p>
            ) : null}
          </CardContent>
          <CardFooter>
            <Button
              className="w-full"
              disabled={unsubscribe.isPending}
              onClick={() => unsubscribe.mutate()}
            >
              {unsubscribe.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              {t("unsubscribe.confirm")}
            </Button>
          </CardFooter>
        </>
      ) : null}
    </Card>
  )
}
