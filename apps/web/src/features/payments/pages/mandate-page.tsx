import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { CircleCheck, Landmark } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { signMandateSchema } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { errorMessage, fieldErrors } from "@/lib/errors"
import { intlLocale } from "@/lib/i18n"
import { useOwnDetail, type OwnDetail } from "@/features/profile/api"
import {
  useMyMandate,
  useRevokeMyMandate,
  useSignMandate,
  type MyMandate,
} from "../api"

function day(value: string): string {
  return new Intl.DateTimeFormat(intlLocale(), {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(value))
}

export function MandatePage() {
  const { t } = useTranslation("payments")
  const mandate = useMyMandate()
  const own = useOwnDetail()
  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("mandate.title")}
        description={t("mandate.description")}
      />
      {mandate.isError ? (
        <ErrorState
          error={mandate.error}
          onRetry={() => void mandate.refetch()}
        />
      ) : !mandate.data || own.isPending ? (
        <Skeleton className="h-80 w-full rounded-xl" aria-busy />
      ) : mandate.data.mandate?.status === "ACTIVE" ? (
        <ActiveMandate data={mandate.data} />
      ) : !mandate.data.creditor.ready ? (
        <Alert>
          <Landmark />
          <AlertTitle>{t("mandate.unavailable")}</AlertTitle>
          <AlertDescription>{t("mandate.unavailableBody")}</AlertDescription>
        </Alert>
      ) : (
        <SignForm data={mandate.data} own={own.data ?? null} />
      )}
    </div>
  )
}

function ActiveMandate({ data }: { data: MyMandate }) {
  const { t } = useTranslation("payments")
  const revoke = useRevokeMyMandate()
  const [confirming, setConfirming] = React.useState(false)
  const m = data.mandate
  if (!m) return null
  const rows: [string, string][] = [
    [t("mandate.reference"), m.reference],
    [t("mandate.iban"), m.ibanMasked],
    [t("mandate.holder"), m.accountHolder],
    [t("mandate.signedOn"), day(m.signedAt)],
    [t("mandate.creditor"), data.creditor.name ?? "—"],
    [t("mandate.creditorId"), m.creditorId ?? data.creditor.creditorId ?? "—"],
  ]
  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <CircleCheck />
        <AlertTitle className="flex items-center gap-2">
          {t("mandate.active")}{" "}
          <Badge>
            {m.sequence === "FRST"
              ? t("mandate.first")
              : t("mandate.recurring")}
          </Badge>
        </AlertTitle>
        <AlertDescription>{t("mandate.activeBody")}</AlertDescription>
      </Alert>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl border bg-card p-4 text-sm">
        {rows.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right font-medium break-words">
              {value}
            </dd>
          </React.Fragment>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">{data.consentText}</p>
      <div>
        <Button variant="outline" onClick={() => setConfirming(true)}>
          {t("mandate.revoke")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("mandate.revokeTitle")}
        description={t("mandate.revokeBody")}
        confirmLabel={t("mandate.revoke")}
        pending={revoke.isPending}
        onConfirm={() =>
          revoke.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("mandate.revoked"))
              setConfirming(false)
            },
          })
        }
      />
    </div>
  )
}

interface Values {
  iban: string
  accountHolder: string
  bic: string
  consent: boolean
}

function SignForm({ data, own }: { data: MyMandate; own: OwnDetail | null }) {
  const { t } = useTranslation("payments")
  const sign = useSignMandate()
  const fullName = own
    ? [own.firstName, own.namePrefix, own.lastName].filter(Boolean).join(" ")
    : ""
  const form = useForm<Values>({
    resolver: zodResolver(signMandateSchema) as never,
    defaultValues: {
      iban: own?.iban ?? "",
      accountHolder: own?.accountHolder ?? fullName,
      bic: own?.bic ?? "",
      consent: false,
    },
  })
  const { register, control, formState } = form
  const { errors } = formState

  const onSubmit = form.handleSubmit((values) => {
    sign.mutate({ ...values, bic: values.bic || null } as never, {
      onSuccess: () => toast.success(t("mandate.signed")),
      onError: (error) => {
        const server = fieldErrors(error)
        const known = Object.keys(server).filter((path) => path in values)
        for (const path of known)
          form.setError(path as keyof Values, { message: server[path] })
        if (known.length === 0) toast.error(errorMessage(error))
      },
    })
  })

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">{t("mandate.intro")}</p>
      <FieldGroup>
        <Field data-invalid={!!errors.iban}>
          <FieldLabel htmlFor="mn-iban">{t("mandate.iban")}</FieldLabel>
          <Input
            id="mn-iban"
            autoComplete="off"
            inputMode="text"
            aria-invalid={!!errors.iban}
            {...register("iban")}
          />
          <FieldError errors={[errors.iban]} />
        </Field>
        <Field data-invalid={!!errors.accountHolder}>
          <FieldLabel htmlFor="mn-holder">{t("mandate.holder")}</FieldLabel>
          <Input
            id="mn-holder"
            autoComplete="name"
            aria-invalid={!!errors.accountHolder}
            {...register("accountHolder")}
          />
          <FieldError errors={[errors.accountHolder]} />
        </Field>
        <Field data-invalid={!!errors.bic}>
          <FieldLabel htmlFor="mn-bic">{t("mandate.bic")}</FieldLabel>
          <Input id="mn-bic" aria-invalid={!!errors.bic} {...register("bic")} />
          <FieldError errors={[errors.bic]} />
        </Field>
      </FieldGroup>

      <section
        aria-label={t("mandate.authorisation")}
        className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-4 text-sm"
      >
        <h2 className="font-heading font-semibold">
          {t("mandate.authorisation")}
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">{t("mandate.creditor")}</dt>
          <dd className="font-medium">{data.creditor.name}</dd>
          <dt className="text-muted-foreground">{t("mandate.creditorId")}</dt>
          <dd className="font-mono">{data.creditor.creditorId}</dd>
          <dt className="text-muted-foreground">{t("mandate.reference")}</dt>
          <dd className="text-muted-foreground">
            {t("mandate.referenceAfter")}
          </dd>
        </dl>
        <p>{data.consentText}</p>
        <Field orientation="horizontal" data-invalid={!!errors.consent}>
          <Controller
            control={control}
            name="consent"
            render={({ field }) => (
              <Checkbox
                id="mn-consent"
                checked={field.value}
                aria-invalid={!!errors.consent}
                onCheckedChange={(checked) => field.onChange(!!checked)}
              />
            )}
          />
          <FieldLabel htmlFor="mn-consent" className="font-medium">
            {t("mandate.agree")}
          </FieldLabel>
        </Field>
        <FieldError errors={[errors.consent]} />
      </section>

      <div>
        <Button type="submit" size="lg" disabled={sign.isPending}>
          {sign.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("mandate.sign")}
        </Button>
      </div>
    </form>
  )
}
