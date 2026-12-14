import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  createActivitySchema,
  createActivitySeriesSchema,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type { Activity } from "@/features/activities/api"
import { fieldErrors, toastError } from "@/lib/errors"
import { i18n } from "@/lib/i18n"
import {
  useCommittees,
  useCreateActivity,
  useCreateSeries,
  useGroups,
  usePublishActivity,
  useRoles,
  useUpdateActivity,
} from "../api"
import {
  centsToInput,
  dateToZoned,
  inputToCents,
  timezones,
  zonedToDate,
} from "../lib"
import { RecurrenceFields, type RecurrenceState } from "./recurrence-fields"
import { buildRrule } from "../recurrence"

interface Audience {
  kind: "GROUP" | "COMMITTEE" | "ROLE"
  id: string
}

export interface FormValues {
  title: string
  description: string
  category: string
  startsAt: string
  endsAt: string
  durationMinutes: string
  timezone: string
  locationName: string
  locationAddress: string
  capacity: string
  waitlistEnabled: boolean
  signupOpensAt: string
  signupClosesAt: string
  cancellationDeadline: string
  price: string
  requiresPayment: boolean
  visibility: "PUBLIC" | "MEMBERS" | "RESTRICTED"
  collectAvailability: boolean
  committeeId: string
  audiences: Audience[]
  /** Series only: status of the generated occurrences. */
  status: "DRAFT" | "PUBLISHED"
}

const FIELD_ALIAS: Record<string, keyof FormValues> = {
  priceCents: "price",
  rrule: "startsAt",
}

function emptyValues(timezone: string): FormValues {
  return {
    title: "",
    description: "",
    category: "",
    startsAt: "",
    endsAt: "",
    durationMinutes: "90",
    timezone,
    locationName: "",
    locationAddress: "",
    capacity: "",
    waitlistEnabled: true,
    signupOpensAt: "",
    signupClosesAt: "",
    cancellationDeadline: "",
    price: "",
    requiresPayment: false,
    visibility: "MEMBERS",
    collectAvailability: false,
    committeeId: "",
    audiences: [],
    status: "PUBLISHED",
  }
}

function fromActivity(activity: Activity): FormValues {
  const tz = activity.timezone
  return {
    title: activity.title,
    description: activity.description ?? "",
    category: activity.category ?? "",
    startsAt: dateToZoned(activity.startsAt, tz),
    endsAt: dateToZoned(activity.endsAt, tz),
    durationMinutes: "90",
    timezone: tz,
    locationName: activity.locationName ?? "",
    locationAddress: activity.locationAddress ?? "",
    capacity: activity.capacity ? String(activity.capacity) : "",
    waitlistEnabled: activity.waitlistEnabled,
    signupOpensAt: dateToZoned(activity.signupOpensAt, tz),
    signupClosesAt: dateToZoned(activity.signupClosesAt, tz),
    cancellationDeadline: dateToZoned(activity.cancellationDeadline, tz),
    price: centsToInput(activity.priceCents),
    requiresPayment: activity.requiresPayment,
    visibility: activity.visibility,
    collectAvailability: activity.collectAvailability,
    committeeId: activity.committeeId ?? "",
    audiences: activity.audiences ?? [],
    status: "PUBLISHED",
  }
}

const optionalDate = (local: string, tz: string) =>
  local ? zonedToDate(local, tz) : null

/** The wire body, built from the inputs; the contract schema then judges it. */
function toPayload(
  values: FormValues,
  mode: "single" | "series",
  recurrence: RecurrenceState
): Record<string, unknown> {
  const tz = values.timezone
  const start = zonedToDate(values.startsAt, tz)
  const priceCents = inputToCents(values.price)
  const base: Record<string, unknown> = {
    title: values.title,
    description: values.description.trim() || null,
    timezone: tz,
    startsAt: start,
    locationName: values.locationName.trim() || null,
    locationAddress: values.locationAddress.trim() || null,
    capacity: values.capacity.trim() ? Number(values.capacity) : null,
    waitlistEnabled: values.waitlistEnabled,
    priceCents,
    visibility: values.visibility,
    committeeId: values.committeeId || null,
  }
  const shared = {
    category: values.category.trim() || null,
    signupOpensAt: optionalDate(values.signupOpensAt, tz),
    signupClosesAt: optionalDate(values.signupClosesAt, tz),
    cancellationDeadline: optionalDate(values.cancellationDeadline, tz),
    requiresPayment: values.requiresPayment,
    collectAvailability: values.collectAvailability,
    audiences: values.visibility === "RESTRICTED" ? values.audiences : [],
  }
  if (mode === "series") {
    return {
      ...base,
      ...shared,
      status: values.status,
      rrule: buildRrule(recurrence),
      durationMinutes: Number(values.durationMinutes),
      until: recurrence.until
        ? zonedToDate(`${recurrence.until}T23:59`, tz)
        : null,
    }
  }
  return {
    ...base,
    ...shared,
    endsAt: zonedToDate(values.endsAt, tz),
    allDay: false,
  }
}

export function ActivityForm({
  mode,
  activity,
}: {
  mode: "single" | "series"
  activity?: Activity
}) {
  const { t } = useTranslation("admin-activities")
  const { tenant, can } = useSession()
  const navigate = useNavigate()
  const create = useCreateActivity()
  const update = useUpdateActivity(activity?.id ?? "")
  const createSeries = useCreateSeries()
  const publish = usePublishActivity()
  const editing = !!activity
  const [recurrence, setRecurrence] = React.useState<RecurrenceState>({
    frequency: "WEEKLY",
    interval: 1,
    weekdays: [],
    until: "",
  })
  const resolver = React.useCallback<Resolver<FormValues>>(
    async (values) => {
      const payload = toPayload(values, mode, recurrence)
      const schema =
        mode === "series" ? createActivitySeriesSchema : createActivitySchema
      const parsed = schema.safeParse(payload)
      const errors: Record<string, { type: string; message: string }> = {}
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const head = String(issue.path[0] ?? "")
          const key = FIELD_ALIAS[head] ?? head
          errors[key] ??= {
            type: issue.code,
            message:
              issue.code === "invalid_date"
                ? i18n.t("common:validation.required")
                : issue.message,
          }
        }
      }
      if (mode === "single" && Number.isNaN(inputToCents(values.price))) {
        errors.price = {
          type: "invalid",
          message: "Enter an amount like 12.50",
        }
      }
      if (mode === "series") {
        const duration = Number(values.durationMinutes)
        if (!Number.isFinite(duration))
          errors.durationMinutes = { type: "invalid", message: "Enter minutes" }
      }
      return Object.keys(errors).length > 0
        ? { values: {}, errors: errors as never }
        : { values: values as never, errors: {} }
    },
    [mode, recurrence]
  )

  const form = useForm<FormValues>({
    resolver,
    defaultValues: activity
      ? fromActivity(activity)
      : emptyValues(tenant.timezone),
  })
  const { register, control, formState } = form
  const { errors } = formState
  const visibility = useWatch({ control, name: "visibility" })
  const requiresPayment = useWatch({ control, name: "requiresPayment" })
  const timezone = useWatch({ control, name: "timezone" })
  const startsAt = useWatch({ control, name: "startsAt" })

  const committees = useCommittees(can(PERMISSIONS.COMMITTEES_READ))
  const needsAudience = visibility === "RESTRICTED"
  const groups = useGroups(needsAudience && can(PERMISSIONS.MEMBERS_READ))
  const roles = useRoles(needsAudience && can(PERMISSIONS.ROLES_MANAGE))

  const pending =
    create.isPending ||
    update.isPending ||
    createSeries.isPending ||
    publish.isPending

  const submit = (intent: "save" | "publish") =>
    form.handleSubmit((values) => {
      const payload = toPayload(values, mode, recurrence)
      const parsed = (
        mode === "series" ? createActivitySeriesSchema : createActivitySchema
      ).parse(payload) as Record<string, unknown>

      const onError = (error: unknown) => {
        const server = fieldErrors(error)
        const known = Object.entries(server).filter(([path]) => {
          const key = FIELD_ALIAS[path] ?? path
          return key in values
        })
        for (const [path, message] of known)
          form.setError((FIELD_ALIAS[path] ?? path) as keyof FormValues, {
            message,
          })
        if (known.length === 0) toastError(error)
      }

      if (mode === "series") {
        createSeries.mutate(parsed, {
          onSuccess: (result) => {
            toast.success(
              t(
                parsed.status === "DRAFT"
                  ? "series.createdDraft"
                  : "series.created",
                {
                  count: result.created,
                }
              )
            )
            void navigate({ to: "/admin/activities" })
          },
          onError,
        })
      } else if (activity) {
        update.mutate(parsed, {
          onSuccess: () => {
            toast.success(t("form.saved"))
            void navigate({
              to: "/admin/activities/$id",
              params: { id: activity.id } as never,
            })
          },
          onError,
        })
      } else {
        create.mutate(parsed, {
          onSuccess: (created) => {
            const finish = (published: boolean) => {
              toast.success(
                t(published ? "form.createdPublished" : "form.created")
              )
              void navigate({
                to: "/admin/activities/$id",
                params: { id: created.id } as never,
              })
            }
            if (intent === "publish") {
              publish.mutate(created.id, {
                onSuccess: () => finish(true),
                onError: () => finish(false),
              })
            } else finish(false)
          },
          onError,
        })
      }
    })
  const onSubmit = submit("save")

  const err = (name: keyof FormValues) => (
    <FieldError errors={[errors[name] as never]} />
  )
  const tzList = React.useMemo(() => timezones(timezone), [timezone])
  const locked = activity?.status === "CANCELLED"

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
      {locked ? (
        <Alert variant="destructive">
          <AlertTitle>{t("form.cancelledTitle")}</AlertTitle>
          <AlertDescription>{t("form.cancelledBody")}</AlertDescription>
        </Alert>
      ) : null}

      <fieldset disabled={locked} className="flex flex-col gap-4">
        <Card>
          <CardHeader>
            <CardTitle>{t("form.basics")}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={!!errors.title}>
                <FieldLabel htmlFor="a-title">{t("form.title")}</FieldLabel>
                <Input
                  id="a-title"
                  maxLength={200}
                  autoFocus={!editing}
                  aria-invalid={!!errors.title}
                  {...register("title")}
                />
                {err("title")}
              </Field>
              <Field>
                <FieldLabel htmlFor="a-description">
                  {t("form.description")}
                </FieldLabel>
                <Textarea
                  id="a-description"
                  rows={4}
                  {...register("description")}
                />
              </Field>
              <Field data-invalid={!!errors.category}>
                <FieldLabel htmlFor="a-category">
                  {t("form.category")}
                </FieldLabel>
                <Input
                  id="a-category"
                  maxLength={60}
                  placeholder={t("form.categoryPlaceholder")}
                  {...register("category")}
                />
                <FieldDescription>{t("form.categoryHint")}</FieldDescription>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("form.whenWhere")}</CardTitle>
            <CardDescription>
              {t("form.timezoneNote", { timezone })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.startsAt}>
                <FieldLabel htmlFor="a-starts">
                  {mode === "series"
                    ? t("series.firstStart")
                    : t("form.starts")}
                </FieldLabel>
                <Input
                  id="a-starts"
                  type="datetime-local"
                  aria-invalid={!!errors.startsAt}
                  {...register("startsAt")}
                />
                {err("startsAt")}
              </Field>
              {mode === "single" ? (
                <Field data-invalid={!!errors.endsAt}>
                  <FieldLabel htmlFor="a-ends">{t("form.ends")}</FieldLabel>
                  <Input
                    id="a-ends"
                    type="datetime-local"
                    aria-invalid={!!errors.endsAt}
                    {...register("endsAt")}
                  />
                  {err("endsAt")}
                </Field>
              ) : (
                <Field data-invalid={!!errors.durationMinutes}>
                  <FieldLabel htmlFor="a-duration">
                    {t("series.duration")}
                  </FieldLabel>
                  <Input
                    id="a-duration"
                    type="number"
                    inputMode="numeric"
                    min={5}
                    aria-invalid={!!errors.durationMinutes}
                    {...register("durationMinutes")}
                  />
                  {err("durationMinutes")}
                </Field>
              )}
              <Field data-invalid={!!errors.timezone} className="sm:col-span-2">
                <FieldLabel htmlFor="a-tz">{t("form.timezone")}</FieldLabel>
                <NativeSelect id="a-tz" {...register("timezone")}>
                  {tzList.map((zone) => (
                    <option key={zone} value={zone}>
                      {zone}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel htmlFor="a-loc">{t("form.location")}</FieldLabel>
                <Input id="a-loc" {...register("locationName")} />
              </Field>
              <Field>
                <FieldLabel htmlFor="a-addr">{t("form.address")}</FieldLabel>
                <Input id="a-addr" {...register("locationAddress")} />
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        {mode === "series" ? (
          <RecurrenceFields
            value={recurrence}
            onChange={setRecurrence}
            startLocal={startsAt}
          />
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{t("form.signup")}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.capacity}>
                <FieldLabel htmlFor="a-capacity">
                  {t("form.capacity")}
                </FieldLabel>
                <Input
                  id="a-capacity"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  placeholder={t("form.unlimited")}
                  aria-invalid={!!errors.capacity}
                  {...register("capacity")}
                />
                <FieldDescription>
                  {activity && activity.registeredCount > 0
                    ? t("form.capacityNow", { count: activity.registeredCount })
                    : t("form.capacityHint")}
                </FieldDescription>
                {err("capacity")}
              </Field>
              <Field className="justify-end">
                <Controller
                  control={control}
                  name="waitlistEnabled"
                  render={({ field }) => (
                    <div className="flex items-start gap-3 rounded-lg border p-3">
                      <Switch
                        id="a-waitlist"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                      <div className="flex flex-col gap-0.5">
                        <Label htmlFor="a-waitlist">{t("form.waitlist")}</Label>
                        <p className="text-xs text-muted-foreground">
                          {t("form.waitlistHint")}
                        </p>
                      </div>
                    </div>
                  )}
                />
              </Field>
              {
                <>
                  <Field data-invalid={!!errors.signupOpensAt}>
                    <FieldLabel htmlFor="a-opens">{t("form.opens")}</FieldLabel>
                    <Input
                      id="a-opens"
                      type="datetime-local"
                      {...register("signupOpensAt")}
                    />
                    <FieldDescription>{t("form.opensHint")}</FieldDescription>
                    {err("signupOpensAt")}
                  </Field>
                  <Field data-invalid={!!errors.signupClosesAt}>
                    <FieldLabel htmlFor="a-closes">
                      {t("form.closes")}
                    </FieldLabel>
                    <Input
                      id="a-closes"
                      type="datetime-local"
                      aria-invalid={!!errors.signupClosesAt}
                      {...register("signupClosesAt")}
                    />
                    <FieldDescription>{t("form.closesHint")}</FieldDescription>
                    {err("signupClosesAt")}
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="a-cancel">
                      {t("form.cancelDeadline")}
                    </FieldLabel>
                    <Input
                      id="a-cancel"
                      type="datetime-local"
                      {...register("cancellationDeadline")}
                    />
                    <FieldDescription>
                      {t("form.cancelDeadlineHint")}
                    </FieldDescription>
                  </Field>
                  <Field className="sm:col-span-2">
                    <Controller
                      control={control}
                      name="collectAvailability"
                      render={({ field }) => (
                        <div className="flex items-start gap-3 rounded-lg border p-3">
                          <Switch
                            id="a-avail"
                            checked={field.value}
                            onCheckedChange={field.onChange}
                          />
                          <div className="flex flex-col gap-0.5">
                            <Label htmlFor="a-avail">
                              {t("form.availability")}
                            </Label>
                            <p className="text-xs text-muted-foreground">
                              {t("form.availabilityHint")}
                            </p>
                          </div>
                        </div>
                      )}
                    />
                  </Field>
                </>
              }
              {mode === "series" ? (
                <>
                  <p className="text-sm text-muted-foreground sm:col-span-2">
                    {t("series.offsetsNote")}
                  </p>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="a-status">
                      {t("series.status")}
                    </FieldLabel>
                    <NativeSelect id="a-status" {...register("status")}>
                      <option value="PUBLISHED">
                        {t("series.statusPublished")}
                      </option>
                      <option value="DRAFT">{t("series.statusDraft")}</option>
                    </NativeSelect>
                    <FieldDescription>
                      {t("series.statusHint")}
                    </FieldDescription>
                  </Field>
                </>
              ) : null}
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("form.price")}</CardTitle>
            <CardDescription>
              {t("form.priceNote", { currency: tenant.currency })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.price}>
                <FieldLabel htmlFor="a-price">
                  {t("form.priceAmount")}
                </FieldLabel>
                <Input
                  id="a-price"
                  inputMode="decimal"
                  placeholder="0.00"
                  aria-invalid={!!errors.price}
                  {...register("price")}
                />
                {err("price")}
              </Field>
              {
                <Field className="justify-end">
                  <Controller
                    control={control}
                    name="requiresPayment"
                    render={({ field }) => (
                      <div className="flex items-start gap-3 rounded-lg border p-3">
                        <Switch
                          id="a-paid"
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                        <div className="flex flex-col gap-0.5">
                          <Label htmlFor="a-paid">
                            {t("form.requiresPayment")}
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            {requiresPayment
                              ? t("form.requiresPaymentOn")
                              : t("form.requiresPaymentOff")}
                          </p>
                        </div>
                      </div>
                    )}
                  />
                </Field>
              }
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("form.whoCanSee")}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={!!errors.visibility}>
                <FieldLabel htmlFor="a-visibility">
                  {t("form.visibility")}
                </FieldLabel>
                <NativeSelect id="a-visibility" {...register("visibility")}>
                  <option value="PUBLIC">{t("visibility.PUBLIC")}</option>
                  <option value="MEMBERS">{t("visibility.MEMBERS")}</option>
                  <option value="RESTRICTED">
                    {t("visibility.RESTRICTED")}
                  </option>
                </NativeSelect>
                <FieldDescription>
                  {t(`visibility.${visibility}Hint`)}
                </FieldDescription>
              </Field>

              {needsAudience ? (
                <Controller
                  control={control}
                  name="audiences"
                  render={({ field }) => (
                    <AudiencePicker
                      value={field.value}
                      onChange={field.onChange}
                      groups={groups.data}
                      committees={
                        can(PERMISSIONS.COMMITTEES_READ)
                          ? committees.data
                          : undefined
                      }
                      roles={roles.data}
                      error={
                        errors.audiences
                          ? (errors.audiences as { message?: string }).message
                          : undefined
                      }
                      editing={editing}
                    />
                  )}
                />
              ) : null}

              {can(PERMISSIONS.COMMITTEES_READ) &&
              (committees.data?.length ?? 0) > 0 ? (
                <Field>
                  <FieldLabel htmlFor="a-committee">
                    {t("form.committee")}
                  </FieldLabel>
                  <NativeSelect id="a-committee" {...register("committeeId")}>
                    <option value="">{t("form.noCommittee")}</option>
                    {committees.data?.map((committee) => (
                      <option key={committee.id} value={committee.id}>
                        {committee.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              ) : null}
            </FieldGroup>
          </CardContent>
        </Card>
      </fieldset>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 p-3 backdrop-blur md:static md:mx-0 md:rounded-xl md:border">
        <Button
          type="button"
          variant="ghost"
          className="mr-auto"
          onClick={() =>
            void navigate(
              activity
                ? {
                    to: "/admin/activities/$id",
                    params: { id: activity.id } as never,
                  }
                : { to: "/admin/activities" }
            )
          }
        >
          {t("form.cancel")}
        </Button>
        {!editing &&
        mode === "single" &&
        can(PERMISSIONS.ACTIVITIES_PUBLISH) ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => void submit("publish")()}
          >
            {t("form.createPublish")}
          </Button>
        ) : null}
        <Button type="submit" disabled={pending || locked}>
          {pending ? <Spinner data-icon="inline-start" /> : null}
          {mode === "series"
            ? t("series.create")
            : editing
              ? t("form.save")
              : t("form.createDraft")}
        </Button>
      </div>
    </form>
  )
}

function AudiencePicker({
  value,
  onChange,
  groups,
  committees,
  roles,
  error,
  editing,
}: {
  value: Audience[]
  onChange: (value: Audience[]) => void
  groups: { id: string; name: string }[] | undefined
  committees: { id: string; name: string }[] | undefined
  roles: { id: string; name: string }[] | undefined
  error: string | undefined
  editing: boolean
}) {
  const { t } = useTranslation("admin-activities")
  const toggle = (kind: Audience["kind"], id: string, checked: boolean) =>
    onChange(
      checked
        ? [...value, { kind, id }]
        : value.filter((item) => !(item.kind === kind && item.id === id))
    )
  const sections: [Audience["kind"], typeof groups][] = [
    ["GROUP", groups],
    ["COMMITTEE", committees],
    ["ROLE", roles],
  ]
  return (
    <fieldset
      className="flex flex-col gap-3 rounded-lg border p-3"
      aria-invalid={!!error}
    >
      <legend className="px-1 text-sm font-medium">{t("form.audience")}</legend>
      <p className="text-sm text-muted-foreground">
        {editing ? t("form.audienceEditing") : t("form.audienceHint")}
      </p>
      {sections.map(([kind, list]) =>
        list && list.length > 0 ? (
          <div key={kind} className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground uppercase">
              {t(`audience.${kind}`)}
            </span>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {list.map((item) => {
                const id = `aud-${kind}-${item.id}`
                return (
                  <div key={item.id} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={value.some(
                        (a) => a.kind === kind && a.id === item.id
                      )}
                      onCheckedChange={(checked) =>
                        toggle(kind, item.id, checked === true)
                      }
                    />
                    <Label htmlFor={id}>{item.name}</Label>
                  </div>
                )
              })}
            </div>
          </div>
        ) : null
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
