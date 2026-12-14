import * as React from "react"
import { useRouter, useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage } from "@/lib/errors"
import { useAcceptInvite, useInvitePreview } from "../api"

/** `/invite/accept?token=…`: the link in the board invitation email. */
export function InvitePage() {
  const { t } = useTranslation("auth")
  const router = useRouter()
  const { token } = useSearch({ strict: false }) as { token?: string }
  const preview = useInvitePreview(token)
  const accept = useAcceptInvite()
  const [firstName, setFirstName] = React.useState("")
  const [lastName, setLastName] = React.useState("")
  const [error, setError] = React.useState<string>()

  if (!token || preview.isError) {
    return (
      <ErrorState
        title={t("invite.failedTitle")}
        description={t("invite.failedBody")}
        action={<ButtonLink to="/login">{t("invite.toLogin")}</ButtonLink>}
        className="bg-card"
      />
    )
  }
  if (!preview.data)
    return <Skeleton className="h-64 w-full rounded-xl" aria-busy />

  const invite = preview.data
  const needsName =
    !invite.existingMember && !(invite.firstName && invite.lastName)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (needsName && (!firstName.trim() || !lastName.trim())) {
      setError(t("invite.nameRequired"))
      return
    }
    setError(undefined)
    accept.mutate(
      {
        token: token!,
        ...(needsName
          ? { firstName: firstName.trim(), lastName: lastName.trim() }
          : {}),
      },
      {
        onSuccess: (session) => {
          if (session.status === "mfa")
            void router.navigate({ to: "/login/mfa", search: {} })
          else router.history.replace("/")
        },
        onError: (e) => setError(errorMessage(e)),
      }
    )
  }

  return (
    <Card>
      <form noValidate onSubmit={submit}>
        <CardHeader>
          <CardTitle className="text-lg">
            {t("invite.title", { name: invite.associationName })}
          </CardTitle>
          <CardDescription>
            {t(invite.existingMember ? "invite.bodyExisting" : "invite.body", {
              email: invite.email,
            })}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-sm font-medium">{t("invite.roles")}</p>
            <div className="flex flex-wrap gap-1.5">
              {invite.roleNames.map((name) => (
                <Badge key={name} variant="secondary">
                  {name}
                </Badge>
              ))}
            </div>
          </div>
          {needsName ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="inv-first">
                  {t("invite.firstName")}
                </FieldLabel>
                <Input
                  id="inv-first"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="inv-last">
                  {t("invite.lastName")}
                </FieldLabel>
                <Input
                  id="inv-last"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                />
              </Field>
            </div>
          ) : null}
          {error ? <FieldError>{error}</FieldError> : null}
        </CardContent>
        <CardFooter>
          <Button type="submit" className="w-full" disabled={accept.isPending}>
            {accept.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("invite.accept")}
          </Button>
        </CardFooter>
      </form>
    </Card>
  )
}
