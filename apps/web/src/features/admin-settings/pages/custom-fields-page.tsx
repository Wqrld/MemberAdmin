import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Plus } from "lucide-react"
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { createCustomFieldSchema } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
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
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useArchiveCustomField,
  useCreateCustomField,
  useCustomFields,
  useUpdateCustomField,
  type CustomFieldRecord,
} from "../api"

const TYPES = [
  "TEXT",
  "TEXTAREA",
  "NUMBER",
  "DATE",
  "BOOLEAN",
  "SELECT",
  "MULTI_SELECT",
] as const

interface FormValues {
  key: string
  label: string
  type: (typeof TYPES)[number]
  options: string
  required: boolean
  onSignupForm: boolean
  memberEditable: boolean
  position: string
}

const hasOptions = (type: string) =>
  type === "SELECT" || type === "MULTI_SELECT"

function toValues(field?: CustomFieldRecord): FormValues {
  return {
    key: field?.key ?? "",
    label: field?.label ?? "",
    type: (field?.type as FormValues["type"]) ?? "TEXT",
    options: field?.options.join("\n") ?? "",
    required: field?.required ?? false,
    onSignupForm: field?.onSignupForm ?? false,
    memberEditable: field?.memberEditable ?? true,
    position: String(field?.position ?? 0),
  }
}

function toPayload(values: FormValues) {
  return {
    key: values.key,
    label: values.label,
    type: values.type,
    options: hasOptions(values.type)
      ? values.options
          .split("\n")
          .map((o) => o.trim())
          .filter(Boolean)
      : [],
    required: values.required,
    onSignupForm: values.onSignupForm,
    memberEditable: values.memberEditable,
    position: Number(values.position) || 0,
  }
}

export function CustomFieldsPage() {
  const { t } = useTranslation("admin-settings")
  const fields = useCustomFields()
  const [editing, setEditing] = React.useState<CustomFieldRecord | "new">()

  if (editing) {
    return (
      <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
        <PageHeader
          title={
            editing === "new" ? t("fields.newTitle") : t("fields.editTitle")
          }
        />
        <FieldEditor
          field={editing === "new" ? undefined : editing}
          onDone={() => setEditing(undefined)}
        />
      </div>
    )
  }

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("fields.title")}
        description={t("fields.description")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("fields.new")}
          </Button>
        }
      />
      {fields.isError ? (
        <ErrorState
          error={fields.error}
          onRetry={() => void fields.refetch()}
        />
      ) : fields.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" aria-busy />
      ) : fields.data.items.length === 0 ? (
        <EmptyState
          title={t("fields.emptyTitle")}
          description={t("fields.emptyBody")}
          action={
            <Button onClick={() => setEditing("new")}>{t("fields.new")}</Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {fields.data.items.map((field) => (
            <FieldRow
              key={field.id}
              field={field}
              onEdit={() => setEditing(field)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

function FieldRow({
  field,
  onEdit,
}: {
  field: CustomFieldRecord
  onEdit: () => void
}) {
  const { t } = useTranslation("admin-settings")
  const archive = useArchiveCustomField()
  const [confirm, setConfirm] = React.useState(false)
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{field.label}</span>
          <Badge variant="outline">{t(`fields.types.${field.type}`)}</Badge>
          {field.required ? (
            <Badge variant="secondary">{t("fields.requiredBadge")}</Badge>
          ) : null}
          {field.onSignupForm ? (
            <Badge variant="secondary">{t("fields.onSignupBadge")}</Badge>
          ) : null}
        </div>
        <span className="font-mono text-sm text-muted-foreground">
          {field.key}
        </span>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onEdit}>
          {t("forms.edit")}
        </Button>
        <Button variant="ghost" onClick={() => setConfirm(true)}>
          {t("fields.archive")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("fields.archiveTitle", { label: field.label })}
        description={t("fields.archiveBody")}
        confirmLabel={t("fields.archive")}
        pending={archive.isPending}
        onConfirm={() =>
          archive.mutate(field.id, {
            onSuccess: () => {
              setConfirm(false)
              toast.success(t("fields.archived"))
            },
          })
        }
      />
    </li>
  )
}

function FieldEditor({
  field,
  onDone,
}: {
  field: CustomFieldRecord | undefined
  onDone: () => void
}) {
  const { t } = useTranslation("admin-settings")
  const create = useCreateCustomField()
  const update = useUpdateCustomField()
  const pending = create.isPending || update.isPending

  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values, context, options) => {
      const result = await zodResolver(createCustomFieldSchema)(
        toPayload(values) as never,
        context,
        options as never
      )
      const errors = { ...result.errors } as Record<string, unknown>
      if (hasOptions(values.type) && toPayload(values).options.length === 0)
        errors.options = {
          type: "required",
          message: t("fields.optionsRequired"),
        }
      if (Object.keys(errors).length > 0)
        return { values: {}, errors: errors as never }
      return { values, errors: {} }
    },
    [t]
  )

  const form = useForm<FormValues>({ resolver, defaultValues: toValues(field) })
  const { register, control, formState } = form
  const { errors } = formState
  const type = useWatch({ control, name: "type" })

  const onSubmit = form.handleSubmit((values) => {
    const payload = createCustomFieldSchema.parse(toPayload(values))
    const handlers = {
      onSuccess: () => {
        toast.success(t("fields.saved"))
        onDone()
      },
      onError: (error: unknown) => {
        const server = fieldErrors(error)
        const known = Object.keys(server)
        for (const path of known)
          form.setError(path as never, { message: server[path] })
        if (known.length === 0) {
          if ((error as { code?: string }).code === "custom_field.key_taken")
            form.setError("key", { message: t("fields.keyTaken") })
          else toastError(error)
        }
      },
    }
    if (field) {
      // The key is what answers are stored under: it never changes after creation.
      const { key: _key, ...rest } = payload
      void _key
      update.mutate({ id: field.id, input: rest }, handlers)
    } else create.mutate(payload, handlers)
  })

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
      <FieldGroup>
        <Field data-invalid={!!errors.label}>
          <FieldLabel htmlFor="cf-label">{t("fields.label")}</FieldLabel>
          <Input
            id="cf-label"
            aria-invalid={!!errors.label}
            {...register("label")}
          />
          <FieldError errors={[errors.label]} />
        </Field>
        <Field data-invalid={!!errors.key}>
          <FieldLabel htmlFor="cf-key">{t("fields.key")}</FieldLabel>
          <Input
            id="cf-key"
            className="font-mono"
            spellCheck={false}
            autoCapitalize="none"
            disabled={!!field}
            aria-invalid={!!errors.key}
            {...register("key")}
          />
          <FieldDescription>{t("fields.keyHint")}</FieldDescription>
          <FieldError errors={[errors.key]} />
        </Field>
        <Field>
          <FieldLabel htmlFor="cf-type">{t("fields.type")}</FieldLabel>
          <NativeSelect id="cf-type" {...register("type")}>
            {TYPES.map((value) => (
              <option key={value} value={value}>
                {t(`fields.types.${value}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {hasOptions(type) ? (
          <Field data-invalid={!!errors.options}>
            <FieldLabel htmlFor="cf-options">{t("fields.options")}</FieldLabel>
            <Textarea id="cf-options" rows={4} {...register("options")} />
            <FieldDescription>{t("fields.optionsHint")}</FieldDescription>
            <FieldError errors={[errors.options]} />
          </Field>
        ) : null}
        <Field data-invalid={!!errors.position}>
          <FieldLabel htmlFor="cf-position">{t("fields.position")}</FieldLabel>
          <Input
            id="cf-position"
            type="number"
            inputMode="numeric"
            min={0}
            max={1000}
            className="max-w-32"
            {...register("position")}
          />
          <FieldDescription>{t("fields.positionHint")}</FieldDescription>
          <FieldError errors={[errors.position]} />
        </Field>
      </FieldGroup>

      {(
        [
          ["required", "required"],
          ["onSignupForm", "onSignup"],
          ["memberEditable", "memberEditable"],
        ] as const
      ).map(([name, key]) => (
        <Controller
          key={name}
          control={control}
          name={name}
          render={({ field: f }) => (
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <label htmlFor={`cf-${name}`} className="font-medium">
                  {t(`fields.flags.${key}`)}
                </label>
                <p className="text-sm text-muted-foreground">
                  {t(`fields.flags.${key}Body`)}
                </p>
              </div>
              <Switch
                id={`cf-${name}`}
                checked={f.value}
                onCheckedChange={f.onChange}
              />
            </div>
          )}
        />
      ))}

      <div className="flex justify-end gap-3">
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
