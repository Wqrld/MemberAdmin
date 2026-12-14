import * as React from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import type { ColumnDef } from "@tanstack/react-table"
import { BookOpen, KeyRound, Plus } from "lucide-react"
import { Controller, useForm, type Resolver } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  API_KEY_SCOPES,
  API_VERSIONS,
  LATEST_API_VERSION,
  PERMISSIONS,
  createApiKeySchema,
  type ApiKeyView,
  type CreatedApiKey,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ResponsiveList } from "@/components/data-table"
import { EmptyState } from "@/components/empty-state"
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
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { fieldErrors, toastError } from "@/lib/errors"
import {
  useApiKeys,
  useCreateApiKey,
  useRevokeApiKey,
  useRoleOptions,
  useTierNames,
} from "../api"
import { SecretDialog } from "../components/secret-dialog"
import { apiOrigin, formatStamp, groupScopes } from "../lib"

export function ApiKeysPage() {
  const { t } = useTranslation("admin-integrations")
  const { timezone } = useTenant()
  const { can } = useSession()
  const [includeRevoked, setIncludeRevoked] = React.useState(false)
  const keys = useApiKeys(includeRevoked)
  const tiers = useTierNames(can(PERMISSIONS.MEMBERS_READ))
  const [creating, setCreating] = React.useState(false)
  const [created, setCreated] = React.useState<CreatedApiKey>()
  const [revoking, setRevoking] = React.useState<ApiKeyView>()
  const revoke = useRevokeApiKey()

  const tierName = React.useMemo(
    () => new Map((tiers.data ?? []).map((tier) => [tier.id, tier.name])),
    [tiers.data]
  )

  const columns = React.useMemo<ColumnDef<ApiKeyView, unknown>[]>(
    () => [
      {
        id: "name",
        header: t("keys.columns.name"),
        meta: { mobile: "title" },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.original.name}</span>
            <span className="font-mono text-xs text-muted-foreground">
              {row.original.prefix}…
            </span>
          </div>
        ),
      },
      {
        id: "access",
        header: t("keys.columns.access"),
        cell: ({ row }) => {
          const k = row.original
          return (
            <div className="flex flex-wrap gap-1">
              {k.roleId || k.roleName ? (
                <Badge variant="secondary">
                  {k.roleName
                    ? t("keys.role", { name: k.roleName })
                    : t("keys.roleDeleted")}
                </Badge>
              ) : null}
              {k.scopes.length > 0 ? (
                <Badge variant="outline" title={k.scopes.join(", ")}>
                  {t("keys.scopeCount", { count: k.scopes.length })}
                </Badge>
              ) : null}
              {!k.roleId && k.scopes.length === 0 ? (
                <span className="text-muted-foreground">
                  {t("keys.noAccess")}
                </span>
              ) : null}
            </div>
          )
        },
      },
      {
        id: "tiers",
        header: t("keys.columns.tiers"),
        cell: ({ row }) => {
          const ids = row.original.membershipTierIds
          if (ids.length === 0)
            return (
              <span className="text-muted-foreground">
                {t("keys.allTiers")}
              </span>
            )
          const names = ids.map((id) => tierName.get(id)).filter(Boolean)
          return names.length === ids.length
            ? names.join(", ")
            : t("keys.tierCount", { count: ids.length })
        },
      },
      {
        id: "version",
        header: t("keys.columns.version"),
        cell: ({ row }) =>
          row.original.apiVersion ? (
            <span className="font-mono text-xs">{row.original.apiVersion}</span>
          ) : (
            <span className="text-muted-foreground">{t("keys.latest")}</span>
          ),
      },
      {
        id: "rate",
        header: t("keys.columns.rate"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {t("keys.perHour", { count: row.original.rateLimitPerHour })}
          </span>
        ),
      },
      {
        id: "lastUsed",
        header: t("keys.columns.lastUsed"),
        cell: ({ row }) =>
          row.original.lastUsedAt ? (
            <span className="whitespace-nowrap">
              {formatStamp(row.original.lastUsedAt, timezone)}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("keys.never")}</span>
          ),
      },
      {
        id: "created",
        header: t("keys.columns.created"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {formatStamp(row.original.createdAt, timezone)}
          </span>
        ),
      },
      {
        id: "status",
        header: t("keys.columns.status"),
        cell: ({ row }) => {
          const k = row.original
          const expired = k.expiresAt && new Date(k.expiresAt) < new Date()
          return (
            <div className="flex flex-col items-start gap-1">
              {k.revokedAt ? (
                <Badge variant="destructive">
                  {t("keys.revoked", {
                    date: formatStamp(k.revokedAt, timezone),
                  })}
                </Badge>
              ) : expired ? (
                <Badge variant="destructive">{t("keys.expired")}</Badge>
              ) : (
                <Badge variant="secondary">{t("keys.active")}</Badge>
              )}
              {k.expiresAt && !k.revokedAt && !expired ? (
                <span className="text-xs text-muted-foreground">
                  {t("keys.expires", {
                    date: formatStamp(k.expiresAt, timezone),
                  })}
                </span>
              ) : null}
            </div>
          )
        },
      },
      {
        id: "actions",
        header: t("keys.columns.actions"),
        cell: ({ row }) =>
          row.original.revokedAt ? null : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRevoking(row.original)}
              aria-label={`${t("keys.revoke")}: ${row.original.name}`}
            >
              {t("keys.revoke")}
            </Button>
          ),
      },
    ],
    [t, timezone, tierName]
  )

  return (
    <div className="flex w-full max-w-6xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("keys.title")}
        description={t("keys.description")}
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            {t("keys.new")}
          </Button>
        }
      />

      <GettingStarted />

      <div className="flex items-center gap-2">
        <Switch
          id="show-revoked"
          checked={includeRevoked}
          onCheckedChange={setIncludeRevoked}
        />
        <Label htmlFor="show-revoked">{t("keys.showRevoked")}</Label>
      </div>

      <ResponsiveList
        columns={columns}
        data={keys.data?.items ?? []}
        getRowId={(row) => row.id}
        isLoading={keys.isPending}
        error={keys.error}
        onRetry={() => void keys.refetch()}
        hasNextPage={false}
        empty={
          <EmptyState
            icon={KeyRound}
            title={t("keys.emptyTitle")}
            description={t("keys.emptyBody")}
            action={
              <Button onClick={() => setCreating(true)}>{t("keys.new")}</Button>
            }
          />
        }
      />

      {creating ? (
        <CreateKeyDialog
          onClose={() => setCreating(false)}
          onCreated={(key) => {
            setCreating(false)
            setCreated(key)
          }}
        />
      ) : null}

      {created ? (
        <SecretDialog
          title={t("keys.secret.title")}
          warning={t("keys.secret.warning")}
          label={t("keys.secret.label")}
          doneLabel={t("keys.secret.done")}
          secret={created.key}
          onDone={() => setCreated(undefined)}
        />
      ) : null}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(undefined)}
        title={t("keys.revokeTitle", { name: revoking?.name ?? "" })}
        description={t("keys.revokeBody")}
        confirmLabel={t("keys.revoke")}
        pending={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking.id, {
            onSuccess: () => {
              setRevoking(undefined)
              toast.success(t("keys.revoked_toast"))
            },
            onError: toastError,
          })
        }
      />
    </div>
  )
}

function GettingStarted() {
  const { t } = useTranslation("admin-integrations")
  const origin = apiOrigin()
  const curl = `curl "${origin}/api/v1/persons?limit=5" \\
  -H "Authorization: Bearer ma_your_key_here" \\
  -H "Api-Version: ${LATEST_API_VERSION}"

# POST: add an Idempotency-Key so a retry cannot create twice
curl -X POST "${origin}/api/v1/persons" \\
  -H "Authorization: Bearer ma_your_key_here" \\
  -H "Api-Version: ${LATEST_API_VERSION}" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{"firstName":"Sam","lastName":"Jansen","email":"sam@example.org"}'`
  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-heading text-lg font-semibold">
            {t("keys.start.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("keys.start.intro")}
          </p>
        </div>
        <a
          href="/api/v1/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted"
        >
          <BookOpen className="size-4" aria-hidden />
          <span className="flex flex-col leading-tight">
            {t("keys.docs")}
            <span className="font-mono text-xs font-normal text-muted-foreground">
              /api/v1/openapi.json
            </span>
          </span>
        </a>
      </div>
      <pre
        tabIndex={0}
        aria-label={t("keys.start.curl")}
        className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed"
      >
        {curl}
      </pre>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
        <li>{t("keys.start.auth")}</li>
        <li>{t("keys.start.version")}</li>
        <li>{t("keys.start.idempotency")}</li>
        <li>{t("keys.start.errors")}</li>
      </ul>
    </section>
  )
}

interface KeyFormValues {
  name: string
  roleId: string
  scopes: string[]
  membershipTierIds: string[]
  apiVersion: string
  rateLimitPerHour: string
  expiresAt: string
}

function CreateKeyDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (key: CreatedApiKey) => void
}) {
  const { t } = useTranslation("admin-integrations")
  const { can } = useSession()
  const canRoles = can(PERMISSIONS.ROLES_MANAGE)
  const canTiers = can(PERMISSIONS.MEMBERS_READ)
  const roles = useRoleOptions(canRoles)
  const tiers = useTierNames(canTiers)
  const create = useCreateApiKey()

  const toPayload = (v: KeyFormValues) => ({
    name: v.name,
    scopes: v.scopes,
    roleId: v.roleId || null,
    membershipTierIds: v.membershipTierIds,
    apiVersion: v.apiVersion || undefined,
    rateLimitPerHour: Number(v.rateLimitPerHour),
    expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`) : null,
  })

  const resolver = React.useCallback<Resolver<KeyFormValues>>(
    async (values, context, options) => {
      const result = await zodResolver(createApiKeySchema)(
        toPayload(values) as never,
        context,
        options as never
      )
      const errors = { ...result.errors } as Record<string, unknown>
      if (!values.roleId && values.scopes.length === 0)
        errors.scopes = {
          type: "required",
          message: t("keys.form.accessRequired"),
        }
      if (Object.keys(errors).length > 0)
        return { values: {}, errors: errors as never }
      return { values, errors: {} }
    },
    [t]
  )

  const form = useForm<KeyFormValues>({
    resolver,
    defaultValues: {
      name: "",
      roleId: "",
      scopes: [],
      membershipTierIds: [],
      apiVersion: LATEST_API_VERSION,
      rateLimitPerHour: "1000",
      expiresAt: "",
    },
  })
  const { register, control, formState } = form
  const { errors } = formState

  const onSubmit = form.handleSubmit((values) => {
    const payload = createApiKeySchema.parse(toPayload(values))
    create.mutate(payload, {
      onSuccess: (key) => onCreated(key),
      onError: (error) => {
        const server = fieldErrors(error)
        const known = Object.keys(server)
        for (const path of known)
          form.setError(path as never, { message: server[path] })
        if (known.length === 0) toastError(error)
      },
    })
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("keys.form.title")}</DialogTitle>
          <DialogDescription>{t("keys.form.description")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="k-name">{t("keys.form.name")}</FieldLabel>
              <Input
                id="k-name"
                aria-invalid={!!errors.name}
                {...register("name")}
              />
              <FieldDescription>{t("keys.form.nameHint")}</FieldDescription>
              <FieldError errors={[errors.name]} />
            </Field>

            <Field>
              <FieldLabel htmlFor="k-role">{t("keys.form.role")}</FieldLabel>
              <NativeSelect
                id="k-role"
                disabled={!canRoles}
                {...register("roleId")}
              >
                <option value="">{t("keys.form.roleNone")}</option>
                {(roles.data ?? []).map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </NativeSelect>
              <FieldDescription>
                {canRoles
                  ? t("keys.form.roleHint")
                  : t("keys.form.roleUnavailable")}
              </FieldDescription>
            </Field>

            <Field data-invalid={!!errors.scopes}>
              <FieldLabel>{t("keys.form.scopes")}</FieldLabel>
              <FieldDescription>{t("keys.form.scopesHint")}</FieldDescription>
              <Controller
                control={control}
                name="scopes"
                render={({ field }) => (
                  <div className="grid gap-3 sm:grid-cols-2">
                    {groupScopes(API_KEY_SCOPES).map(([group, scopes]) => (
                      <fieldset key={group} className="rounded-lg border p-3">
                        <legend className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                          {group}
                        </legend>
                        {scopes.map((scope) => {
                          const id = `scope-${scope}`
                          return (
                            <div
                              key={scope}
                              className="flex min-h-11 items-center gap-3"
                            >
                              <Checkbox
                                id={id}
                                checked={field.value.includes(scope)}
                                onCheckedChange={(checked) =>
                                  field.onChange(
                                    checked === true
                                      ? [...field.value, scope]
                                      : field.value.filter((s) => s !== scope)
                                  )
                                }
                              />
                              <Label htmlFor={id} className="font-mono text-sm">
                                {scope}
                              </Label>
                            </div>
                          )
                        })}
                      </fieldset>
                    ))}
                  </div>
                )}
              />
              <FieldError errors={[errors.scopes as never]} />
            </Field>

            <Field>
              <FieldLabel>{t("keys.form.tiers")}</FieldLabel>
              <FieldDescription>
                {canTiers
                  ? t("keys.form.tiersHint")
                  : t("keys.form.tiersUnavailable")}
              </FieldDescription>
              {canTiers ? (
                <Controller
                  control={control}
                  name="membershipTierIds"
                  render={({ field }) => (
                    <div className="flex flex-wrap gap-x-5">
                      {(tiers.data ?? []).map((tier) => {
                        const id = `tier-${tier.id}`
                        return (
                          <div
                            key={tier.id}
                            className="flex min-h-11 items-center gap-3"
                          >
                            <Checkbox
                              id={id}
                              checked={field.value.includes(tier.id)}
                              onCheckedChange={(checked) =>
                                field.onChange(
                                  checked === true
                                    ? [...field.value, tier.id]
                                    : field.value.filter((x) => x !== tier.id)
                                )
                              }
                            />
                            <Label htmlFor={id}>{tier.name}</Label>
                          </div>
                        )
                      })}
                      {tiers.isPending ? <Spinner /> : null}
                    </div>
                  )}
                />
              ) : null}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="k-version">
                  {t("keys.form.version")}
                </FieldLabel>
                <NativeSelect id="k-version" {...register("apiVersion")}>
                  {API_VERSIONS.map((version) => (
                    <option key={version} value={version}>
                      {version === LATEST_API_VERSION
                        ? t("keys.form.versionLatest", { version })
                        : version}
                    </option>
                  ))}
                </NativeSelect>
                <FieldDescription>
                  {t("keys.form.versionHint")}
                </FieldDescription>
              </Field>
              <Field data-invalid={!!errors.rateLimitPerHour}>
                <FieldLabel htmlFor="k-rate">{t("keys.form.rate")}</FieldLabel>
                <Input
                  id="k-rate"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100000}
                  aria-invalid={!!errors.rateLimitPerHour}
                  {...register("rateLimitPerHour")}
                />
                <FieldError errors={[errors.rateLimitPerHour]} />
              </Field>
            </div>

            <Field data-invalid={!!errors.expiresAt}>
              <FieldLabel htmlFor="k-expires">
                {t("keys.form.expires")}
              </FieldLabel>
              <Input
                id="k-expires"
                type="date"
                className="max-w-48"
                {...register("expiresAt")}
              />
              <FieldError errors={[errors.expiresAt]} />
            </Field>
          </FieldGroup>

          {roles.isError && canRoles ? (
            <Alert variant="destructive">
              <AlertDescription>
                {t("keys.form.roleUnavailable")}
              </AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("keys.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
