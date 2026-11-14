import * as React from "react"
import { useRouter, useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp"
import { Spinner } from "@/components/ui/spinner"
import { useLogout, useVerifyTotp } from "@/features/auth/api"
import { safeRedirect } from "@/features/auth/session"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"

/** Second step for a member whose session is signed in but `mfaSatisfied` is false. */
export function MfaPage() {
  const { t } = useTranslation("auth")
  const router = useRouter()
  const search = useSearch({ strict: false })
  const verify = useVerifyTotp()
  const logout = useLogout()
  const [recovery, setRecovery] = React.useState(false)
  const [code, setCode] = React.useState("")

  const submit = (value: string) => {
    verify.mutate(
      { code: value.trim(), recovery },
      {
        onSuccess: () =>
          router.history.replace(safeRedirect(search.redirectTo) ?? "/"),
        onError: () => setCode(""),
      }
    )
  }

  const rejected =
    verify.isError &&
    isApiError(verify.error) &&
    verify.error.status < 500 &&
    verify.error.status !== 429

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("mfa.title")}</CardTitle>
        <CardDescription>
          {recovery ? t("mfa.recoveryBody") : t("mfa.body")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {recovery ? (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              submit(code)
            }}
          >
            <Field>
              <FieldLabel htmlFor="recovery">
                {t("mfa.recoveryLabel")}
              </FieldLabel>
              <Input
                id="recovery"
                autoComplete="one-time-code"
                autoFocus
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </Field>
            <Button
              type="submit"
              size="lg"
              disabled={verify.isPending || code.length < 8}
            >
              {verify.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("mfa.verify")}
            </Button>
          </form>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <InputOTP
              maxLength={6}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={setCode}
              onComplete={submit}
              disabled={verify.isPending}
              aria-label={t("mfa.title")}
            >
              <InputOTPGroup>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <InputOTPSlot
                    key={index}
                    index={index}
                    className="size-10 text-base"
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
            {verify.isPending ? (
              <Spinner className="text-muted-foreground" />
            ) : null}
          </div>
        )}

        {verify.isError ? (
          <Alert variant="destructive">
            <AlertDescription>
              {rejected ? t("mfa.invalidCode") : errorMessage(verify.error)}
            </AlertDescription>
          </Alert>
        ) : null}

        <Button
          variant="ghost"
          onClick={() => {
            setRecovery(!recovery)
            setCode("")
            verify.reset()
          }}
        >
          {recovery ? t("mfa.useCode") : t("mfa.useRecovery")}
        </Button>
        <Button
          variant="link"
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
        >
          {t("mfa.otherAccount")}
        </Button>
      </CardContent>
    </Card>
  )
}
