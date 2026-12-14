import * as React from "react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { ResignationView } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { intlLocale } from "@/lib/i18n"
import {
  useOwnResignation,
  useRequestResignation,
  useWithdrawResignation,
} from "../api"
import { ResignTabNote } from "@/features/billing/components/resign-tab-note"

function day(iso: string): string {
  return new Intl.DateTimeFormat(intlLocale(), { dateStyle: "long" }).format(
    new Date(iso)
  )
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

export function ResignPage() {
  const { t } = useTranslation("profile")
  const query = useOwnResignation()

  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("resign.title")}
        description={t("resign.description")}
      />
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Skeleton className="h-64 w-full rounded-xl" aria-busy />
      ) : query.data.resignation &&
        ["PENDING", "APPROVED"].includes(query.data.resignation.status) ? (
        <PendingRequest request={query.data.resignation} />
      ) : (
        <>
          {query.data.resignation ? (
            <LastOutcome request={query.data.resignation} />
          ) : null}
          <RequestForm />
        </>
      )}
    </div>
  )
}

function LastOutcome({ request }: { request: ResignationView }) {
  const { t } = useTranslation("profile")
  if (request.status === "WITHDRAWN") return null
  return (
    <Alert>
      <AlertTitle>{t(`resign.outcome.${request.status}`)}</AlertTitle>
      {request.decisionNote ? (
        <AlertDescription>{request.decisionNote}</AlertDescription>
      ) : null}
    </Alert>
  )
}

function OpenInvoicesNote() {
  const { t } = useTranslation("profile")
  return (
    <>
      <p className="text-sm text-muted-foreground">{t("resign.invoices")}</p>
      <ResignTabNote />
    </>
  )
}

function PendingRequest({ request }: { request: ResignationView }) {
  const { t } = useTranslation("profile")
  const withdraw = useWithdrawResignation()
  const [confirm, setConfirm] = React.useState(false)
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-heading text-lg font-semibold">
          {t("resign.pendingTitle")}
        </h2>
        <Badge variant="secondary">
          {t(`resign.status.${request.status}`)}
        </Badge>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t("resign.endDate")}</dt>
          <dd className="font-medium">
            {day(request.effectiveAt ?? request.desiredEndDate)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("resign.requestedOn")}</dt>
          <dd className="font-medium">{day(request.createdAt)}</dd>
        </div>
        {request.reason ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t("resign.reason")}</dt>
            <dd className="whitespace-pre-line">{request.reason}</dd>
          </div>
        ) : null}
      </dl>
      <p className="text-sm">
        {request.status === "APPROVED"
          ? t("resign.approvedBody")
          : t("resign.pendingBody")}
      </p>
      <OpenInvoicesNote />
      {request.status === "PENDING" ? (
        <div>
          <Button variant="outline" onClick={() => setConfirm(true)}>
            {t("resign.cancel")}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("resign.cancelTitle")}
        description={t("resign.cancelBody")}
        confirmLabel={t("resign.cancelConfirm")}
        destructive={false}
        pending={withdraw.isPending}
        onConfirm={() =>
          withdraw.mutate(undefined, {
            onSuccess: () => {
              setConfirm(false)
              toast.success(t("resign.cancelled"))
            },
          })
        }
      />
    </section>
  )
}

function RequestForm() {
  const { t } = useTranslation("profile")
  const tenant = useTenant()
  const request = useRequestResignation()
  const [confirm, setConfirm] = React.useState(false)
  const form = useForm<{ desiredEndDate: string; reason: string }>({
    defaultValues: { desiredEndDate: "", reason: "" },
  })
  const { errors } = form.formState

  const submit = (values: { desiredEndDate: string; reason: string }) =>
    request.mutate(
      {
        desiredEndDate: values.desiredEndDate,
        ...(values.reason.trim() ? { reason: values.reason.trim() } : {}),
      },
      {
        onSuccess: () => {
          setConfirm(false)
          toast.success(t("resign.submitted"))
        },
        onError: (error) => {
          setConfirm(false)
          const server = fieldErrors(error)
          if (Object.keys(server).length === 0) return toastError(error)
          for (const [path, message] of Object.entries(server))
            form.setError(path as never, { message })
        },
      }
    )

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(() => setConfirm(true))}
      className="flex flex-col gap-4 rounded-xl border bg-card p-5"
    >
      <h2 className="font-heading text-lg font-semibold">
        {t("resign.formTitle", { name: tenant.name })}
      </h2>
      <Field data-invalid={!!errors.desiredEndDate}>
        <FieldLabel htmlFor="r-date">{t("resign.endDate")}</FieldLabel>
        <Input
          id="r-date"
          type="date"
          min={today()}
          aria-invalid={!!errors.desiredEndDate}
          {...form.register("desiredEndDate", {
            required: t("resign.dateRequired"),
          })}
        />
        <FieldError errors={[errors.desiredEndDate]} />
      </Field>
      <Field data-invalid={!!errors.reason}>
        <FieldLabel htmlFor="r-reason">
          {t("resign.reason")} {t("form.optional")}
        </FieldLabel>
        <Textarea
          id="r-reason"
          rows={3}
          maxLength={1000}
          {...form.register("reason")}
        />
        <FieldError errors={[errors.reason]} />
      </Field>
      <OpenInvoicesNote />
      <div>
        <Button type="submit" variant="destructive">
          {t("resign.submit")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("resign.confirmTitle")}
        description={t("resign.confirmBody")}
        confirmLabel={t("resign.submit")}
        pending={request.isPending}
        onConfirm={() => submit(form.getValues())}
      />
      {request.isPending ? <Spinner className="sr-only" /> : null}
    </form>
  )
}
