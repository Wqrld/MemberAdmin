import { Link, useSearch } from "@tanstack/react-router"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQueryClient } from "@tanstack/react-query"
import { CircleCheck } from "lucide-react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { resetPasswordSchema } from "@memberadmin/contracts"
import type { z } from "zod"
import { useTenant } from "@/app/tenant"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useResetPassword } from "@/features/auth/api"
import { sessionQuery } from "@/features/auth/session"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"

// The token comes from the URL, not from the user, so the form only owns the password.
const formSchema = resetPasswordSchema.pick({ newPassword: true })
type Form = z.input<typeof formSchema>

/** Landing page for the emailed reset link: `/auth/reset-password?token=…`. */
export function ResetPasswordPage() {
  const { t } = useTranslation("auth")
  const { tenantId } = useTenant()
  const queryClient = useQueryClient()
  const { token } = useSearch({ strict: false })
  const reset = useResetPassword()
  const form = useForm<Form>({
    resolver: zodResolver(formSchema),
    defaultValues: { newPassword: "" },
  })

  if (!token) {
    return (
      <ErrorState
        className="bg-card"
        title={t("reset.title")}
        description={t("reset.missingToken")}
        action={
          <ButtonLink to="/forgot-password">{t("reset.requestNew")}</ButtonLink>
        }
      />
    )
  }

  if (reset.isSuccess) {
    return (
      <Card>
        <CardHeader>
          <CircleCheck className="mb-1 size-8 text-[var(--brand-ink)]" />
          <CardTitle className="text-lg">{t("reset.successTitle")}</CardTitle>
          <CardDescription>{t("reset.successBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ButtonLink to="/login" size="lg" className="w-full">
            {t("login.signIn")}
          </ButtonLink>
        </CardContent>
      </Card>
    )
  }

  const tokenRejected =
    reset.isError &&
    isApiError(reset.error) &&
    reset.error.code === "invalid_token"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("reset.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          onSubmit={form.handleSubmit((values) =>
            reset.mutate(
              { token, newPassword: values.newPassword },
              {
                // Every other session was revoked server-side; re-read ours.
                onSuccess: () =>
                  void queryClient.invalidateQueries({
                    queryKey: sessionQuery(tenantId).queryKey,
                  }),
              }
            )
          )}
        >
          <FieldGroup>
            <Field data-invalid={!!form.formState.errors.newPassword}>
              <FieldLabel htmlFor="new-password">
                {t("reset.newPassword")}
              </FieldLabel>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                autoFocus
                aria-invalid={!!form.formState.errors.newPassword}
                {...form.register("newPassword")}
              />
              <FieldDescription>{t("reset.hint")}</FieldDescription>
              <FieldError errors={[form.formState.errors.newPassword]} />
            </Field>
            {reset.isError ? (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-col gap-2">
                  {tokenRejected
                    ? t("reset.invalidToken")
                    : errorMessage(reset.error)}
                  {tokenRejected ? (
                    <Link
                      to="/forgot-password"
                      className="underline underline-offset-4"
                    >
                      {t("reset.requestNew")}
                    </Link>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}
            <Button type="submit" size="lg" disabled={reset.isPending}>
              {reset.isPending ? <Spinner data-icon="inline-start" /> : null}
              {reset.isPending ? t("reset.saving") : t("reset.save")}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
