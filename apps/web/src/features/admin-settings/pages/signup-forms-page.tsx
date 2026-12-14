import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { ExternalLink, Plus, Trash2 } from "lucide-react"
import {
  Controller,
  useFieldArray,
  useForm,
  useWatch,
  type Resolver,
} from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  KNOWN_CONSENT_PURPOSES,
  createSignupFormSchema,
  type SignupFormView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { useTierOptions } from "@/features/admin-members/api"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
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
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { CopyField } from "../components/copy-field"
import {
  useCreateSignupForm,
  useCustomFields,
  useDeleteSignupForm,
  useSignupForms,
  useUpdateSignupForm,
} from "../api"

interface ConsentRow {
  purpose: string
  label: string
  required: boolean
}

interface FormValues {
  slug: string
  title: string
  introText: string
  tierId: string
  customFieldIds: string[]
  consents: ConsentRow[]
  /** Tri-state select: follow the association, always, never. */
  approval: "inherit" | "yes" | "no"
  paymentOnSignup: boolean
  mandateOnSignup: boolean
  origins: string
  active: boolean
}

function toValues(form?: SignupFormView): FormValues {
  return {
    slug: form?.slug ?? "",
    title: form?.title ?? "",
    introText: form?.introText ?? "",
    tierId: form?.tierId ?? "",
    customFieldIds: form?.customFieldIds ?? [],
    consents:
      form?.consents.map((c) => ({
        purpose: c.purpose,
        label: c.label,
        required: c.required,
      })) ?? [],
    approval:
      form?.requiresApproval == null
        ? "inherit"
        : form.requiresApproval
          ? "yes"
          : "no",
    paymentOnSignup: form?.paymentOnSignup ?? false,
    mandateOnSignup: form?.mandateOnSignup ?? false,
    origins: form?.embedAllowedOrigins.join("\n") ?? "",
    active: form?.active ?? true,
  }
}

function toPayload(values: FormValues) {
  return {
    slug: values.slug,
    title: values.title,
    introText: values.introText.trim() === "" ? null : values.introText,
    tierId: values.tierId === "" ? null : values.tierId,
    customFieldIds: values.customFieldIds,
    consents: values.consents.map((c) => ({
      purpose: c.purpose,
      label: c.label,
      required: c.required,
    })),
    requiresApproval:
      values.approval === "inherit" ? null : values.approval === "yes",
    paymentOnSignup: values.paymentOnSignup,
    mandateOnSignup: values.mandateOnSignup,
    embedAllowedOrigins: values.origins
      .split(/\s*\n\s*/)
      .map((o) => o.trim())
      .filter(Boolean),
    active: values.active,
  }
}

function slugify(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

export function SignupFormsPage() {
  const { t } = useTranslation("admin-settings")
  const forms = useSignupForms()
  const [editing, setEditing] = React.useState<SignupFormView | "new">()

  if (editing) {
    return (
      <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
        <PageHeader
          title={editing === "new" ? t("forms.newTitle") : t("forms.editTitle")}
        />
        <FormEditor
          form={editing === "new" ? undefined : editing}
          onDone={() => setEditing(undefined)}
        />
      </div>
    )
  }

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("forms.title")}
        description={t("forms.description")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("forms.new")}
          </Button>
        }
      />
      {forms.isError ? (
        <ErrorState error={forms.error} onRetry={() => void forms.refetch()} />
      ) : forms.isPending ? (
        <div className="flex flex-col gap-3" aria-busy>
          {[0, 1].map((row) => (
            <Skeleton key={row} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : forms.data.items.length === 0 ? (
        <EmptyState
          title={t("forms.emptyTitle")}
          description={t("forms.emptyBody")}
          action={
            <Button onClick={() => setEditing("new")}>{t("forms.new")}</Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {forms.data.items.map((form) => (
            <FormRow
              key={form.id}
              form={form}
              onEdit={() => setEditing(form)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function FormRow({
  form,
  onEdit,
}: {
  form: SignupFormView
  onEdit: () => void
}) {
  const { t } = useTranslation("admin-settings")
  const tenant = useTenant()
  const update = useUpdateSignupForm()
  const remove = useDeleteSignupForm()
  const [confirm, setConfirm] = React.useState(false)
  const tiers = useTierOptions(true)
  const tier = (tiers.data ?? tenant.signupTiers).find(
    (candidate) => candidate.id === form.tierId
  )

  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{form.title}</span>
            <Badge variant={form.active ? "secondary" : "outline"}>
              {form.active ? t("forms.active") : t("forms.inactive")}
            </Badge>
          </div>
          <span className="font-mono text-sm text-muted-foreground">
            /join/{form.slug}
          </span>
          <span className="text-sm text-muted-foreground">
            {tier ? tier.name : t("forms.noTier")} ·{" "}
            {t("forms.consentCount", { count: form.consents.length })} ·{" "}
            {t("forms.fieldCount", { count: form.customFieldIds.length })}
            {form.blockedCount > 0
              ? ` · ${t("forms.blocked", { count: form.blockedCount })}`
              : ""}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            checked={form.active}
            aria-label={t("forms.active")}
            disabled={update.isPending}
            onCheckedChange={(active) =>
              update.mutate(
                { id: form.id, input: { active } },
                { onError: toastError }
              )
            }
          />
          <Button variant="outline" onClick={onEdit}>
            {t("forms.edit")}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("forms.delete")}
            onClick={() => setConfirm(true)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("forms.deleteTitle", { title: form.title })}
        description={t("forms.deleteBody")}
        confirmLabel={t("forms.delete")}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(form.id, {
            onSuccess: () => {
              setConfirm(false)
              toast.success(t("forms.deleted"))
            },
          })
        }
      />
    </li>
  )
}

function FormEditor({
  form,
  onDone,
}: {
  form: SignupFormView | undefined
  onDone: () => void
}) {
  const { t } = useTranslation("admin-settings")
  const tenant = useTenant()
  const tiers = useTierOptions(true)
  const create = useCreateSignupForm()
  const update = useUpdateSignupForm()
  const fields = useCustomFields()
  const creditorReady = useSignupForms().data?.creditorReady
  const [slugTouched, setSlugTouched] = React.useState(!!form)
  const [preview, setPreview] = React.useState(false)
  const pending = create.isPending || update.isPending

  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values, context, options) => {
      const result = await zodResolver(createSignupFormSchema)(
        toPayload(values) as never,
        context,
        options as never
      )
      if (Object.keys(result.errors).length > 0) {
        const errors = { ...result.errors } as Record<string, unknown>
        // The payload's name for the field differs from the form's.
        if (errors.embedAllowedOrigins)
          errors.origins = errors.embedAllowedOrigins
        return { values: {}, errors: errors as never }
      }
      return { values, errors: {} }
    },
    []
  )

  const methods = useForm<FormValues>({
    resolver,
    defaultValues: toValues(form),
  })
  const { register, control, formState, setValue } = methods
  const { errors, isDirty } = formState
  const consentRows = useFieldArray({ control, name: "consents" })

  const onSubmit = methods.handleSubmit((values) => {
    const payload = createSignupFormSchema.parse(toPayload(values))
    const handlers = {
      onSuccess: () => {
        toast.success(t("forms.saved"))
        onDone()
      },
      onError: (error: unknown) => {
        const server = fieldErrors(error)
        const known = Object.keys(server)
        for (const path of known)
          methods.setError(path as never, { message: server[path] })
        if (known.length === 0) toastError(error)
      },
    }
    if (form) update.mutate({ id: form.id, input: payload }, handlers)
    else create.mutate(payload, handlers)
  })

  const slug = useWatch({ control, name: "slug" })
  const origin = window.location.origin
  const shareUrl = `${origin}/join/${slug}`
  const snippet = `<iframe src="${origin}/join/${slug}?embed=1" title="${tenant.name}" width="100%" height="900" style="border:0" loading="lazy"></iframe>`

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <FieldGroup>
        <Field data-invalid={!!errors.title}>
          <FieldLabel htmlFor="sf-title">{t("forms.fields.title")}</FieldLabel>
          <Input
            id="sf-title"
            aria-invalid={!!errors.title}
            {...register("title", {
              onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                if (!slugTouched) setValue("slug", slugify(event.target.value))
              },
            })}
          />
          <FieldError errors={[errors.title]} />
        </Field>
        <Field data-invalid={!!errors.slug}>
          <FieldLabel htmlFor="sf-slug">{t("forms.fields.slug")}</FieldLabel>
          <Input
            id="sf-slug"
            className="font-mono"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={!!errors.slug}
            {...register("slug", { onChange: () => setSlugTouched(true) })}
          />
          <FieldDescription>
            {form
              ? t("forms.fields.slugChangeHint")
              : t("forms.fields.slugHint")}
          </FieldDescription>
          <FieldError errors={[errors.slug]} />
        </Field>
        <Field data-invalid={!!errors.introText}>
          <FieldLabel htmlFor="sf-intro">{t("forms.fields.intro")}</FieldLabel>
          <Textarea id="sf-intro" rows={3} {...register("introText")} />
          <FieldError errors={[errors.introText]} />
        </Field>
        <Field>
          <FieldLabel htmlFor="sf-tier">{t("forms.fields.tier")}</FieldLabel>
          <NativeSelect id="sf-tier" {...register("tierId")}>
            <option value="">{t("forms.fields.tierNone")}</option>
            {(tiers.data ?? tenant.signupTiers).map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.name}
              </option>
            ))}
          </NativeSelect>
          <FieldDescription>{t("forms.fields.tierHint")}</FieldDescription>
        </Field>
      </FieldGroup>

      <section className="flex flex-col gap-3" aria-labelledby="sf-fields-h">
        <h2 id="sf-fields-h" className="font-heading text-lg font-semibold">
          {t("forms.questionsTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("forms.questionsBody")}
        </p>
        {fields.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : fields.isError ? (
          <ErrorState
            error={fields.error}
            onRetry={() => void fields.refetch()}
          />
        ) : fields.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("forms.noFields")}</p>
        ) : (
          <Controller
            control={control}
            name="customFieldIds"
            render={({ field }) => (
              <ul className="flex flex-col divide-y rounded-xl border bg-card">
                {fields.data.items.map((definition) => {
                  const checked = field.value.includes(definition.id)
                  return (
                    <li
                      key={definition.id}
                      className="flex items-center gap-3 p-3"
                    >
                      <Checkbox
                        id={`sf-cf-${definition.id}`}
                        checked={checked}
                        onCheckedChange={(next) =>
                          field.onChange(
                            next
                              ? [...field.value, definition.id]
                              : field.value.filter((id) => id !== definition.id)
                          )
                        }
                      />
                      <Label
                        htmlFor={`sf-cf-${definition.id}`}
                        className="flex min-h-8 flex-1 flex-wrap items-center gap-x-2"
                      >
                        {definition.label}
                        <span className="text-xs text-muted-foreground">
                          {t(`fields.types.${definition.type}`, {
                            defaultValue: definition.type,
                          })}
                          {definition.required
                            ? ` · ${t("fields.requiredBadge")}`
                            : ""}
                        </span>
                      </Label>
                    </li>
                  )
                })}
              </ul>
            )}
          />
        )}
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="sf-consent-h">
        <h2 id="sf-consent-h" className="font-heading text-lg font-semibold">
          {t("forms.consentsTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("forms.consentsBody")}
        </p>
        <ul className="flex flex-col gap-3">
          {consentRows.fields.map((row, index) => {
            const rowErrors = errors.consents?.[index] as
              Record<string, { message?: string }> | undefined
            return (
              <li
                key={row.id}
                className="flex flex-col gap-3 rounded-xl border bg-card p-3"
              >
                <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
                  <Field data-invalid={!!rowErrors?.purpose}>
                    <FieldLabel htmlFor={`sf-c-${index}-p`}>
                      {t("forms.consent.purpose")}
                    </FieldLabel>
                    <Input
                      id={`sf-c-${index}-p`}
                      list="sf-purposes"
                      className="font-mono uppercase"
                      spellCheck={false}
                      {...register(`consents.${index}.purpose`)}
                    />
                    <FieldError>{rowErrors?.purpose?.message}</FieldError>
                  </Field>
                  <Field data-invalid={!!rowErrors?.label}>
                    <FieldLabel htmlFor={`sf-c-${index}-l`}>
                      {t("forms.consent.label")}
                    </FieldLabel>
                    <Input
                      id={`sf-c-${index}-l`}
                      {...register(`consents.${index}.label`)}
                    />
                    <FieldError>{rowErrors?.label?.message}</FieldError>
                  </Field>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Controller
                    control={control}
                    name={`consents.${index}.required`}
                    render={({ field }) => (
                      <div className="flex min-h-11 items-center gap-3">
                        <Checkbox
                          id={`sf-c-${index}-r`}
                          checked={field.value}
                          onCheckedChange={(next) =>
                            field.onChange(next === true)
                          }
                        />
                        <Label htmlFor={`sf-c-${index}-r`}>
                          {t("forms.consent.required")}
                        </Label>
                      </div>
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => consentRows.remove(index)}
                  >
                    <Trash2 data-icon="inline-start" />
                    {t("forms.consent.remove")}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
        <datalist id="sf-purposes">
          {KNOWN_CONSENT_PURPOSES.map((purpose) => (
            <option key={purpose} value={purpose} />
          ))}
        </datalist>
        {consentRows.fields.length < 10 ? (
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                consentRows.append({
                  purpose: "NEWSLETTER",
                  label: "",
                  required: false,
                })
              }
            >
              <Plus data-icon="inline-start" />
              {t("forms.consent.add")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="sf-opts-h">
        <h2 id="sf-opts-h" className="font-heading text-lg font-semibold">
          {t("forms.optionsTitle")}
        </h2>
        <Field>
          <FieldLabel htmlFor="sf-approval">
            {t("forms.fields.approval")}
          </FieldLabel>
          <NativeSelect id="sf-approval" {...register("approval")}>
            <option value="inherit">
              {t("forms.fields.approvalInherit", {
                state: tenant.requiresApproval
                  ? t("forms.fields.approvalOn")
                  : t("forms.fields.approvalOff"),
              })}
            </option>
            <option value="yes">{t("forms.fields.approvalYes")}</option>
            <option value="no">{t("forms.fields.approvalNo")}</option>
          </NativeSelect>
        </Field>
        {(
          [
            ["paymentOnSignup", "payment"],
            ["mandateOnSignup", "mandate"],
            ["active", "active"],
          ] as const
        ).map(([name, key]) => (
          <Controller
            key={name}
            control={control}
            name={name}
            render={({ field }) => (
              <div className="flex items-start justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <label htmlFor={`sf-${name}`} className="font-medium">
                    {t(`forms.flags.${key}`)}
                  </label>
                  <p className="text-sm text-muted-foreground">
                    {t(`forms.flags.${key}Body`)}
                  </p>
                  {name === "mandateOnSignup" &&
                  field.value &&
                  creditorReady === false ? (
                    <p role="alert" className="text-sm text-destructive">
                      {t("forms.flags.mandateNoCreditor")}
                    </p>
                  ) : null}
                </div>
                <Switch
                  id={`sf-${name}`}
                  checked={field.value}
                  onCheckedChange={field.onChange}
                />
              </div>
            )}
          />
        ))}
        <Field data-invalid={!!errors.origins}>
          <FieldLabel htmlFor="sf-origins">
            {t("forms.fields.origins")}
          </FieldLabel>
          <Textarea
            id="sf-origins"
            rows={3}
            spellCheck={false}
            placeholder="https://www.example.nl"
            className="font-mono text-sm"
            {...register("origins")}
          />
          <FieldDescription>{t("forms.fields.originsHint")}</FieldDescription>
          {errors.origins ? (
            <FieldError>{t("forms.fields.originsInvalid")}</FieldError>
          ) : null}
        </Field>
      </section>

      {form ? (
        <section className="flex flex-col gap-4" aria-labelledby="sf-share-h">
          <h2 id="sf-share-h" className="font-heading text-lg font-semibold">
            {t("forms.shareTitle")}
          </h2>
          <CopyField label={t("forms.shareLink")} value={shareUrl} />
          <CopyField
            label={t("forms.embedSnippet")}
            value={snippet}
            multiline
          />
          <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
            <h3 className="font-medium">{t("forms.spamTitle")}</h3>
            <p className="text-sm" data-testid="blocked-count">
              {t("forms.blocked", { count: form.blockedCount })}
              {form.lastBlockedAt
                ? ` · ${t("forms.blockedLast", {
                    date: new Date(form.lastBlockedAt).toLocaleString(),
                  })}`
                : ""}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("forms.spamBody")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={shareUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              <ExternalLink data-icon="inline-start" />
              {t("forms.open")}
            </a>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPreview((v) => !v)}
            >
              {preview ? t("forms.hidePreview") : t("forms.showPreview")}
            </Button>
          </div>
          {preview ? (
            <iframe
              title={t("forms.previewTitle")}
              src={`/join/${form.slug}?embed=1`}
              className="h-[640px] w-full rounded-xl border"
            />
          ) : null}
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("forms.shareAfterSave")}
        </p>
      )}

      <div className="sticky bottom-20 z-10 flex items-center justify-end gap-3 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-4">
        <span
          className="mr-auto text-sm text-muted-foreground"
          aria-live="polite"
        >
          {isDirty ? t("unsaved") : ""}
        </span>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("forms.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {t("save")}
        </Button>
      </div>
    </form>
  )
}
