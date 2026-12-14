import * as React from "react"
import { useTranslation } from "react-i18next"
import { Download, FileSignature, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import type { DpaSignatureView } from "@memberadmin/contracts"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { fmtDateTime } from "@/features/admin-members/lib"
import { errorMessage } from "@/lib/errors"
import { useDpa, useSignDpa } from "../api"

export function DataPage() {
  const { t, i18n } = useTranslation("admin-board")
  const locale = i18n.language === "nl" ? "nl" : "en"
  const dpa = useDpa(locale)
  const sign = useSignDpa()
  const [name, setName] = React.useState("")
  const [title, setTitle] = React.useState("")
  const [accept, setAccept] = React.useState(false)
  const [error, setError] = React.useState<string>()

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!dpa.data) return
    if (name.trim().length < 2) return setError(t("data.errors.name"))
    if (!accept) return setError(t("data.errors.accept"))
    setError(undefined)
    sign.mutate(
      {
        version: dpa.data.currentVersion,
        signerName: name.trim(),
        ...(title.trim() ? { signerTitle: title.trim() } : {}),
        accept: true,
      },
      {
        onSuccess: () => toast.success(t("data.signedToast")),
        onError: (e) => setError(errorMessage(e)),
      }
    )
  }

  const signatures: DpaSignatureView[] = dpa.data
    ? [...(dpa.data.signature ? [dpa.data.signature] : []), ...dpa.data.history]
    : []

  return (
    <div className="flex w-full max-w-4xl min-w-0 flex-col gap-5">
      <PageHeader title={t("data.title")} description={t("data.description")} />

      <Card>
        <CardHeader>
          <CardTitle>{t("data.exportTitle")}</CardTitle>
          <CardDescription>{t("data.exportBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ButtonLink to="/admin/exports" variant="outline">
            <Download data-icon="inline-start" />
            {t("data.exportCta")}
          </ButtonLink>
        </CardContent>
      </Card>

      {dpa.isError ? (
        <ErrorState error={dpa.error} onRetry={() => void dpa.refetch()} />
      ) : !dpa.data ? (
        <Skeleton className="h-64 w-full rounded-xl" aria-busy />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{dpa.data.text.title}</CardTitle>
              <CardDescription>
                {t("data.version", { version: dpa.data.currentVersion })} ·{" "}
                {t("data.effectiveFrom", { date: dpa.data.text.effectiveFrom })}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div
                tabIndex={0}
                role="region"
                aria-label={dpa.data.text.title}
                className="max-h-96 overflow-y-auto rounded-lg border p-4"
              >
                {dpa.data.text.sections.map((section, index) => (
                  <section key={index} className="mb-4 last:mb-0">
                    <h3 className="mb-1 font-medium">{section.heading}</h3>
                    <p className="text-sm whitespace-pre-line text-muted-foreground">
                      {section.body}
                    </p>
                  </section>
                ))}
              </div>
            </CardContent>
          </Card>

          {dpa.data.signed && dpa.data.signature ? (
            <Alert>
              <ShieldCheck />
              <AlertTitle>{t("data.signedTitle")}</AlertTitle>
              <AlertDescription>
                {t("data.signedBody", {
                  name: dpa.data.signature.signerName,
                  date: fmtDateTime(dpa.data.signature.signedAt),
                })}
              </AlertDescription>
            </Alert>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>{t("data.signTitle")}</CardTitle>
                <CardDescription>{t("data.signBody")}</CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  noValidate
                  onSubmit={submit}
                  className="flex flex-col gap-4"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="dpa-name">
                        {t("data.signerName")}
                      </FieldLabel>
                      <Input
                        id="dpa-name"
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="dpa-title">
                        {t("data.signerTitle")}
                      </FieldLabel>
                      <Input
                        id="dpa-title"
                        placeholder={t("data.signerTitlePlaceholder")}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field orientation="horizontal">
                    <Checkbox
                      id="dpa-accept"
                      checked={accept}
                      onCheckedChange={(c) => setAccept(c === true)}
                    />
                    <FieldLabel htmlFor="dpa-accept" className="font-normal">
                      {t("data.accept", { version: dpa.data.currentVersion })}
                    </FieldLabel>
                  </Field>
                  {error ? <FieldError>{error}</FieldError> : null}
                  <div>
                    <Button type="submit" disabled={sign.isPending}>
                      {sign.isPending ? (
                        <Spinner data-icon="inline-start" />
                      ) : (
                        <FileSignature data-icon="inline-start" />
                      )}
                      {t("data.sign")}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {signatures.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle>{t("data.signatures")}</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-2">
                  {signatures.map((signature) => (
                    <li
                      key={signature.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
                    >
                      <div className="min-w-0 text-sm">
                        <div className="font-medium">
                          {signature.signerName}
                          {signature.signerTitle
                            ? `, ${signature.signerTitle}`
                            : ""}
                        </div>
                        <div className="text-muted-foreground">
                          {t("data.version", { version: signature.version })} ·{" "}
                          {fmtDateTime(signature.signedAt)}
                        </div>
                      </div>
                      <a
                        href={signature.pdfUrl}
                        download
                        className={buttonVariants({
                          variant: "outline",
                          size: "sm",
                        })}
                      >
                        <Download data-icon="inline-start" />
                        {t("data.pdf")}
                      </a>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </>
      )}
    </div>
  )
}
