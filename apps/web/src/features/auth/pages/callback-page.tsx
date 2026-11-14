import * as React from "react"
import { useRouter, useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { useRedeemLoginToken } from "@/features/auth/api"
import { safeRedirect } from "@/features/auth/session"
import { isApiError } from "@/lib/api-client"

/** Landing page for the emailed magic link: `/auth/callback?token=…`. */
export function CallbackPage() {
  const { t } = useTranslation("auth")
  const router = useRouter()
  const { token } = useSearch({ strict: false })
  const redeem = useRedeemLoginToken(token)
  const { data } = redeem

  React.useEffect(() => {
    if (!data) return
    // The server-supplied path wins; it is validated as same-origin first.
    const target = safeRedirect(data.redirectTo) ?? "/"
    if (data.session.status === "mfa") {
      void router.navigate({ to: "/login/mfa", search: { redirectTo: target } })
    } else {
      router.history.replace(target)
    }
  }, [data, router])

  if (!token || redeem.isError) {
    const description =
      redeem.isError && isApiError(redeem.error) && redeem.error.status >= 500
        ? undefined
        : token
          ? t("callback.failedBody")
          : t("callback.missingToken")
    return (
      <ErrorState
        title={t("callback.failedTitle")}
        {...(description ? { description } : { error: redeem.error })}
        action={<ButtonLink to="/login">{t("callback.requestNew")}</ButtonLink>}
        className="bg-card"
      />
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Spinner />
          {t("callback.signingIn")}
        </CardTitle>
      </CardHeader>
      <CardContent />
    </Card>
  )
}
