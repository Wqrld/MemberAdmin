import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import {
  ChevronDown,
  ChevronRight,
  History,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  TriangleAlert,
  Webhook,
} from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  EVENT_ALIASES,
  EVENT_MODULES,
  EVENT_TYPES,
  createWebhookEndpointSchema,
  type EventType,
  type WebhookDeliveryView,
  type WebhookEndpointView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useCreateWebhook,
  useDeleteWebhook,
  useDeliveries,
  useRedeliver,
  useUpdateWebhook,
  useWebhookEndpoints,
  type DeliveryStatus,
} from "../api"
import { SecretDialog } from "../components/secret-dialog"
import { formatStamp } from "../lib"

const VERIFY_SNIPPET = `import crypto from "node:crypto"

// rawBody: the request body exactly as received (a Buffer or string, not parsed JSON)
export function verify(header, rawBody, secret) {
  const [t, v1] = header.split(",").map((part) => part.split("=")[1])
  const expected = crypto.createHmac("sha256", secret).update(\`\${t}.\${rawBody}\`).digest("hex")
  return (
    expected.length === v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1)) &&
    Math.abs(Date.now() / 1000 - Number(t)) < 300
  )
}`

const STATUSES: DeliveryStatus[] = [
  "PENDING",
  "SUCCEEDED",
  "FAILED",
  "EXHAUSTED",
]

/**
 * Events offered for subscription: those of a module production mode hides
 * (absent from the bootstrap) are left out, and the API refuses them too.
 */
function useOfferedEvents(): EventType[] {
  const { modules } = useTenant()
  return React.useMemo(
    () =>
      EVENT_TYPES.filter((type) => {
        const module = EVENT_MODULES[type]
        return !module || module in modules
      }),
    [modules]
  )
}

function eventGroups(types: EventType[]): Array<[string, EventType[]]> {
  const groups = new Map<string, EventType[]>()
  for (const type of types) {
    const key = type.split(".")[0]!
    groups.set(key, [...(groups.get(key) ?? []), type])
  }
  return [...groups.entries()]
}

function VerifySnippet() {
  const { t } = useTranslation("admin-integrations")
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-heading text-base font-semibold">
        {t("hooks.verify.title")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("hooks.verify.body")}</p>
      <pre
        tabIndex={0}
        aria-label={t("hooks.verify.title")}
        className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed"
      >
        {VERIFY_SNIPPET}
      </pre>
      <p className="text-sm text-muted-foreground">
        {t("hooks.verify.headers")}
      </p>
    </section>
  )
}

export function WebhooksPage() {
  const { t } = useTranslation("admin-integrations")
  const endpoints = useWebhookEndpoints()
  const [editing, setEditing] = React.useState<WebhookEndpointView | "new">()
  const [secret, setSecret] = React.useState<string>()
  const [logFor, setLogFor] = React.useState<string>()
  const [deleting, setDeleting] = React.useState<WebhookEndpointView>()
  const remove = useDeleteWebhook()

  const logEndpoint = endpoints.data?.items.find((e) => e.id === logFor)

  return (
    <div className="flex w-full max-w-4xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("hooks.title")}
        description={t("hooks.description")}
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus data-icon="inline-start" />
            {t("hooks.new")}
          </Button>
        }
      />

      {endpoints.isError ? (
        <ErrorState
          error={endpoints.error}
          onRetry={() => void endpoints.refetch()}
        />
      ) : endpoints.isPending ? (
        <Skeleton className="h-40 w-full rounded-xl" aria-busy />
      ) : endpoints.data.items.length === 0 ? (
        <EmptyState
          icon={Webhook}
          title={t("hooks.emptyTitle")}
          description={t("hooks.emptyBody")}
          action={
            <Button onClick={() => setEditing("new")}>{t("hooks.new")}</Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {endpoints.data.items.map((endpoint) => (
            <EndpointRow
              key={endpoint.id}
              endpoint={endpoint}
              onEdit={() => setEditing(endpoint)}
              onLog={() => setLogFor(endpoint.id)}
              onDelete={() => setDeleting(endpoint)}
            />
          ))}
        </ul>
      )}

      <VerifySnippet />

      {editing ? (
        <EndpointDialog
          endpoint={editing === "new" ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onCreated={(value) => {
            setEditing(undefined)
            setSecret(value)
          }}
        />
      ) : null}

      {secret ? (
        <SecretDialog
          title={t("hooks.secret.title")}
          warning={t("hooks.secret.warning")}
          label={t("hooks.secret.label")}
          doneLabel={t("hooks.secret.done")}
          secret={secret}
          onDone={() => setSecret(undefined)}
        />
      ) : null}

      {logEndpoint ? (
        <DeliveryLog
          endpoint={logEndpoint}
          onClose={() => setLogFor(undefined)}
        />
      ) : null}

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(undefined)}
        title={t("hooks.deleteTitle")}
        description={t("hooks.deleteBody", { url: deleting?.url ?? "" })}
        confirmLabel={t("hooks.delete")}
        pending={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(undefined)
              toast.success(t("hooks.deleted"))
            },
            onError: toastError,
          })
        }
      />
    </div>
  )
}

function EndpointRow({
  endpoint,
  onEdit,
  onLog,
  onDelete,
}: {
  endpoint: WebhookEndpointView
  onEdit: () => void
  onLog: () => void
  onDelete: () => void
}) {
  const { t } = useTranslation("admin-integrations")
  const update = useUpdateWebhook()
  const unhealthy = endpoint.disabledAt || endpoint.failureStreak > 0
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="font-mono text-sm font-medium break-all">
            {endpoint.url}
          </span>
          {endpoint.description ? (
            <span className="text-sm text-muted-foreground">
              {endpoint.description}
            </span>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">
              {t("hooks.events", { count: endpoint.eventTypes.length })}
            </Badge>
            {endpoint.disabledAt ? (
              <Badge variant="destructive">
                <TriangleAlert data-icon="inline-start" />
                {t("hooks.disabled")}
              </Badge>
            ) : endpoint.failureStreak > 0 ? (
              <Badge variant="destructive">
                <TriangleAlert data-icon="inline-start" />
                {t("hooks.failureStreak", { count: endpoint.failureStreak })}
              </Badge>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Label htmlFor={`active-${endpoint.id}`} className="sr-only">
            {t("hooks.toggleLabel", { url: endpoint.url })}
          </Label>
          <Switch
            id={`active-${endpoint.id}`}
            checked={endpoint.active && !endpoint.disabledAt}
            disabled={update.isPending}
            onCheckedChange={(active) =>
              update.mutate(
                { id: endpoint.id, input: { active } },
                { onError: toastError }
              )
            }
          />
        </div>
      </div>
      {unhealthy && endpoint.disabledAt ? (
        <Alert variant="destructive">
          <AlertDescription>{t("hooks.disabledBody")}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={onLog}>
          <History data-icon="inline-start" />
          {t("hooks.deliveries")}
        </Button>
        <Button variant="outline" size="sm" onClick={onEdit}>
          <Pencil data-icon="inline-start" />
          {t("hooks.edit")}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDelete}>
          <Trash2 data-icon="inline-start" />
          {t("hooks.delete")}
        </Button>
      </div>
    </li>
  )
}

interface EndpointValues {
  url: string
  description: string
  eventTypes: string[]
  active: boolean
}

function EndpointDialog({
  endpoint,
  onClose,
  onCreated,
}: {
  endpoint: WebhookEndpointView | undefined
  onClose: () => void
  onCreated: (secret: string) => void
}) {
  const { t } = useTranslation("admin-integrations")
  const offered = useOfferedEvents()
  const create = useCreateWebhook()
  const update = useUpdateWebhook()
  const pending = create.isPending || update.isPending

  const form = useForm<EndpointValues>({
    resolver: async (values, context, options) => {
      const result = await zodResolver(createWebhookEndpointSchema)(
        {
          url: values.url,
          description: values.description || null,
          eventTypes: values.eventTypes,
        } as never,
        context,
        options as never
      )
      const errors = { ...result.errors } as Record<string, unknown>
      if (errors.eventTypes)
        errors.eventTypes = {
          type: "required",
          message: t("hooks.form.eventsRequired"),
        }
      if (Object.keys(errors).length > 0)
        return { values: {}, errors: errors as never }
      return { values, errors: {} }
    },
    defaultValues: {
      url: endpoint?.url ?? "",
      description: endpoint?.description ?? "",
      eventTypes: endpoint?.eventTypes ?? [],
      active: endpoint?.active ?? true,
    },
  })
  const { register, control, formState } = form
  const { errors } = formState

  const onError = (error: unknown) => {
    const server = fieldErrors(error)
    const known = Object.keys(server)
    for (const path of known)
      form.setError(path as never, { message: server[path] })
    if (known.length === 0) toastError(error)
  }

  const onSubmit = form.handleSubmit((values) => {
    const base = {
      url: values.url,
      description: values.description || null,
      eventTypes: values.eventTypes as EventType[],
    }
    if (endpoint)
      update.mutate(
        { id: endpoint.id, input: { ...base, active: values.active } },
        {
          onSuccess: () => {
            toast.success(t("hooks.saved"))
            onClose()
          },
          onError,
        }
      )
    else create.mutate(base, { onSuccess: (r) => onCreated(r.secret), onError })
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {endpoint ? t("hooks.form.editTitle") : t("hooks.form.createTitle")}
          </DialogTitle>
          <DialogDescription>{t("hooks.description")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
          <FieldGroup>
            <Field data-invalid={!!errors.url}>
              <FieldLabel htmlFor="w-url">{t("hooks.form.url")}</FieldLabel>
              <Input
                id="w-url"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="https://example.org/hooks/members"
                aria-invalid={!!errors.url}
                {...register("url")}
              />
              <FieldDescription>{t("hooks.form.urlHint")}</FieldDescription>
              <FieldError errors={[errors.url]} />
            </Field>
            <Field data-invalid={!!errors.description}>
              <FieldLabel htmlFor="w-desc">
                {t("hooks.form.description")}
              </FieldLabel>
              <Input id="w-desc" {...register("description")} />
              <FieldError errors={[errors.description]} />
            </Field>

            <Field data-invalid={!!errors.eventTypes}>
              <FieldLabel>{t("hooks.form.events")}</FieldLabel>
              <FieldDescription>{t("hooks.form.eventsHint")}</FieldDescription>
              <Controller
                control={control}
                name="eventTypes"
                render={({ field }) => (
                  <div className="flex flex-col gap-3">
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => field.onChange([...offered])}
                      >
                        {t("hooks.form.selectAll")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => field.onChange([])}
                      >
                        {t("hooks.form.clear")}
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {eventGroups(offered).map(([group, types]) => (
                        <fieldset key={group} className="rounded-lg border p-3">
                          <legend className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                            {t(`hooks.groups.${group}`, {
                              defaultValue: group,
                            })}
                          </legend>
                          {types.map((type) => {
                            const id = `ev-${type}`
                            const aliases = EVENT_ALIASES[type]
                            return (
                              <div
                                key={type}
                                className="flex min-h-11 items-start gap-3 py-2"
                              >
                                <Checkbox
                                  id={id}
                                  checked={field.value.includes(type)}
                                  onCheckedChange={(checked) =>
                                    field.onChange(
                                      checked === true
                                        ? [...field.value, type]
                                        : field.value.filter((x) => x !== type)
                                    )
                                  }
                                />
                                <Label
                                  htmlFor={id}
                                  className="flex flex-col items-start gap-0.5"
                                >
                                  <span className="font-mono text-sm">
                                    {type}
                                  </span>
                                  {aliases ? (
                                    <span className="text-xs font-normal text-muted-foreground">
                                      {t("hooks.alias", {
                                        aliases: aliases.join(", "),
                                      })}
                                    </span>
                                  ) : null}
                                </Label>
                              </div>
                            )
                          })}
                        </fieldset>
                      ))}
                    </div>
                  </div>
                )}
              />
              <FieldError errors={[errors.eventTypes as never]} />
            </Field>

            {endpoint ? (
              <Controller
                control={control}
                name="active"
                render={({ field }) => (
                  <div className="flex items-start gap-3">
                    <Switch
                      id="w-active"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                    <div className="flex flex-col">
                      <Label htmlFor="w-active">{t("hooks.form.active")}</Label>
                      <span className="text-sm text-muted-foreground">
                        {t("hooks.form.activeHint")}
                      </span>
                    </div>
                  </div>
                )}
              />
            ) : null}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {endpoint ? t("common.save") : t("hooks.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function statusVariant(status: DeliveryStatus) {
  return status === "SUCCEEDED"
    ? "secondary"
    : status === "PENDING"
      ? "outline"
      : "destructive"
}

function DeliveryLog({
  endpoint,
  onClose,
}: {
  endpoint: WebhookEndpointView
  onClose: () => void
}) {
  const { t } = useTranslation("admin-integrations")
  const offered = useOfferedEvents()
  const [status, setStatus] = React.useState<DeliveryStatus | "">("")
  const [eventType, setEventType] = React.useState("")
  const deliveries = useDeliveries(endpoint.id, {
    ...(status ? { status } : {}),
    ...(eventType ? { eventType } : {}),
  })
  const items = deliveries.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="pr-8 break-all">
            {t("hooks.log.title", { url: endpoint.url })}
          </DialogTitle>
          <DialogDescription>{t("hooks.log.description")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="d-status">{t("hooks.log.status")}</FieldLabel>
            <NativeSelect
              id="d-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as DeliveryStatus | "")}
            >
              <option value="">{t("hooks.log.allStatuses")}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`hooks.log.statuses.${s}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="d-event">{t("hooks.log.event")}</FieldLabel>
            <NativeSelect
              id="d-event"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
            >
              <option value="">{t("hooks.log.allEvents")}</option>
              {(endpoint.eventTypes.length > 0
                ? endpoint.eventTypes
                : offered
              ).map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>

        {deliveries.isError ? (
          <ErrorState
            error={deliveries.error}
            onRetry={() => void deliveries.refetch()}
          />
        ) : deliveries.isPending ? (
          <Skeleton className="h-32 w-full rounded-xl" aria-busy />
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-muted-foreground">
            {t("hooks.log.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((delivery) => (
              <DeliveryRow
                key={delivery.id}
                delivery={delivery}
                endpoint={endpoint}
              />
            ))}
          </ul>
        )}
        {deliveries.hasNextPage ? (
          <Button
            variant="outline"
            disabled={deliveries.isFetchingNextPage}
            onClick={() => void deliveries.fetchNextPage()}
          >
            {deliveries.isFetchingNextPage ? (
              <Spinner data-icon="inline-start" />
            ) : null}
            {t("common.loadMore")}
          </Button>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DeliveryRow({
  delivery,
  endpoint,
}: {
  delivery: WebhookDeliveryView
  endpoint: WebhookEndpointView
}) {
  const { t } = useTranslation("admin-integrations")
  const { timezone } = useTenant()
  const [open, setOpen] = React.useState(false)
  const redeliver = useRedeliver(endpoint.id)
  const blocked = !!endpoint.disabledAt || !endpoint.active
  const detailId = `delivery-${delivery.id}`

  return (
    <li className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant={statusVariant(delivery.status)}>
          {t(`hooks.log.statuses.${delivery.status}`)}
        </Badge>
        <span className="font-mono text-sm">{delivery.eventType}</span>
        <span className="text-xs text-muted-foreground">
          {t("hooks.log.attempts", { count: delivery.attempts })}
          {" · "}
          {delivery.responseStatus !== null
            ? t("hooks.log.response", { code: delivery.responseStatus })
            : t("hooks.log.noResponse")}
        </span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {formatStamp(delivery.createdAt, timezone)}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <ChevronDown data-icon="inline-start" />
          ) : (
            <ChevronRight data-icon="inline-start" />
          )}
          {open ? t("hooks.log.hide") : t("hooks.log.show")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={redeliver.isPending || blocked}
          title={blocked ? t("hooks.log.redeliverDisabled") : undefined}
          onClick={() =>
            redeliver.mutate(delivery.id, {
              onSuccess: () => toast.success(t("hooks.log.redelivered")),
              onError: toastError,
            })
          }
        >
          {redeliver.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <RotateCw data-icon="inline-start" />
          )}
          {t("hooks.log.redeliver")}
        </Button>
      </div>
      {open ? (
        <dl id={detailId} className="mt-3 grid gap-2 text-sm">
          <Detail
            label={t("hooks.log.eventId")}
            value={delivery.eventId}
            mono
          />
          <Detail
            label={t("hooks.log.delivered")}
            value={formatStamp(delivery.deliveredAt, timezone)}
          />
          {delivery.nextAttemptAt ? (
            <Detail
              label={t("hooks.log.next")}
              value={formatStamp(delivery.nextAttemptAt, timezone)}
            />
          ) : null}
          {delivery.error ? (
            <Detail label={t("hooks.log.error")} value={delivery.error} mono />
          ) : null}
          {delivery.responseExcerpt ? (
            <Detail
              label={t("hooks.log.responseBody")}
              value={delivery.responseExcerpt}
              mono
              block
            />
          ) : null}
          <Detail
            label={t("hooks.log.payload")}
            value={delivery.payloadExcerpt}
            mono
            block
          />
        </dl>
      ) : null}
    </li>
  )
}

function Detail({
  label,
  value,
  mono,
  block,
}: {
  label: string
  value: string
  mono?: boolean
  block?: boolean
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd
        className={
          (mono ? "font-mono text-xs " : "") +
          (block
            ? "max-h-40 overflow-auto rounded-md bg-muted/50 p-2 break-all whitespace-pre-wrap"
            : "break-all")
        }
      >
        {value}
      </dd>
    </div>
  )
}
