import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  Controller,
  useForm,
  useWatch,
  type FieldErrors,
  type Resolver,
} from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  formatIban,
  isValidIban,
  memberSelfEditableSchema,
  normalizeIban,
  type MemberSelfEditInput,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { useFieldPolicy } from "@/lib/field-policy"
import { setLanguage, toSupported } from "@/lib/i18n"
import { customFieldPayload } from "@/features/join/lib"
import { useOwnDetail, useUpdateOwnProfile, type OwnDetail } from "../api"

/** What the inputs hold: strings (and a boolean), never null. */
interface FormValues {
  firstName: string
  namePrefix: string
  lastName: string
  preferredName: string
  pronouns: string
  phone: string
  dateOfBirth: string
  addressLine1: string
  addressLine2: string
  postalCode: string
  city: string
  country: string
  studentNumber: string
  institution: string
  emergencyContactName: string
  emergencyContactPhone: string
  iban: string
  bic: string
  accountHolder: string
  photoConsent: boolean
  locale: string
  customFields: Record<string, unknown>
}

const TEXT_FIELDS = [
  "namePrefix",
  "preferredName",
  "pronouns",
  "phone",
  "dateOfBirth",
  "addressLine1",
  "addressLine2",
  "postalCode",
  "city",
  "country",
  "studentNumber",
  "institution",
  "emergencyContactName",
  "emergencyContactPhone",
  "iban",
  "bic",
  "accountHolder",
  "locale",
] as const

function toFormValues(detail: OwnDetail): FormValues {
  const values = {
    firstName: detail.firstName,
    lastName: detail.lastName,
    photoConsent: detail.photoConsent,
    customFields: detail.customFields ?? {},
  } as FormValues
  for (const key of TEXT_FIELDS) {
    const raw = detail[key]
    values[key] =
      key === "dateOfBirth" ? (raw?.slice(0, 10) ?? "") : (raw ?? "")
    if (key === "iban" && raw) values.iban = formatIban(raw)
  }
  return values
}

/** Empty inputs mean "no value": the contract schemas take null, not "". */
function clean(
  values: FormValues,
  fieldTypes: ReadonlyArray<{ key: string; type: string }>
) {
  // Inputs yield strings; convert per definition (NUMBER → number, etc.) with
  // the same helper the join form uses.
  const customFields: Record<string, unknown> = { ...values.customFields }
  for (const field of fieldTypes) {
    if (field.key in customFields) {
      customFields[field.key] = customFieldPayload(
        field.type,
        customFields[field.key]
      )
    }
  }
  const out: Record<string, unknown> = {
    firstName: values.firstName,
    lastName: values.lastName,
    photoConsent: values.photoConsent,
    customFields,
  }
  for (const key of TEXT_FIELDS) {
    const trimmed = values[key].trim()
    out[key] = trimmed === "" ? null : trimmed
  }
  return out
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <FieldGroup className="grid gap-4 sm:grid-cols-2 [&>*:only-child]:sm:col-span-2">
          {children}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

export function ProfilePage() {
  const { t } = useTranslation("profile")
  const detail = useOwnDetail()

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("details.title")}
        description={t("details.description")}
      />
      {detail.isError ? (
        <ErrorState
          error={detail.error}
          onRetry={() => void detail.refetch()}
        />
      ) : detail.isPending ? (
        <div className="flex flex-col gap-4" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <ProfileForm detail={detail.data} />
      )}
    </div>
  )
}

function ProfileForm({ detail }: { detail: OwnDetail }) {
  const { t } = useTranslation("profile")
  const tenant = useTenant()
  const update = useUpdateOwnProfile()
  const fp = useFieldPolicy()
  const customFields = tenant.customFields
    .filter((field) => field.memberEditable)
    .sort((a, b) => a.position - b.position)

  // The contract schema is the validator; custom-field `required` flags are
  // tenant configuration, so they are checked here.
  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values, context, options) => {
      const result = await zodResolver(memberSelfEditableSchema)(
        clean(values, customFields) as never,
        context,
        options as never
      )
      const errors = { ...(result.errors as FieldErrors<FormValues>) }
      // The association requires these. Like the server, only refuse to empty a value
      // that exists: an old profile without it must stay saveable.
      for (const column of TEXT_FIELDS) {
        if (
          fp.columnAsked(column, "edit") &&
          fp.required(column) &&
          values[column].trim() === "" &&
          detail[column]
        )
          (errors as Record<string, unknown>)[column] = {
            type: "required",
            message: t("form.required"),
          }
      }
      for (const field of customFields) {
        const value = values.customFields[field.key]
        const empty =
          value === undefined ||
          value === null ||
          value === "" ||
          (Array.isArray(value) && value.length === 0)
        if (field.required && empty && field.type !== "BOOLEAN") {
          ;(errors as Record<string, unknown>).customFields = {
            ...((errors.customFields as object) ?? {}),
            [field.key]: { type: "required", message: t("form.required") },
          }
        }
      }
      if (Object.keys(errors).length > 0) return { values: {}, errors }
      return { values: values as never, errors: {} }
    },
    [customFields, fp, detail, t]
  )

  const form = useForm<FormValues>({
    resolver,
    defaultValues: toFormValues(detail),
  })
  const { register, control, formState } = form
  const { errors, isDirty } = formState

  const ibanValue = useWatch({ control, name: "iban" })
  const ibanState =
    ibanValue.trim() === ""
      ? "empty"
      : isValidIban(normalizeIban(ibanValue))
        ? "valid"
        : "invalid"

  const onSubmit = form.handleSubmit((values) => {
    // Submit the schema's own output (normalised IBAN, parsed date), not the raw inputs.
    const parsed = memberSelfEditableSchema.parse(clean(values, customFields))
    update.mutate(parsed as Partial<MemberSelfEditInput>, {
      onSuccess: (saved) => {
        form.reset(toFormValues(saved))
        // An explicit language on the profile switches the interface too.
        const language = toSupported(saved.locale)
        if (language) void setLanguage(language, { remember: true })
        toast.success(t("form.saved"))
      },
      onError: (error) => {
        const server = fieldErrors(error)
        const known = Object.keys(server).filter((path) => path in values)
        for (const path of known)
          form.setError(path as keyof FormValues, { message: server[path] })
        if (known.length === 0) toastError(error)
      },
    })
  })

  const text = (
    name: (typeof TEXT_FIELDS)[number] | "firstName" | "lastName",
    options: {
      label: string
      autoComplete?: string
      type?: string
      inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
      hint?: string
      className?: string
    }
  ) =>
    // Details the association does not collect are not on the form at all.
    fp.columnAsked(name, "edit") ? (
      <Field data-invalid={!!errors[name]} className={options.className}>
        <FieldLabel htmlFor={`f-${name}`}>
          {options.label}
          {fp.required(name) ? (
            <span aria-hidden className="text-muted-foreground">
              {" "}
              *
            </span>
          ) : null}
        </FieldLabel>
        <Input
          id={`f-${name}`}
          type={options.type ?? "text"}
          autoComplete={options.autoComplete}
          inputMode={options.inputMode}
          aria-invalid={!!errors[name]}
          aria-required={fp.required(name) || undefined}
          {...register(name)}
        />
        {options.hint && !errors[name] ? (
          <FieldDescription>{options.hint}</FieldDescription>
        ) : null}
        <FieldError errors={[errors[name]]} />
      </Field>
    ) : null

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <SectionCard title={t("sections.identity")}>
        {text("firstName", {
          label: t("fields.firstName"),
          autoComplete: "given-name",
        })}
        {text("namePrefix", { label: t("fields.namePrefix") })}
        {text("lastName", {
          label: t("fields.lastName"),
          autoComplete: "family-name",
        })}
        {text("preferredName", { label: t("fields.preferredName") })}
        {text("pronouns", { label: t("fields.pronouns") })}
        {text("dateOfBirth", {
          label: t("fields.dateOfBirth"),
          type: "date",
          autoComplete: "bday",
        })}
      </SectionCard>

      {fp.asked("phone", "edit") || fp.asked("address", "edit") ? (
        <SectionCard
          title={t("sections.contact")}
          description={t("sections.contactBody", { email: detail.email })}
        >
          {text("phone", {
            label: t("fields.phone"),
            type: "tel",
            autoComplete: "tel",
          })}
          {text("addressLine1", {
            label: t("fields.addressLine1"),
            autoComplete: "address-line1",
          })}
          {text("addressLine2", {
            label: t("fields.addressLine2"),
            autoComplete: "address-line2",
          })}
          {text("postalCode", {
            label: t("fields.postalCode"),
            autoComplete: "postal-code",
          })}
          {text("city", {
            label: t("fields.city"),
            autoComplete: "address-level2",
          })}
          {text("country", {
            label: t("fields.country"),
            autoComplete: "country",
            hint: t("fields.countryHint"),
          })}
        </SectionCard>
      ) : null}

      {fp.asked("studentNumber", "edit") || fp.asked("institution", "edit") ? (
        <SectionCard title={t("sections.study")}>
          {text("studentNumber", { label: t("fields.studentNumber") })}
          {text("institution", { label: t("fields.institution") })}
        </SectionCard>
      ) : null}

      {fp.asked("emergencyContact", "edit") ? (
        <SectionCard
          title={t("sections.emergency")}
          description={t("sections.emergencyBody")}
        >
          {text("emergencyContactName", {
            label: t("fields.emergencyContactName"),
          })}
          {text("emergencyContactPhone", {
            label: t("fields.emergencyContactPhone"),
            type: "tel",
          })}
        </SectionCard>
      ) : null}

      <SectionCard
        title={t("sections.bank")}
        description={t("sections.bankBody")}
      >
        <Field data-invalid={!!errors.iban} className="sm:col-span-2">
          <FieldLabel htmlFor="f-iban">{t("fields.iban")}</FieldLabel>
          <Input
            id="f-iban"
            autoComplete="off"
            inputMode="text"
            spellCheck={false}
            className="font-mono uppercase"
            aria-invalid={!!errors.iban || ibanState === "invalid"}
            {...register("iban", {
              onBlur: (event: React.FocusEvent<HTMLInputElement>) => {
                const raw = event.target.value.trim()
                if (raw && isValidIban(normalizeIban(raw)))
                  form.setValue("iban", formatIban(raw), { shouldDirty: true })
              },
            })}
          />
          {ibanState === "invalid" && !errors.iban ? (
            <FieldDescription className="text-destructive">
              {t("fields.ibanInvalid")}
            </FieldDescription>
          ) : ibanState === "valid" ? (
            <FieldDescription>{t("fields.ibanValid")}</FieldDescription>
          ) : (
            <FieldDescription>{t("fields.ibanHint")}</FieldDescription>
          )}
          <FieldError errors={[errors.iban]} />
        </Field>
        {text("accountHolder", { label: t("fields.accountHolder") })}
        {text("bic", {
          label: t("fields.bic"),
          hint: t("fields.bicHint"),
        })}
      </SectionCard>

      {customFields.length > 0 ? (
        <SectionCard title={t("sections.custom")}>
          {customFields.map((field) => {
            const name = `customFields.${field.key}` as const
            const error = (
              errors.customFields as Record<string, never> | undefined
            )?.[field.key] as { message?: string } | undefined
            const id = `cf-${field.key}`
            const label = field.required
              ? field.label
              : `${field.label} ${t("form.optional")}`
            return (
              <Field key={field.key} data-invalid={!!error}>
                {field.type === "BOOLEAN" ? (
                  <Controller
                    control={control}
                    name={name}
                    render={({ field: f }) => (
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id={id}
                          checked={f.value === true}
                          onCheckedChange={(checked) => f.onChange(checked)}
                        />
                        <Label htmlFor={id}>{field.label}</Label>
                      </div>
                    )}
                  />
                ) : field.type === "MULTI_SELECT" ? (
                  <Controller
                    control={control}
                    name={name}
                    render={({ field: f }) => {
                      const selected = Array.isArray(f.value)
                        ? (f.value as string[])
                        : []
                      return (
                        <fieldset className="flex flex-col gap-2">
                          <legend className="mb-1 text-sm font-medium">
                            {label}
                          </legend>
                          {field.options.map((option) => (
                            <div
                              key={option}
                              className="flex items-center gap-2"
                            >
                              <Checkbox
                                id={`${id}-${option}`}
                                checked={selected.includes(option)}
                                onCheckedChange={(checked) =>
                                  f.onChange(
                                    checked
                                      ? [...selected, option]
                                      : selected.filter((v) => v !== option)
                                  )
                                }
                              />
                              <Label htmlFor={`${id}-${option}`}>
                                {option}
                              </Label>
                            </div>
                          ))}
                        </fieldset>
                      )
                    }}
                  />
                ) : (
                  <>
                    <FieldLabel htmlFor={id}>{label}</FieldLabel>
                    {field.type === "SELECT" ? (
                      <NativeSelect id={id} {...register(name)}>
                        <option value="">{t("form.choose")}</option>
                        {field.options.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : field.type === "TEXTAREA" ? (
                      <Textarea id={id} {...register(name)} />
                    ) : (
                      <Input
                        id={id}
                        type={
                          field.type === "NUMBER"
                            ? "number"
                            : field.type === "DATE"
                              ? "date"
                              : "text"
                        }
                        {...register(name)}
                      />
                    )}
                  </>
                )}
                {error?.message ? (
                  <FieldError>{error.message}</FieldError>
                ) : null}
              </Field>
            )
          })}
        </SectionCard>
      ) : null}

      <SectionCard title={t("sections.preferences")}>
        <Field className="sm:col-span-2">
          <Controller
            control={control}
            name="photoConsent"
            render={({ field }) => (
              <div className="flex items-start gap-3">
                <Checkbox
                  id="f-photoConsent"
                  checked={field.value}
                  onCheckedChange={(checked) =>
                    field.onChange(checked === true)
                  }
                />
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="f-photoConsent">
                    {t("fields.photoConsent")}
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    {t("fields.photoConsentBody")}
                  </p>
                </div>
              </div>
            )}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="f-locale">{t("fields.locale")}</FieldLabel>
          <NativeSelect id="f-locale" {...register("locale")}>
            <option value="">{t("fields.localeDefault")}</option>
            <option value="nl">Nederlands</option>
            <option value="en">English</option>
          </NativeSelect>
        </Field>
      </SectionCard>

      <div className="sticky bottom-20 z-10 flex items-center justify-end gap-3 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-4">
        <span
          className="mr-auto text-sm text-muted-foreground"
          aria-live="polite"
        >
          {isDirty ? t("form.unsaved") : t("form.upToDate")}
        </span>
        <Button
          type="button"
          variant="ghost"
          disabled={!isDirty || update.isPending}
          onClick={() => form.reset(toFormValues(detail))}
        >
          {t("form.discard")}
        </Button>
        <Button type="submit" disabled={!isDirty || update.isPending}>
          {update.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("form.save")}
        </Button>
      </div>
    </form>
  )
}
