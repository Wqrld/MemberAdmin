import * as React from "react"
import { Link } from "@tanstack/react-router"
import { zodResolver } from "@hookform/resolvers/zod"
import { MailCheck } from "lucide-react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { requestPasswordResetSchema } from "@memberadmin/contracts"
import type { z } from "zod"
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
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useRequestPasswordReset } from "@/features/auth/api"
import { errorMessage } from "@/lib/errors"

type Form = z.input<typeof requestPasswordResetSchema>

export function ForgotPasswordPage() {
  const { t } = useTranslation("auth")
  const request = useRequestPasswordReset()
  const [sentTo, setSentTo] = React.useState<string>()
  const form = useForm<Form>({
    resolver: zodResolver(requestPasswordResetSchema),
    defaultValues: { email: "" },
  })

  const back = (
    <Link
      to="/login"
      className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
    >
      {t("forgot.back")}
    </Link>
  )

  if (sentTo) {
    return (
      <Card>
        <CardHeader>
          <MailCheck className="mb-1 size-8 text-[var(--brand-ink)]" />
          <CardTitle className="text-lg">{t("forgot.sentTitle")}</CardTitle>
          <CardDescription>
            {t("forgot.sentBody", { email: sentTo })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col">{back}</CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("forgot.title")}</CardTitle>
        <CardDescription>{t("forgot.body")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          onSubmit={form.handleSubmit((values) =>
            request.mutate(values, {
              onSuccess: () => setSentTo(values.email.trim().toLowerCase()),
            })
          )}
        >
          <FieldGroup>
            <Field data-invalid={!!form.formState.errors.email}>
              <FieldLabel htmlFor="email">{t("login.email")}</FieldLabel>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                autoFocus
                aria-invalid={!!form.formState.errors.email}
                {...form.register("email")}
              />
              <FieldError errors={[form.formState.errors.email]} />
            </Field>
            {request.isError ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {errorMessage(request.error)}
                </AlertDescription>
              </Alert>
            ) : null}
            <Button type="submit" size="lg" disabled={request.isPending}>
              {request.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("forgot.send")}
            </Button>
            {back}
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
