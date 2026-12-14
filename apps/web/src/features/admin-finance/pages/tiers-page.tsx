import * as React from "react"
import { Layers, Pencil, Plus, Trash2 } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, createMembershipTierSchema } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { errorMessage, fieldErrors } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  useArchiveTier,
  useCreateTier,
  useTiers,
  useUpdateTier,
  type TierRow,
} from "../api"
import { centsToInput, parseMoney } from "../lib"

interface FormValues {
  name: string
  description: string
  price: string
  billingInterval: TierRow["billingInterval"]
  selfServe: boolean
  requiresApproval: boolean
  requiresStudentVerification: boolean
}

const INTERVALS = ["YEARLY", "QUARTERLY", "MONTHLY", "ONE_TIME"] as const

export function TiersPage() {
  const { t } = useTranslation("admin-finance")
  const tiers = useTiers()
  const archive = useArchiveTier()
  const [editing, setEditing] = React.useState<TierRow | "new" | null>(null)
  const [archiving, setArchiving] = React.useState<TierRow | null>(null)

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("tiers.title")}
        description={t("tiers.description")}
        actions={
          <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("tiers.add")}
            </Button>
          </Can>
        }
      />
      {tiers.isError ? (
        <ErrorState error={tiers.error} onRetry={() => void tiers.refetch()} />
      ) : !tiers.data ? (
        <Skeleton className="h-40 w-full rounded-xl" aria-busy />
      ) : tiers.data.length === 0 ? (
        <EmptyState
          icon={Layers}
          title={t("tiers.none")}
          description={t("tiers.noneBody")}
          action={
            <Button onClick={() => setEditing("new")}>
              <Plus data-icon="inline-start" />
              {t("tiers.add")}
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {tiers.data.map((tier) => (
            <li key={tier.id}>
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {tier.name}
                    {tier.selfServe ? (
                      <Badge variant="secondary">{t("tiers.selfServe")}</Badge>
                    ) : null}
                    {tier.requiresApproval ? (
                      <Badge variant="outline">{t("tiers.approval")}</Badge>
                    ) : null}
                    {tier.requiresStudentVerification ? (
                      <Badge variant="outline">{t("tiers.student")}</Badge>
                    ) : null}
                  </CardTitle>
                  <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
                    <div className="col-start-2 row-span-2 row-start-1 flex gap-1 self-start justify-self-end">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(tier)}
                      >
                        <Pencil data-icon="inline-start" />
                        {t("common.edit")}
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("tiers.archive")}
                        onClick={() => setArchiving(tier)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </Can>
                </CardHeader>
                <CardContent className="flex flex-col gap-1 text-sm">
                  <p className="font-heading text-xl font-semibold tabular-nums">
                    {formatMoney(tier.priceCents, tier.currency)}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">
                      {t(`tiers.interval.${tier.billingInterval}`)}
                    </span>
                  </p>
                  {tier.description ? (
                    <p className="text-muted-foreground">{tier.description}</p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {t("tiers.duesNote")}
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <TierDialog
          key={editing === "new" ? "new" : editing.id}
          tier={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("tiers.archiveTitle")}
        description={t("tiers.archiveBody", { name: archiving?.name ?? "" })}
        confirmLabel={t("tiers.archive")}
        pending={archive.isPending}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success(t("tiers.archived"))
              setArchiving(null)
            },
          })
        }
      />
    </div>
  )
}

function TierDialog({
  tier,
  onClose,
}: {
  tier: TierRow | null
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const create = useCreateTier()
  const update = useUpdateTier()
  const form = useForm<FormValues>({
    defaultValues: {
      name: tier?.name ?? "",
      description: tier?.description ?? "",
      price: tier ? centsToInput(tier.priceCents) : "",
      billingInterval: tier?.billingInterval ?? "YEARLY",
      selfServe: tier?.selfServe ?? true,
      requiresApproval: tier?.requiresApproval ?? true,
      requiresStudentVerification: tier?.requiresStudentVerification ?? false,
    },
  })
  const { register, control, formState } = form
  const { errors } = formState
  const pending = create.isPending || update.isPending

  const onSubmit = form.handleSubmit((values) => {
    const priceCents = parseMoney(values.price)
    if (priceCents === undefined) {
      form.setError("price", { message: t("dues.errors.amount") })
      return
    }
    const parsed = createMembershipTierSchema.safeParse({
      name: values.name,
      description: values.description.trim() || null,
      priceCents,
      billingInterval: values.billingInterval,
      selfServe: values.selfServe,
      requiresApproval: values.requiresApproval,
      requiresStudentVerification: values.requiresStudentVerification,
      ...(tier ? { position: tier.position } : {}),
    })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      const path = String(issue?.path[0] ?? "name")
      form.setError(
        (path === "priceCents" ? "price" : path) as keyof FormValues,
        {
          message: issue?.message ?? t("dues.errors.invalid"),
        }
      )
      return
    }
    const done = () => {
      toast.success(t("tiers.saved"))
      onClose()
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (server.name) form.setError("name", { message: server.name })
      else toast.error(errorMessage(error))
    }
    if (tier)
      update.mutate(
        { id: tier.id, ...parsed.data },
        { onSuccess: done, onError }
      )
    else create.mutate(parsed.data, { onSuccess: done, onError })
  })

  const toggle = (
    name: "selfServe" | "requiresApproval" | "requiresStudentVerification"
  ) => (
    <Field orientation="horizontal">
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <Switch
            id={`tier-${name}`}
            checked={field.value}
            onCheckedChange={field.onChange}
          />
        )}
      />
      <div className="flex flex-col gap-0.5">
        <FieldLabel htmlFor={`tier-${name}`}>
          {t(`tiers.flags.${name}`)}
        </FieldLabel>
        <FieldDescription>{t(`tiers.flags.${name}Hint`)}</FieldDescription>
      </div>
    </Field>
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {tier ? t("tiers.editTitle") : t("tiers.addTitle")}
          </DialogTitle>
          <DialogDescription>{t("tiers.formHint")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <FieldGroup>
            <Field data-invalid={!!errors.name}>
              <FieldLabel htmlFor="tier-name">{t("tiers.name")}</FieldLabel>
              <Input
                id="tier-name"
                aria-invalid={!!errors.name}
                {...register("name")}
              />
              <FieldError errors={[errors.name]} />
            </Field>
            <Field>
              <FieldLabel htmlFor="tier-desc">
                {t("tiers.descriptionLabel")}
              </FieldLabel>
              <Textarea id="tier-desc" rows={2} {...register("description")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.price}>
                <FieldLabel htmlFor="tier-price">{t("tiers.price")}</FieldLabel>
                <Input
                  id="tier-price"
                  inputMode="decimal"
                  aria-invalid={!!errors.price}
                  {...register("price")}
                />
                <FieldError errors={[errors.price]} />
              </Field>
              <Field>
                <FieldLabel htmlFor="tier-interval">
                  {t("tiers.intervalLabel")}
                </FieldLabel>
                <NativeSelect
                  id="tier-interval"
                  {...register("billingInterval")}
                >
                  {INTERVALS.map((interval) => (
                    <option key={interval} value={interval}>
                      {t(`tiers.interval.${interval}`)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            {toggle("selfServe")}
            {toggle("requiresApproval")}
            {toggle("requiresStudentVerification")}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
