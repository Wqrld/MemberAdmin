import * as React from "react"
import { Link, useRouter, useSearch } from "@tanstack/react-router"
import { zodResolver } from "@hookform/resolvers/zod"
import { MailCheck } from "lucide-react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import {
  passwordLoginSchema,
  requestLoginLinkSchema,
} from "@memberadmin/contracts"
import type { z } from "zod"
import { useTenant } from "@/app/tenant"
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
import { usePasswordLogin, useRequestLoginLink } from "@/features/auth/api"
import { safeRedirect } from "@/features/auth/session"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"

type LinkForm = z.input<typeof requestLoginLinkSchema>
type PasswordForm = z.input<typeof passwordLoginSchema>

function LinkLogin({
  redirectTo,
  onSent,
}: {
  redirectTo?: string
  onSent: (email: string) => void
}) {
  const { t } = useTranslation("auth")
  const request = useRequestLoginLink()
  const form = useForm<LinkForm>({
    resolver: zodResolver(requestLoginLinkSchema),
    defaultValues: { email: "" },
  })

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit((values) =>
        request.mutate(
          { email: values.email, redirectTo },
          { onSuccess: () => onSent(values.email.trim().toLowerCase()) }
        )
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
            placeholder={t("login.emailPlaceholder")}
            aria-invalid={!!form.formState.errors.email}
            {...form.register("email")}
          />
          <FieldError errors={[form.formState.errors.email]} />
        </Field>
        {request.isError &&
        !(isApiError(request.error) && request.error.status === 429) ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(request.error)}</AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" size="lg" disabled={request.isPending}>
          {request.isPending ? <Spinner data-icon="inline-start" /> : null}
          {request.isPending ? t("login.sending") : t("login.sendLink")}
        </Button>
      </FieldGroup>
    </form>
  )
}

function PasswordLogin({ redirectTo }: { redirectTo?: string }) {
  const { t } = useTranslation("auth")
  const router = useRouter()
  const login = usePasswordLogin()
  const form = useForm<PasswordForm>({
    resolver: zodResolver(passwordLoginSchema),
    defaultValues: { email: "", password: "" },
  })

  const onSubmit = form.handleSubmit((values) =>
    login.mutate(values, {
      onSuccess: (session) => {
        if (session.status === "mfa") {
          void router.navigate({ to: "/login/mfa", search: { redirectTo } })
        } else {
          router.history.replace(redirectTo ?? "/")
        }
      },
    })
  )

  const wrongCredentials =
    login.isError && isApiError(login.error) && login.error.status === 401

  return (
    <form noValidate onSubmit={onSubmit}>
      <FieldGroup>
        <Field data-invalid={!!form.formState.errors.email}>
          <FieldLabel htmlFor="pw-email">{t("login.email")}</FieldLabel>
          <Input
            id="pw-email"
            type="email"
            autoComplete="username"
            autoFocus
            aria-invalid={!!form.formState.errors.email}
            {...form.register("email")}
          />
          <FieldError errors={[form.formState.errors.email]} />
        </Field>
        <Field data-invalid={!!form.formState.errors.password}>
          <FieldLabel htmlFor="password">{t("login.password")}</FieldLabel>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            aria-invalid={!!form.formState.errors.password}
            {...form.register("password")}
          />
          <FieldError errors={[form.formState.errors.password]} />
        </Field>
        {login.isError &&
        !(isApiError(login.error) && login.error.status === 429) ? (
          <Alert variant="destructive">
            <AlertDescription>
              {wrongCredentials
                ? t("login.invalidCredentials")
                : errorMessage(login.error)}
            </AlertDescription>
          </Alert>
        ) : null}
        <Button type="submit" size="lg" disabled={login.isPending}>
          {login.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("login.signIn")}
        </Button>
        <Link
          to="/forgot-password"
          className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {t("login.forgot")}
        </Link>
      </FieldGroup>
    </form>
  )
}

/** Magic link first; the password form is an alternative, only when the association enables it. */
export function LoginPage() {
  const { t } = useTranslation("auth")
  const tenant = useTenant()
  const search = useSearch({ strict: false })
  const redirectTo = safeRedirect(search.redirectTo)
  const [mode, setMode] = React.useState<"link" | "password">("link")
  const [sentTo, setSentTo] = React.useState<string>()

  if (sentTo) {
    return (
      <Card>
        <CardHeader>
          <MailCheck className="mb-1 size-8 text-[var(--brand-ink)]" />
          <CardTitle className="text-lg">{t("login.inboxTitle")}</CardTitle>
          <CardDescription>
            {t("login.inboxBody", { email: sentTo })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="ghost" onClick={() => setSentTo(undefined)}>
            {t("login.otherEmail")}
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{t("login.title")}</CardTitle>
        {mode === "link" ? (
          <CardDescription>{t("login.subtitle")}</CardDescription>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {mode === "link" ? (
          <LinkLogin
            {...(redirectTo ? { redirectTo } : {})}
            onSent={setSentTo}
          />
        ) : (
          <PasswordLogin {...(redirectTo ? { redirectTo } : {})} />
        )}
        {tenant.features.passwordLogin ? (
          <Button
            variant="ghost"
            onClick={() => setMode(mode === "link" ? "password" : "link")}
          >
            {mode === "link" ? t("login.usePassword") : t("login.useLink")}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  )
}
