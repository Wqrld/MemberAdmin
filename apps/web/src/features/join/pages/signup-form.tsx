import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { zodResolver } from "@hookform/resolvers/zod"
import { Banknote } from "lucide-react"
import {
  Controller,
  useForm,
  type Control,
  type FieldErrors,
  type FieldValues,
  type Resolver,
} from "react-hook-form"
import { useTranslation } from "react-i18next"
import {
  isValidIban,
  memberSignupSchema,
  normalizeIban,
  type PublicSignupForm,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { useFieldPolicy } from "@/lib/field-policy"
import { formatMoney } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useSignup } from "../api"
import {
  CustomFieldInput,
  type CustomFieldDef,
} from "../components/custom-field-input"
import { customFieldPayload } from "../lib"
import { useSignupProtection } from "../protection"

interface FormValues {
  firstName: string
  namePrefix: string
  lastName: string
  email: string
  preferredName: string
  pronouns: string
  phone: string
  dateOfBirth: string
  addressLine1: string
  postalCode: string
  city: string
  studentNumber: string
  institution: string
  emergencyContactName: string
  emergencyContactPhone: string
  motivation: string
  tierId: string
  customFields: Record<string, unknown>
  consents: Record<string, boolean>
  acceptTerms: boolean
  mandateIban: string
  mandateHolder: string
  mandateAccepted: boolean
}

type Tier = NonNullable<PublicSignupForm["tier"]>

/**
 * Details the association may ask for (its field policy decides which are shown;
 * the server drops the rest). Empty values are never sent.
 */
const POLICY_TEXT = [
  "namePrefix",
  "preferredName",
  "pronouns",
  "phone",
  "dateOfBirth",
  "addressLine1",
  "postalCode",
  "city",
  "studentNumber",
  "institution",
  "emergencyContactName",
  "emergencyContactPhone",
] as const

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-heading text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** Radio-style cards: a tier is a decision with a price, not a dropdown. */
function TierPicker({
  tiers,
  value,
  onChange,
  invalid,
  ref,
  errorId,
}: {
  tiers: Tier[]
  value: string
  onChange: (id: string) => void
  invalid: boolean
  /** react-hook-form's field ref, so a failed submit focuses (and scrolls to) the picker. */
  ref?: React.Ref<HTMLButtonElement>
  errorId?: string
}) {
  const { t } = useTranslation("join")
  const focusIndex = Math.max(
    0,
    tiers.findIndex((tier) => tier.id === value)
  )
  return (
    <div
      role="radiogroup"
      aria-label={t("tier.title")}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? errorId : undefined}
      className="grid gap-3 sm:grid-cols-2"
    >
      {tiers.map((tier, index) => {
        const selected = tier.id === value
        return (
          <button
            key={tier.id}
            ref={index === focusIndex ? ref : undefined}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(tier.id)}
            className={cn(
              "flex min-h-11 flex-col gap-1 rounded-xl border bg-card p-4 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              selected
                ? "border-[var(--brand-solid)] ring-2 ring-[var(--brand-solid)]"
                : "hover:border-foreground/30",
              invalid && !selected && "border-destructive"
            )}
          >
            <span className="font-medium">{tier.name}</span>
            <TierPrice tier={tier} />
            {tier.description ? (
              <span className="text-sm text-muted-foreground">
                {tier.description}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

function TierPrice({ tier }: { tier: Tier }) {
  const { t } = useTranslation("join")
  return (
    <span className="text-lg font-semibold tabular-nums">
      {tier.priceCents === 0
        ? t("tier.free")
        : formatMoney(tier.priceCents, tier.currency)}
      {tier.priceCents > 0 ? (
        <span className="text-sm font-normal text-muted-foreground">
          {" "}
          /{" "}
          {t(`tier.interval.${tier.billingInterval}`, {
            defaultValue: tier.billingInterval.toLowerCase(),
          })}
        </span>
      ) : null}
    </span>
  )
}

/**
 * The application form, shared by `/join` (no form: the association's tiers and
 * signup custom fields from bootstrap) and `/join/:form` (everything from the
 * form's public view).
 */
export function SignupForm({
  form: signupForm,
  embed,
}: {
  form: PublicSignupForm | null
  embed: boolean
}) {
  const { t } = useTranslation("join")
  const tenant = useTenant()
  const navigate = useNavigate()
  const signup = useSignup()
  const protection = useSignupProtection(signupForm?.slug)
  const [preparing, setPreparing] = React.useState(false)
  const [spamNotice, setSpamNotice] = React.useState<string | null>(null)

  const fixedTier = signupForm?.tier ?? null
  const tiers: Tier[] = fixedTier ? [] : tenant.signupTiers
  const fields: CustomFieldDef[] = React.useMemo(
    () =>
      signupForm
        ? signupForm.fields
        : tenant.customFields
            .filter((field) => field.onSignupForm)
            .sort((a, b) => a.position - b.position),
    [signupForm, tenant.customFields]
  )
  const consents = React.useMemo(() => signupForm?.consents ?? [], [signupForm])
  const needsTier = !fixedTier && tiers.length > 0
  const mandate = signupForm?.mandate ?? null
  const fp = useFieldPolicy()

  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values, context, options) => {
      const result = await zodResolver(memberSignupSchema)(
        payload(values, fields, signupForm?.slug, mandate) as never,
        context,
        options as never
      )
      const errors = {
        ...(result.errors as FieldErrors<FormValues>),
      } as Record<string, unknown>
      const required = { type: "required", message: t("required") }

      // The contract's own message is English; ours is translated.
      if (errors.acceptTerms)
        errors.acceptTerms = { type: "required", message: t("terms.required") }
      for (const field of fields) {
        const answered =
          customFieldPayload(field.type, values.customFields[field.key]) !==
          undefined
        if (field.required && field.type !== "BOOLEAN" && !answered) {
          errors.customFields = {
            ...((errors.customFields as object) ?? {}),
            [field.key]: required,
          }
        } else if (
          field.required &&
          field.type === "BOOLEAN" &&
          values.customFields[field.key] !== true
        ) {
          errors.customFields = {
            ...((errors.customFields as object) ?? {}),
            [field.key]: required,
          }
        }
      }
      for (const consent of consents) {
        if (consent.required && !values.consents[consent.purpose]) {
          errors.consents = {
            ...((errors.consents as object) ?? {}),
            [consent.purpose]: {
              type: "required",
              message: t("consents.required"),
            },
          }
        }
      }
      if (needsTier && !values.tierId) errors.tierId = required
      // Details the association requires; the ones it does not ask are not on the form at all.
      for (const column of POLICY_TEXT) {
        if (
          fp.columnAsked(column, "signup") &&
          fp.required(column) &&
          !values[column].trim()
        )
          errors[column] = required
      }
      delete errors.mandate
      if (mandate) {
        if (!values.mandateIban.trim()) errors.mandateIban = required
        else if (!isValidIban(normalizeIban(values.mandateIban)))
          errors.mandateIban = {
            type: "invalid",
            message: t("mandate.ibanInvalid"),
          }
        if (!values.mandateHolder.trim()) errors.mandateHolder = required
        if (!values.mandateAccepted)
          errors.mandateAccepted = {
            type: "required",
            message: t("mandate.acceptRequired"),
          }
      }

      if (Object.keys(errors).length > 0) return { values: {}, errors }
      return { values: values as never, errors: {} }
    },
    [fields, consents, needsTier, signupForm?.slug, mandate, fp, t]
  )

  const form = useForm<FormValues>({
    resolver,
    defaultValues: {
      firstName: "",
      namePrefix: "",
      lastName: "",
      email: "",
      preferredName: "",
      pronouns: "",
      phone: "",
      dateOfBirth: "",
      addressLine1: "",
      postalCode: "",
      city: "",
      studentNumber: "",
      institution: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      motivation: "",
      tierId: tiers.length === 1 ? (tiers[0]?.id ?? "") : "",
      customFields: {},
      consents: Object.fromEntries(
        consents.map((consent) => [consent.purpose, false])
      ),
      acceptTerms: false,
      mandateIban: "",
      mandateHolder: "",
      mandateAccepted: false,
    },
  })
  const { register, control, formState } = form
  const { errors } = formState

  const onSubmit = form.handleSubmit(async (values, event) => {
    const trap = (
      event?.target as HTMLFormElement | undefined
    )?.elements?.namedItem("company_website") as HTMLInputElement | null
    setSpamNotice(null)
    setPreparing(true)
    let proof: Awaited<ReturnType<typeof protection.getProof>>
    try {
      proof = await protection.getProof()
    } catch {
      setPreparing(false)
      setSpamNotice(t("protection.signup.pow_invalid"))
      protection.refresh()
      return
    }
    setPreparing(false)
    const body = {
      ...payload(values, fields, signupForm?.slug, mandate),
      protection: { ...proof, website: trap?.value ?? "" },
    }
    signup.mutate(body, {
      onSuccess: (result) => {
        // iDEAL straight from the form. Mollie cannot be framed, so an embedded form leaves the iframe.
        if (result.checkoutUrl) {
          const target = embed ? (window.top ?? window) : window
          target.location.href = result.checkoutUrl
          return
        }
        void navigate({
          to: "/join/submitted",
          search: {
            status: result.status,
            payment: result.paymentRequested || undefined,
            mandate: result.mandateRequested || undefined,
            t: result.payToken ?? undefined,
            embed: embed || undefined,
          },
        })
      },
      onError: (error) => {
        const code = (error as { code?: string }).code
        if (code?.startsWith("signup.") && code !== "signup.too_many_pending") {
          // A refused token: say why in plain words and start a fresh one.
          setSpamNotice(
            t(`protection.${code}`, {
              defaultValue: t("protection.signup.pow_invalid"),
            })
          )
          protection.refresh()
          return
        }
        if (code === "signup.too_many_pending") {
          setSpamNotice(t("protection.signup.too_many_pending"))
          return
        }
        const server = fieldErrors(error)
        let shown = false
        for (const [path, message] of Object.entries(server)) {
          const mapped =
            path === "mandate.iban"
              ? "mandateIban"
              : path === "mandate.accountHolder"
                ? "mandateHolder"
                : path.startsWith("mandate")
                  ? "mandateAccepted"
                  : path
          form.setError(mapped as never, { message })
          shown = true
        }
        if (!shown) toastError(error)
      },
    })
  })

  const text = (
    name: keyof FormValues,
    label: string,
    options: {
      type?: string
      autoComplete?: string
      optional?: boolean
      className?: string
      inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"]
    } = {}
  ) => {
    const error = errors[name] as { message?: string } | undefined
    return (
      <Field data-invalid={!!error} className={options.className}>
        <FieldLabel htmlFor={`j-${name}`}>
          {options.optional ? `${label} ${t("optional")}` : label}
        </FieldLabel>
        <Input
          id={`j-${name}`}
          type={options.type ?? "text"}
          autoComplete={options.autoComplete}
          inputMode={options.inputMode}
          aria-invalid={!!error}
          {...register(name as never)}
        />
        <FieldError errors={[error]} />
      </Field>
    )
  }

  const customErrors = (errors.customFields ?? {}) as Record<
    string,
    { message?: string } | undefined
  >
  const consentErrors = (errors.consents ?? {}) as Record<
    string,
    { message?: string } | undefined
  >

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-8">
      {fixedTier ? (
        <Section title={t("tier.title")}>
          <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
            <span className="font-medium">{fixedTier.name}</span>
            <TierPrice tier={fixedTier} />
            {fixedTier.description ? (
              <span className="text-sm text-muted-foreground">
                {fixedTier.description}
              </span>
            ) : null}
          </div>
        </Section>
      ) : tiers.length > 0 ? (
        <Section title={t("tier.title")}>
          <Controller
            control={control}
            name="tierId"
            render={({ field }) => (
              <TierPicker
                tiers={tiers}
                value={field.value}
                onChange={field.onChange}
                invalid={!!errors.tierId}
                ref={field.ref}
                errorId="j-tierId-error"
              />
            )}
          />
          {errors.tierId ? (
            <p
              id="j-tierId-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {t("tier.required")}
            </p>
          ) : null}
        </Section>
      ) : null}

      <Section title={t("about.title")}>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          {text("firstName", t("fields.firstName"), {
            autoComplete: "given-name",
          })}
          {fp.asked("namePrefix", "signup")
            ? text("namePrefix", t("fields.namePrefix"), {
                optional: !fp.required("namePrefix"),
              })
            : null}
          {text("lastName", t("fields.lastName"), {
            autoComplete: "family-name",
          })}
          {text("email", t("fields.email"), {
            type: "email",
            autoComplete: "email",
            inputMode: "email",
          })}
          {fp.asked("preferredName", "signup")
            ? text("preferredName", t("fields.preferredName"), {
                optional: !fp.required("preferredName"),
              })
            : null}
          {fp.asked("pronouns", "signup")
            ? text("pronouns", t("fields.pronouns"), {
                optional: !fp.required("pronouns"),
              })
            : null}
          {fp.asked("phone", "signup")
            ? text("phone", t("fields.phone"), {
                type: "tel",
                autoComplete: "tel",
                optional: !fp.required("phone"),
              })
            : null}
          {fp.asked("dateOfBirth", "signup")
            ? text("dateOfBirth", t("fields.dateOfBirth"), {
                type: "date",
                autoComplete: "bday",
                optional: !fp.required("dateOfBirth"),
              })
            : null}
          {fp.asked("studentNumber", "signup")
            ? text("studentNumber", t("fields.studentNumber"), {
                optional: !fp.required("studentNumber"),
              })
            : null}
          {fp.asked("institution", "signup")
            ? text("institution", t("fields.institution"), {
                optional: !fp.required("institution"),
              })
            : null}
        </FieldGroup>
      </Section>

      {fp.asked("address", "signup") ? (
        <Section title={t("address.title")}>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {text("addressLine1", t("fields.addressLine1"), {
              autoComplete: "address-line1",
              className: "sm:col-span-2",
              optional: !fp.required("addressLine1"),
            })}
            {text("postalCode", t("fields.postalCode"), {
              autoComplete: "postal-code",
              optional: !fp.required("postalCode"),
            })}
            {text("city", t("fields.city"), {
              autoComplete: "address-level2",
              optional: !fp.required("city"),
            })}
          </FieldGroup>
        </Section>
      ) : null}

      {fp.asked("emergencyContact", "signup") ? (
        <Section title={t("emergency.title")}>
          <p className="-mt-2 text-sm text-muted-foreground">
            {t("emergency.hint")}
          </p>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {text("emergencyContactName", t("fields.emergencyContactName"), {
              optional: !fp.required("emergencyContactName"),
            })}
            {text("emergencyContactPhone", t("fields.emergencyContactPhone"), {
              type: "tel",
              autoComplete: "off",
              optional: !fp.required("emergencyContactPhone"),
            })}
          </FieldGroup>
        </Section>
      ) : null}

      {fields.length > 0 ? (
        <Section title={t("more.title")}>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {fields.map((field) => (
              <CustomFieldInput
                key={field.key}
                field={field}
                control={control as unknown as Control<FieldValues>}
                idPrefix="jcf"
                error={customErrors[field.key]?.message}
              />
            ))}
          </FieldGroup>
        </Section>
      ) : null}

      <Section title={t("motivation.title")}>
        <Field data-invalid={!!errors.motivation}>
          <FieldLabel htmlFor="j-motivation">
            {t("motivation.label")} {t("optional")}
          </FieldLabel>
          <Textarea id="j-motivation" rows={3} {...register("motivation")} />
          <FieldError errors={[errors.motivation]} />
        </Field>
      </Section>

      <Section title={t("consents.title")}>
        <div className="flex flex-col gap-1">
          {consents.map((consent) => {
            const id = `j-consent-${consent.purpose}`
            const error = consentErrors[consent.purpose]?.message
            return (
              <div key={consent.purpose} className="flex flex-col">
                <Controller
                  control={control}
                  name={`consents.${consent.purpose}` as "consents.x"}
                  render={({ field }) => (
                    <div className="flex min-h-11 items-start gap-3 py-2">
                      <Checkbox
                        id={id}
                        checked={field.value === true}
                        aria-invalid={!!error}
                        onCheckedChange={(checked) =>
                          field.onChange(checked === true)
                        }
                      />
                      <Label htmlFor={id} className="leading-snug">
                        {consent.label}
                        {consent.required ? null : (
                          <span className="text-muted-foreground">
                            {" "}
                            {t("optional")}
                          </span>
                        )}
                      </Label>
                    </div>
                  )}
                />
                {error ? (
                  <p role="alert" className="pl-7 text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </div>
            )
          })}
          <Controller
            control={control}
            name="acceptTerms"
            render={({ field }) => (
              <div className="flex min-h-11 items-start gap-3 py-2">
                <Checkbox
                  id="j-terms"
                  checked={field.value}
                  aria-invalid={!!errors.acceptTerms}
                  onCheckedChange={(checked) =>
                    field.onChange(checked === true)
                  }
                />
                <Label htmlFor="j-terms" className="leading-snug">
                  {t(
                    tenant.privacy?.strictConsent
                      ? "terms.labelStrict"
                      : "terms.label",
                    { name: tenant.name }
                  )}
                </Label>
              </div>
            )}
          />
          {errors.acceptTerms ? (
            <p role="alert" className="pl-7 text-sm text-destructive">
              {t("terms.required")}
            </p>
          ) : null}
        </div>
      </Section>

      {mandate ? (
        <Section title={t("mandate.title")}>
          <p className="text-sm text-muted-foreground">{t("mandate.lead")}</p>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            {text("mandateIban", t("mandate.iban"), {
              autoComplete: "off",
              className: "sm:col-span-1",
            })}
            {text("mandateHolder", t("mandate.holder"), {
              autoComplete: "name",
            })}
          </FieldGroup>
          <dl className="grid gap-1 rounded-xl border bg-card p-4 text-sm">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">{t("mandate.creditor")}</dt>
              <dd>{mandate.creditorName}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t("mandate.creditorId")}
              </dt>
              <dd className="font-mono">{mandate.creditorId}</dd>
            </div>
            <p id="j-mandate-text" className="mt-2 leading-snug">
              {mandate.consentText}
            </p>
          </dl>
          <Controller
            control={control}
            name="mandateAccepted"
            render={({ field }) => (
              <div className="flex min-h-11 items-start gap-3 py-2">
                <Checkbox
                  id="j-mandate-accept"
                  checked={field.value}
                  aria-invalid={!!errors.mandateAccepted}
                  aria-describedby="j-mandate-text"
                  onCheckedChange={(checked) =>
                    field.onChange(checked === true)
                  }
                />
                <Label htmlFor="j-mandate-accept" className="leading-snug">
                  {t("mandate.accept", { name: mandate.creditorName })}
                </Label>
              </div>
            )}
          />
          {errors.mandateAccepted ? (
            <p role="alert" className="pl-7 text-sm text-destructive">
              {t("mandate.acceptRequired")}
            </p>
          ) : null}
        </Section>
      ) : null}

      {signupForm?.paymentOnSignup ? (
        <Alert>
          <AlertDescription className="flex flex-col gap-1">
            {signupForm.paymentOnSignup ? (
              <span className="flex items-start gap-2">
                <Banknote className="mt-0.5 size-4 shrink-0" />
                {t("notes.payment")}
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Honeypot: invisible and unreachable for people and assistive tech; bots that fill every input trip it. */}
      <div aria-hidden="true" className="sr-only">
        <label>
          {t("protection.honeypot")}
          <input
            type="text"
            name="company_website"
            tabIndex={-1}
            autoComplete="off"
            defaultValue=""
          />
        </label>
      </div>

      {spamNotice ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{spamNotice}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={signup.isPending || preparing}
          aria-busy={signup.isPending || preparing}
        >
          {signup.isPending || preparing ? (
            <Spinner data-icon="inline-start" />
          ) : null}
          {t("submit")}
        </Button>
        <FieldDescription>
          {t(tenant.privacy?.strictConsent ? "privacyStrict" : "privacy")}
        </FieldDescription>
      </div>
    </form>
  )
}

/** Form state → the exact body `memberSignupSchema` and the API expect. */
function payload(
  values: FormValues,
  fields: CustomFieldDef[],
  formSlug: string | undefined,
  mandate: PublicSignupForm["mandate"]
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    firstName: values.firstName,
    lastName: values.lastName,
    email: values.email,
    acceptTerms: values.acceptTerms,
  }
  for (const key of POLICY_TEXT) {
    const trimmed = values[key].trim()
    if (trimmed) out[key] = trimmed
  }
  if (values.motivation.trim()) out.motivation = values.motivation.trim()
  if (values.tierId) out.tierId = values.tierId
  if (formSlug) {
    out.formSlug = formSlug
    out.consents = Object.entries(values.consents).map(([purpose, given]) => ({
      purpose,
      given,
    }))
  }
  if (mandate) {
    out.mandate = {
      iban: values.mandateIban,
      accountHolder: values.mandateHolder.trim(),
      accepted: values.mandateAccepted,
    }
  }
  const custom: Record<string, unknown> = {}
  for (const field of fields) {
    const value = customFieldPayload(field.type, values.customFields[field.key])
    if (value !== undefined) custom[field.key] = value
  }
  out.customFields = custom
  return out
}
