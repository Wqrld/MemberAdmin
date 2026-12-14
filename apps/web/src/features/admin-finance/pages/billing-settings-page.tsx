import * as React from "react"
import { Controller, useForm, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  updateBillingSettingsSchema,
  type TabMode,
} from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useBillingSettings,
  useUpdateBillingSettings,
  type Settings,
} from "../api"
import { CircleCheck, Landmark } from "lucide-react"
import { centsToInput, parseMoney } from "../lib"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/lib/format"

interface Values {
  creditorId: string
  creditorName: string
  creditorIban: string
  creditorBic: string
  addressLine1: string
  addressLine2: string
  postalCode: string
  city: string
  country: string
  kvkNumber: string
  paymentTermDays: number
  collectionLeadDays: number
  preNotificationDays: number
  collectionOffsetDays: string
  invoiceFooter: string
  expireUnpaidEnabled: boolean
  expireUnpaidGraceDays: number
  tabMode: TabMode
  tabBillingDay: number
  tabMinimum: string
  ledgerDUES: string
  ledgerACTIVITIES: string
  ledgerTICKETS: string
  ledgerOTHER: string
}

const INCOME_CATEGORIES = ["DUES", "ACTIVITIES", "TICKETS", "OTHER"] as const

const TAB_MODES = [
  "OFF",
  "MONTHLY",
  "QUARTERLY",
  "MANUAL",
] as const satisfies readonly TabMode[]

const text = (value: string | null | undefined) => value ?? ""

function toValues(s: Settings): Values {
  return {
    creditorId: text(s.creditorId),
    creditorName: text(s.creditorName),
    creditorIban: text(s.creditorIban),
    creditorBic: text(s.creditorBic),
    addressLine1: text(s.addressLine1),
    addressLine2: text(s.addressLine2),
    postalCode: text(s.postalCode),
    city: text(s.city),
    country: text(s.country),
    kvkNumber: text(s.kvkNumber),
    paymentTermDays: s.paymentTermDays,
    collectionLeadDays: s.collectionLeadDays,
    preNotificationDays: s.preNotificationDays,
    collectionOffsetDays:
      s.collectionOffsetDays === null ? "" : String(s.collectionOffsetDays),
    invoiceFooter: text(s.invoiceFooter),
    expireUnpaidEnabled: s.expireUnpaidEnabled,
    expireUnpaidGraceDays: s.expireUnpaidGraceDays,
    tabMode: s.tabMode,
    tabBillingDay: s.tabBillingDay,
    tabMinimum: centsToInput(s.tabMinimumCents),
    ledgerDUES: text(s.ledgerCodes.DUES),
    ledgerACTIVITIES: text(s.ledgerCodes.ACTIVITIES),
    ledgerTICKETS: text(s.ledgerCodes.TICKETS),
    ledgerOTHER: text(s.ledgerCodes.OTHER),
  }
}

export function BillingSettingsPage() {
  const { t } = useTranslation("admin-finance")
  const settings = useBillingSettings()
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
      ) : !settings.data ? (
        <Skeleton className="h-96 w-full rounded-xl" aria-busy />
      ) : (
        <SettingsForm settings={settings.data} />
      )}
    </div>
  )
}

function SettingsForm({ settings }: { settings: Settings }) {
  const { t } = useTranslation("admin-finance")
  const update = useUpdateBillingSettings()
  const form = useForm<Values>({
    defaultValues: toValues(settings),
  })
  const { register, formState } = form
  const expiryOn = useWatch({
    control: form.control,
    name: "expireUnpaidEnabled",
  })
  const tabMode = useWatch({ control: form.control, name: "tabMode" })
  const tabDay = useWatch({ control: form.control, name: "tabBillingDay" })
  const { errors } = formState

  const onSubmit = form.handleSubmit((values) => {
    const blank = (v: string) => (v.trim() === "" ? null : v)
    const tabMinimumCents =
      String(values.tabMinimum).trim() === ""
        ? 0
        : parseMoney(String(values.tabMinimum))
    if (tabMinimumCents === undefined) {
      form.setError("tabMinimum", { message: t("settings.tab.minimumInvalid") })
      return
    }
    const input = {
      creditorId: blank(values.creditorId),
      creditorName: blank(values.creditorName),
      creditorIban: blank(values.creditorIban),
      creditorBic: blank(values.creditorBic),
      addressLine1: blank(values.addressLine1),
      addressLine2: blank(values.addressLine2),
      postalCode: blank(values.postalCode),
      city: blank(values.city),
      country: blank(values.country),
      kvkNumber: blank(values.kvkNumber),
      invoiceFooter: blank(values.invoiceFooter),
      paymentTermDays: Number(values.paymentTermDays),
      collectionLeadDays: Number(values.collectionLeadDays),
      preNotificationDays: Number(values.preNotificationDays),
      expireUnpaidEnabled: values.expireUnpaidEnabled,
      expireUnpaidGraceDays: Number(values.expireUnpaidGraceDays),
      tabMode: values.tabMode,
      tabBillingDay: Number(values.tabBillingDay),
      tabMinimumCents,
      ledgerCodes: {
        DUES: blank(values.ledgerDUES),
        ACTIVITIES: blank(values.ledgerACTIVITIES),
        TICKETS: blank(values.ledgerTICKETS),
        OTHER: blank(values.ledgerOTHER),
      },
      collectionOffsetDays:
        String(values.collectionOffsetDays).trim() === ""
          ? null
          : Number(values.collectionOffsetDays),
    }
    const parsed = updateBillingSettingsSchema.safeParse(input)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const raw = String(issue.path[0] ?? "")
        const path =
          raw === "tabMinimumCents"
            ? "tabMinimum"
            : raw === "ledgerCodes"
              ? `ledger${String(issue.path[1] ?? "")}`
              : raw
        if (path in values)
          form.setError(path as keyof Values, { message: issue.message })
      }
      return
    }
    update.mutate(parsed.data, {
      onSuccess: (saved) => {
        form.reset(toValues(saved))
        toast.success(t("settings.saved"))
      },
      onError: (error) => {
        const server = fieldErrors(error)
        const known = Object.keys(server).filter((path) => path in values)
        for (const path of known)
          form.setError(path as keyof Values, { message: server[path] })
        if (known.length === 0) toastError(error)
      },
    })
  })

  const field = (
    name: keyof Values,
    label: string,
    extra?: { hint?: string; type?: string; inputMode?: "numeric" | "decimal" }
  ) => (
    <Field data-invalid={!!errors[name]}>
      <FieldLabel htmlFor={`bs-${name}`}>{label}</FieldLabel>
      <Input
        id={`bs-${name}`}
        type={extra?.type ?? "text"}
        {...(extra?.inputMode ? { inputMode: extra.inputMode } : {})}
        aria-invalid={!!errors[name]}
        {...register(name)}
      />
      {extra?.hint ? <FieldDescription>{extra.hint}</FieldDescription> : null}
      <FieldError errors={[errors[name]]} />
    </Field>
  )

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      <Alert>
        {settings.directDebitReady ? <CircleCheck /> : <Landmark />}
        <AlertTitle>
          {settings.directDebitReady
            ? t("settings.ready")
            : t("settings.notReady")}
        </AlertTitle>
        <AlertDescription>
          {settings.directDebitReady
            ? t("settings.readyBody")
            : t("settings.notReadyBody")}
        </AlertDescription>
      </Alert>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.creditor")}</CardTitle>
          <CardDescription>{t("settings.creditorBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            {field("creditorId", t("settings.creditorId"), {
              hint: t("settings.creditorIdHint"),
            })}
            {field("creditorName", t("settings.creditorName"), {
              hint: t("settings.creditorNameHint"),
            })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("creditorIban", t("settings.creditorIban"))}
              {field("creditorBic", t("settings.creditorBic"))}
            </div>
            {field("collectionLeadDays", t("settings.leadDays"), {
              hint: t("settings.leadDaysHint"),
              type: "number",
              inputMode: "numeric",
            })}
            {field("preNotificationDays", t("settings.preNotificationDays"), {
              hint: t("settings.preNotificationDaysHint"),
              type: "number",
              inputMode: "numeric",
            })}
            {field("collectionOffsetDays", t("settings.collectionOffsetDays"), {
              hint: t("settings.collectionOffsetDaysHint"),
              type: "number",
              inputMode: "numeric",
            })}
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.invoiceDetails")}</CardTitle>
          <CardDescription>{t("settings.invoiceDetailsBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            {field("addressLine1", t("settings.address1"))}
            {field("addressLine2", t("settings.address2"))}
            <div className="grid gap-4 sm:grid-cols-3">
              {field("postalCode", t("settings.postalCode"))}
              {field("city", t("settings.city"))}
              {field("country", t("settings.country"), {
                hint: t("settings.countryHint"),
              })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("kvkNumber", t("settings.kvk"))}
              {field("paymentTermDays", t("settings.termDays"), {
                type: "number",
                inputMode: "numeric",
              })}
            </div>
            <Field>
              <FieldLabel htmlFor="bs-footer">
                {t("settings.footer")}
              </FieldLabel>
              <Textarea
                id="bs-footer"
                rows={2}
                {...register("invoiceFooter")}
              />
              <FieldError errors={[errors.invoiceFooter]} />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.expiry.title")}</CardTitle>
          <CardDescription>{t("settings.expiry.body")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Controller
              control={form.control}
              name="expireUnpaidEnabled"
              render={({ field: { value, onChange } }) => (
                <Field orientation="horizontal">
                  <Switch
                    id="bs-expireUnpaidEnabled"
                    checked={value}
                    onCheckedChange={onChange}
                  />
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor="bs-expireUnpaidEnabled">
                      {t("settings.expiry.enabled")}
                    </FieldLabel>
                    <FieldDescription>
                      {t("settings.expiry.enabledHint")}
                    </FieldDescription>
                  </div>
                </Field>
              )}
            />
            {expiryOn
              ? field("expireUnpaidGraceDays", t("settings.expiry.graceDays"), {
                  hint: t("settings.expiry.graceDaysHint"),
                  type: "number",
                  inputMode: "numeric",
                })
              : null}
          </FieldGroup>
        </CardContent>
      </Card>

      <Card data-testid="tab-settings">
        <CardHeader>
          <CardTitle>{t("settings.tab.title")}</CardTitle>
          <CardDescription>{t("settings.tab.body")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Controller
              control={form.control}
              name="tabMode"
              render={({ field: { value, onChange, name } }) => (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-sm font-medium">
                    {t("settings.tab.mode")}
                  </legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {TAB_MODES.map((mode) => (
                      <label
                        key={mode}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                          value === mode
                            ? "border-primary bg-primary/5"
                            : "hover:bg-muted/40"
                        )}
                      >
                        <input
                          type="radio"
                          name={name}
                          value={mode}
                          checked={value === mode}
                          onChange={() => onChange(mode)}
                          aria-labelledby={`bs-tab-${mode}`}
                          aria-describedby={`bs-tab-${mode}-hint`}
                          className="mt-0.5 size-4 accent-primary"
                        />
                        <span className="flex flex-col gap-0.5">
                          <span id={`bs-tab-${mode}`} className="font-medium">
                            {t(`settings.tab.modes.${mode}`)}
                          </span>
                          <span
                            id={`bs-tab-${mode}-hint`}
                            className="text-muted-foreground"
                          >
                            {t(`settings.tab.modeHints.${mode}`)}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            />
            {tabMode === "MONTHLY" || tabMode === "QUARTERLY"
              ? field("tabBillingDay", t("settings.tab.billingDay"), {
                  hint: t(
                    tabMode === "MONTHLY"
                      ? "settings.tab.billingDayHintMonthly"
                      : "settings.tab.billingDayHintQuarterly",
                    { day: tabDay }
                  ),
                  type: "number",
                  inputMode: "numeric",
                })
              : null}
            {tabMode !== "OFF"
              ? field("tabMinimum", t("settings.tab.minimum"), {
                  hint: t("settings.tab.minimumHint", {
                    example: formatMoney(500, "EUR"),
                  }),
                  inputMode: "decimal",
                })
              : null}
            {tabMode !== "OFF" ? (
              <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                {t("settings.tab.collection")}
              </p>
            ) : settings.tabMode !== "OFF" ? (
              <p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                {t("settings.tab.turningOff")}
              </p>
            ) : null}
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("settings.ledger.title")}</CardTitle>
          <CardDescription>{t("settings.ledger.body")}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {INCOME_CATEGORIES.map((category) => (
              <React.Fragment key={category}>
                {field(`ledger${category}`, t(`settings.ledger.${category}`), {
                  inputMode: "numeric",
                })}
              </React.Fragment>
            ))}
          </FieldGroup>
        </CardContent>
      </Card>

      <div className="flex gap-2">
        <Button type="submit" disabled={update.isPending || !formState.isDirty}>
          {update.isPending ? <Spinner data-icon="inline-start" /> : null}
          {t("common.save")}
        </Button>
      </div>
    </form>
  )
}
