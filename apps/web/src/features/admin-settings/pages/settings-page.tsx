import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  updateTenantSettingsSchema,
  type TenantSettingsView,
} from "@memberadmin/contracts"
import { ButtonLink } from "@/components/button-link"
import { ErrorState } from "@/components/error-state"
import { Feature } from "@/components/feature"
import { PageHeader } from "@/components/page-header"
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
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { fieldErrors, toastError } from "@/lib/errors"
import { useSettings, useUpdateSettings } from "../api"
import { PrivacyModeCard } from "../components/privacy-mode-card"

interface FormValues {
  name: string
  legalName: string
  contactEmail: string
  timezone: string
  locale: string
  requiresApproval: boolean
  passwordLoginEnabled: boolean
}

const LOCALES = ["nl-NL", "en-GB", "nl", "en"]

function timezones(current: string): string[] {
  let all: string[]
  try {
    all = Intl.supportedValuesOf("timeZone")
  } catch {
    all = ["Europe/Amsterdam", "Europe/Brussels", "UTC"]
  }
  return all.includes(current) ? all : [current, ...all]
}

function toValues(settings: TenantSettingsView): FormValues {
  return {
    name: settings.name,
    legalName: settings.legalName ?? "",
    contactEmail: settings.contactEmail,
    timezone: settings.timezone,
    locale: settings.locale,
    requiresApproval: settings.requiresApproval,
    passwordLoginEnabled: settings.passwordLoginEnabled,
  }
}

export function SettingsPage() {
  const { t } = useTranslation("admin-settings")
  const settings = useSettings()
  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("settings.title")}
        description={t("settings.description")}
      />
      {settings.isError ? (
        <ErrorState
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      ) : settings.isPending ? (
        <Skeleton className="h-96 w-full rounded-xl" aria-busy />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
      <Feature name="privacyMode">
        <PrivacyModeCard />
      </Feature>
    </div>
  )
}

function SettingsForm({ settings }: { settings: TenantSettingsView }) {
  const { t } = useTranslation("admin-settings")
  const update = useUpdateSettings()
  const form = useForm<FormValues>({
    resolver: zodResolver(updateTenantSettingsSchema) as never,
    defaultValues: toValues(settings),
  })
  const { register, control, formState } = form
  const { errors, isDirty } = formState

  const onSubmit = form.handleSubmit((values) => {
    update.mutate(
      {
        name: values.name,
        legalName: values.legalName.trim() === "" ? null : values.legalName,
        contactEmail: values.contactEmail,
        timezone: values.timezone,
        locale: values.locale,
        requiresApproval: values.requiresApproval,
        passwordLoginEnabled: values.passwordLoginEnabled,
      },
      {
        onSuccess: () => {
          form.reset(values)
          toast.success(t("settings.saved"))
        },
        onError: (error) => {
          const server = fieldErrors(error)
          const known = Object.keys(server).filter((path) => path in values)
          for (const path of known)
            form.setError(path as keyof FormValues, { message: server[path] })
          if (known.length === 0) toastError(error)
        },
      }
    )
  })

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("settings.identity")}</CardTitle>
          <CardDescription>
            {t("settings.address", { slug: settings.slug })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="st-name">{t("settings.name")}</FieldLabel>
              <Input
                id="st-name"
                aria-invalid={!!errors.name}
                {...register("name")}
              />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field data-invalid={!!errors.legalName}>
              <FieldLabel htmlFor="st-legal">
                {t("settings.legalName")}
              </FieldLabel>
              <Input id="st-legal" {...register("legalName")} />
              <FieldDescription>{t("settings.legalNameHint")}</FieldDescription>
              <FieldError errors={[errors.legalName]} />
            </Field>
            <Field data-invalid={!!errors.contactEmail}>
              <FieldLabel htmlFor="st-email">
                {t("settings.contactEmail")}
              </FieldLabel>
              <Input
                id="st-email"
                type="email"
                inputMode="email"
                aria-invalid={!!errors.contactEmail}
                {...register("contactEmail")}
              />
              <FieldDescription>
                {t("settings.contactEmailHint")}
              </FieldDescription>
              <FieldError errors={[errors.contactEmail]} />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.regional")}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="st-locale">
                {t("settings.locale")}
              </FieldLabel>
              <NativeSelect id="st-locale" {...register("locale")}>
                {(LOCALES.includes(settings.locale)
                  ? LOCALES
                  : [settings.locale, ...LOCALES]
                ).map((locale) => (
                  <option key={locale} value={locale}>
                    {t(`settings.locales.${locale}`, { defaultValue: locale })}
                  </option>
                ))}
              </NativeSelect>
              <FieldDescription>{t("settings.localeHint")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="st-tz">{t("settings.timezone")}</FieldLabel>
              <NativeSelect id="st-tz" {...register("timezone")}>
                {timezones(settings.timezone).map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel>{t("settings.currency")}</FieldLabel>
              <Input value={settings.currency} readOnly disabled />
              <FieldDescription>{t("settings.currencyHint")}</FieldDescription>
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.membership")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Controller
            control={control}
            name="requiresApproval"
            render={({ field }) => (
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <label htmlFor="st-approval" className="font-medium">
                    {t("settings.requiresApproval")}
                  </label>
                  <p className="text-sm text-muted-foreground">
                    {t("settings.requiresApprovalBody")}
                  </p>
                </div>
                <Switch
                  id="st-approval"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </div>
            )}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.signIn")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Controller
            control={control}
            name="passwordLoginEnabled"
            render={({ field }) => (
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <label htmlFor="st-password" className="font-medium">
                    {t("settings.passwordLogin")}
                  </label>
                  <p className="text-sm text-muted-foreground">
                    {t("settings.passwordLoginBody")}
                  </p>
                </div>
                <Switch
                  id="st-password"
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </div>
            )}
          />
        </CardContent>
      </Card>

      <div className="sticky bottom-20 z-10 flex items-center justify-end gap-3 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-4">
        <span
          className="mr-auto text-sm text-muted-foreground"
          aria-live="polite"
        >
          {isDirty ? t("unsaved") : t("upToDate")}
        </span>
        <ButtonLink to="/admin" variant="ghost">
          {t("back")}
        </ButtonLink>
        <Button type="submit" disabled={!isDirty || update.isPending}>
          {update.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("save")}
        </Button>
      </div>
    </form>
  )
}
