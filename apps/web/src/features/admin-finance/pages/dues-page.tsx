import * as React from "react"
import { Calculator, Pencil, Plus, Trash2 } from "lucide-react"
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, createDuesRuleSchema } from "@memberadmin/contracts"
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
import { errorMessage, fieldErrors } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  useArchiveDuesRule,
  useCreateDuesRule,
  useDuesExample,
  useDuesRules,
  useTiers,
  useUpdateDuesRule,
  type DuesRule,
  type TierRow,
} from "../api"
import {
  DUES_PERIODS,
  centsToInput,
  currentPeriod,
  parseMoney,
  periodOptions,
} from "../lib"

interface FormValues {
  tierId: string
  name: string
  amount: string
  period: string
  brackets: { maxAge: string; amount: string }[]
  refMonth: string
  refDay: string
  proRata: boolean
}

const pad = (value: string) => value.padStart(2, "0")

function toValues(rule: DuesRule | null, tierId: string): FormValues {
  const [month = "", day = ""] = rule?.ageReferenceDate?.split("-") ?? []
  return {
    tierId: rule?.tierId ?? tierId,
    name: rule && rule.name !== rule.tierName ? rule.name : "",
    amount: rule ? centsToInput(rule.amountCents) : "",
    period: rule?.period ?? "YEARLY",
    brackets: (rule?.ageDiscounts ?? []).map((bracket) => ({
      maxAge: String(bracket.maxAge),
      amount: centsToInput(bracket.amountCents),
    })),
    refMonth: month,
    refDay: day,
    proRata: rule?.proRata ?? false,
  }
}

/** Form values → the contract's input shape; undefined parts mean "invalid". */
function toInput(values: FormValues) {
  const amountCents = parseMoney(values.amount)
  const ageDiscounts = values.brackets.map((bracket) => ({
    maxAge: Number(bracket.maxAge),
    amountCents: parseMoney(bracket.amount),
  }))
  const ageReferenceDate =
    values.refMonth && values.refDay
      ? `${pad(values.refMonth)}-${pad(values.refDay)}`
      : null
  return {
    tierId: values.tierId,
    ...(values.name.trim() ? { name: values.name.trim() } : {}),
    amountCents,
    period: values.period,
    ageDiscounts,
    ageReferenceDate,
    proRata: values.proRata,
  }
}

export function DuesPage() {
  const { t } = useTranslation("admin-finance")
  const rules = useDuesRules()
  const tiers = useTiers()
  const archive = useArchiveDuesRule()
  const [editing, setEditing] = React.useState<{
    rule: DuesRule | null
    tierId: string
  } | null>(null)
  const [archiving, setArchiving] = React.useState<DuesRule | null>(null)

  const loaded = rules.data && tiers.data
  const ruleByTier = new Map(
    (rules.data ?? []).map((rule) => [rule.tierId, rule])
  )
  const without = (tiers.data ?? []).filter(
    (tier) => !tier.archivedAt && !ruleByTier.has(tier.id)
  )

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("dues.title")}
        description={t("dues.description")}
        actions={
          <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
            <Button
              disabled={without.length === 0}
              onClick={() =>
                setEditing({ rule: null, tierId: without[0]?.id ?? "" })
              }
            >
              <Plus data-icon="inline-start" />
              {t("dues.add")}
            </Button>
          </Can>
        }
      />

      {rules.isError || tiers.isError ? (
        <ErrorState
          error={rules.error ?? tiers.error}
          onRetry={() => {
            void rules.refetch()
            void tiers.refetch()
          }}
        />
      ) : !loaded ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-36 w-full rounded-xl" />
          <Skeleton className="h-36 w-full rounded-xl" />
        </div>
      ) : rules.data.length === 0 ? (
        <EmptyState
          icon={Calculator}
          title={t("dues.none")}
          description={t("dues.noneBody")}
          action={
            without.length > 0 ? (
              <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
                <Button
                  onClick={() =>
                    setEditing({ rule: null, tierId: without[0]?.id ?? "" })
                  }
                >
                  <Plus data-icon="inline-start" />
                  {t("dues.add")}
                </Button>
              </Can>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {rules.data.map((rule) => (
            <li key={rule.id}>
              <RuleCard
                rule={rule}
                onEdit={() => setEditing({ rule, tierId: rule.tierId })}
                onArchive={() => setArchiving(rule)}
              />
            </li>
          ))}
        </ul>
      )}

      {loaded && without.length > 0 && rules.data.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("dues.tiersWithout", {
            names: without.map((tier) => tier.name).join(", "),
          })}
        </p>
      ) : null}

      {editing ? (
        <RuleDialog
          key={editing.rule?.id ?? "new"}
          rule={editing.rule}
          tierId={editing.tierId}
          tiers={without}
          allTiers={tiers.data ?? []}
          onClose={() => setEditing(null)}
        />
      ) : null}

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={t("dues.archiveTitle")}
        description={t("dues.archiveBody", { name: archiving?.tierName ?? "" })}
        confirmLabel={t("dues.archive")}
        pending={archive.isPending}
        onConfirm={() =>
          archiving &&
          archive.mutate(archiving.id, {
            onSuccess: () => {
              toast.success(t("dues.archived"))
              setArchiving(null)
            },
          })
        }
      />
    </div>
  )
}

function RuleCard({
  rule,
  onEdit,
  onArchive,
}: {
  rule: DuesRule
  onEdit: () => void
  onArchive: () => void
}) {
  const { t } = useTranslation("admin-finance")
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {rule.tierName}
          <Badge variant="secondary">{t(`dues.period.${rule.period}`)}</Badge>
          {rule.proRata ? (
            <Badge variant="outline">{t("dues.proRata")}</Badge>
          ) : null}
        </CardTitle>
        <Can permission={PERMISSIONS.MEMBERSHIPS_MANAGE}>
          <div className="col-start-2 row-span-2 row-start-1 flex gap-1 self-start justify-self-end">
            <Button size="sm" variant="outline" onClick={onEdit}>
              <Pencil data-icon="inline-start" />
              {t("common.edit")}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("dues.archive")}
              onClick={onArchive}
            >
              <Trash2 />
            </Button>
          </div>
        </Can>
      </CardHeader>
      <CardContent className="flex flex-col gap-1.5 text-sm">
        <p className="font-heading text-2xl font-semibold tabular-nums">
          {formatMoney(rule.amountCents, rule.currency)}
          <span className="ml-2 text-sm font-normal text-muted-foreground">
            {t(`dues.per.${rule.period}`)}
          </span>
        </p>
        {rule.ageDiscounts.length > 0 ? (
          <ul className="text-muted-foreground">
            {rule.ageDiscounts.map((bracket) => (
              <li key={bracket.maxAge}>
                {t("dues.bracketLine", {
                  age: bracket.maxAge,
                  amount: formatMoney(bracket.amountCents, rule.currency),
                  date: rule.ageReferenceDate
                    ? t("dues.onDate", { date: rule.ageReferenceDate })
                    : t("dues.onPeriodStart"),
                })}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t("dues.noBrackets")}</p>
        )}
      </CardContent>
    </Card>
  )
}

function RuleDialog({
  rule,
  tierId,
  tiers,
  allTiers,
  onClose,
}: {
  rule: DuesRule | null
  tierId: string
  tiers: TierRow[]
  allTiers: TierRow[]
  onClose: () => void
}) {
  const { t } = useTranslation("admin-finance")
  const create = useCreateDuesRule()
  const update = useUpdateDuesRule()
  const form = useForm<FormValues>({ defaultValues: toValues(rule, tierId) })
  const { register, control, formState } = form
  const { errors } = formState
  const brackets = useFieldArray({ control, name: "brackets" })
  const values = useWatch({ control }) as FormValues
  const pending = create.isPending || update.isPending

  const onSubmit = form.handleSubmit((raw) => {
    const input = toInput(raw)
    let blocked = false
    if (input.amountCents === undefined) {
      form.setError("amount", { message: t("dues.errors.amount") })
      blocked = true
    }
    input.ageDiscounts.forEach((bracket, index) => {
      if (!Number.isInteger(bracket.maxAge) || bracket.maxAge < 0) {
        form.setError(`brackets.${index}.maxAge`, {
          message: t("dues.errors.age"),
        })
        blocked = true
      }
      if (bracket.amountCents === undefined) {
        form.setError(`brackets.${index}.amount`, {
          message: t("dues.errors.amount"),
        })
        blocked = true
      }
    })
    if (raw.refMonth !== "" && raw.refDay === "") {
      form.setError("refDay", { message: t("dues.errors.refDate") })
      blocked = true
    }
    if (blocked) return
    const parsed = createDuesRuleSchema.safeParse(input)
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? t("dues.errors.invalid"))
      return
    }
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (server.amountCents)
        form.setError("amount", { message: server.amountCents })
      else toast.error(errorMessage(error))
    }
    const done = () => {
      toast.success(t("dues.saved"))
      onClose()
    }
    if (rule) {
      const { tierId: _ignored, ...rest } = parsed.data
      void _ignored
      update.mutate({ id: rule.id, ...rest }, { onSuccess: done, onError })
    } else {
      create.mutate(parsed.data, { onSuccess: done, onError })
    }
  })

  const tierOptions = rule
    ? allTiers.filter((tier) => tier.id === rule.tierId)
    : tiers

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {rule ? t("dues.editTitle") : t("dues.addTitle")}
          </DialogTitle>
          <DialogDescription>{t("dues.formHint")}</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="dr-tier">{t("dues.tier")}</FieldLabel>
              <NativeSelect
                id="dr-tier"
                disabled={!!rule}
                {...register("tierId")}
              >
                {tierOptions.map((tier) => (
                  <option key={tier.id} value={tier.id}>
                    {tier.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={!!errors.amount}>
                <FieldLabel htmlFor="dr-amount">{t("dues.amount")}</FieldLabel>
                <Input
                  id="dr-amount"
                  inputMode="decimal"
                  placeholder="125,00"
                  aria-invalid={!!errors.amount}
                  {...register("amount")}
                />
                <FieldError errors={[errors.amount]} />
              </Field>
              <Field>
                <FieldLabel htmlFor="dr-period">
                  {t("dues.periodLabel")}
                </FieldLabel>
                <NativeSelect id="dr-period" {...register("period")}>
                  {DUES_PERIODS.map((period) => (
                    <option key={period} value={period}>
                      {t(`dues.period.${period}`)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="dr-name">{t("dues.name")}</FieldLabel>
              <Input id="dr-name" {...register("name")} />
              <FieldDescription>{t("dues.nameHint")}</FieldDescription>
            </Field>

            <fieldset className="flex flex-col gap-3 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">
                {t("dues.brackets")}
              </legend>
              <p className="text-sm text-muted-foreground">
                {t("dues.bracketsHint")}
              </p>
              {brackets.fields.map((field, index) => (
                <div
                  key={field.id}
                  className="grid grid-cols-[1fr_1fr_auto] items-start gap-2"
                >
                  <Field data-invalid={!!errors.brackets?.[index]?.maxAge}>
                    <FieldLabel
                      htmlFor={`dr-age-${index}`}
                      className="text-xs text-muted-foreground"
                    >
                      {t("dues.upToAge")}
                    </FieldLabel>
                    <Input
                      id={`dr-age-${index}`}
                      inputMode="numeric"
                      {...register(`brackets.${index}.maxAge`)}
                    />
                    <FieldError errors={[errors.brackets?.[index]?.maxAge]} />
                  </Field>
                  <Field data-invalid={!!errors.brackets?.[index]?.amount}>
                    <FieldLabel
                      htmlFor={`dr-bamount-${index}`}
                      className="text-xs text-muted-foreground"
                    >
                      {t("dues.pays")}
                    </FieldLabel>
                    <Input
                      id={`dr-bamount-${index}`}
                      inputMode="decimal"
                      {...register(`brackets.${index}.amount`)}
                    />
                    <FieldError errors={[errors.brackets?.[index]?.amount]} />
                  </Field>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="mt-5"
                    aria-label={t("dues.removeBracket")}
                    onClick={() => brackets.remove(index)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap items-end gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={brackets.fields.length >= 10}
                  onClick={() => brackets.append({ maxAge: "", amount: "" })}
                >
                  <Plus data-icon="inline-start" />
                  {t("dues.addBracket")}
                </Button>
              </div>
              {brackets.fields.length > 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  <Field>
                    <FieldLabel htmlFor="dr-month">
                      {t("dues.refMonth")}
                    </FieldLabel>
                    <NativeSelect id="dr-month" {...register("refMonth")}>
                      <option value="">{t("dues.onPeriodStart")}</option>
                      {Array.from({ length: 12 }, (_, i) => (
                        <option key={i} value={pad(String(i + 1))}>
                          {new Intl.DateTimeFormat(undefined, {
                            month: "long",
                          }).format(new Date(2000, i, 1))}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field data-invalid={!!errors.refDay}>
                    <FieldLabel htmlFor="dr-day">{t("dues.refDay")}</FieldLabel>
                    <Input
                      id="dr-day"
                      inputMode="numeric"
                      maxLength={2}
                      disabled={!values.refMonth}
                      {...register("refDay")}
                    />
                    <FieldError errors={[errors.refDay]} />
                  </Field>
                </div>
              ) : null}
            </fieldset>

            <Field orientation="horizontal">
              <Controller
                control={control}
                name="proRata"
                render={({ field }) => (
                  <Switch
                    id="dr-prorata"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
              <div className="flex flex-col gap-0.5">
                <FieldLabel htmlFor="dr-prorata">
                  {t("dues.proRata")}
                </FieldLabel>
                <FieldDescription>{t("dues.proRataHint")}</FieldDescription>
              </div>
            </Field>
          </FieldGroup>

          <ExamplePreview values={values} />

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

/** "What would this person pay?" against the unsaved rule, via the server's own calculator. */
function ExamplePreview({ values }: { values: FormValues }) {
  const { t } = useTranslation("admin-finance")
  const [dob, setDob] = React.useState("")
  const [start, setStart] = React.useState("")
  const [periodKey, setPeriodKey] = React.useState(() =>
    currentPeriod(values.period)
  )
  const options = periodOptions(values.period)
  const key = options.includes(periodKey)
    ? periodKey
    : currentPeriod(values.period)

  const input = toInput(values)
  const valid =
    input.amountCents !== undefined &&
    input.ageDiscounts.every(
      (b) =>
        Number.isInteger(b.maxAge) &&
        b.maxAge >= 0 &&
        b.amountCents !== undefined
    ) &&
    (values.refMonth === "") === (values.refDay === "")
  const body = valid
    ? {
        amountCents: input.amountCents,
        period: values.period,
        ageDiscounts: input.ageDiscounts,
        ageReferenceDate: input.ageReferenceDate,
        proRata: values.proRata,
        periodKey: key,
        ...(dob ? { dateOfBirth: dob } : {}),
        ...(start ? { membershipStartsAt: start } : {}),
      }
    : null
  const debounced = useDebounced(JSON.stringify(body))
  const example = useDuesExample(
    debounced === "null"
      ? null
      : (JSON.parse(debounced) as Record<string, unknown>),
    true
  )
  const result = example.data

  return (
    <section
      aria-label={t("dues.example")}
      className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3"
    >
      <h3 className="font-heading text-sm font-semibold">
        {t("dues.example")}
      </h3>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="ex-period" className="text-xs">
            {t("dues.examplePeriod")}
          </FieldLabel>
          <NativeSelect
            id="ex-period"
            value={key}
            onChange={(event) => setPeriodKey(event.target.value)}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="ex-dob" className="text-xs">
            {t("dues.exampleDob")}
          </FieldLabel>
          <Input
            id="ex-dob"
            type="date"
            value={dob}
            onChange={(event) => setDob(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="ex-start" className="text-xs">
            {t("dues.exampleStart")}
          </FieldLabel>
          <Input
            id="ex-start"
            type="date"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </Field>
      </div>
      <p className="text-sm" aria-live="polite">
        {!valid ? (
          <span className="text-muted-foreground">
            {t("dues.exampleIncomplete")}
          </span>
        ) : example.isError ? (
          <span className="text-destructive">
            {errorMessage(example.error)}
          </span>
        ) : result ? (
          <>
            <strong className="tabular-nums">
              {formatMoney(result.amountCents)}
            </strong>{" "}
            {result.listAmountCents !== undefined &&
            result.listAmountCents !== result.amountCents ? (
              <span className="text-muted-foreground">
                {t("dues.exampleDiscount", {
                  list: formatMoney(result.listAmountCents),
                  reason: t(`dues.discount.${result.discount ?? "age"}`),
                })}
              </span>
            ) : (
              <span className="text-muted-foreground">
                {t("dues.exampleFull")}
              </span>
            )}
          </>
        ) : (
          <Spinner />
        )}
      </p>
    </section>
  )
}

function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(handle)
  }, [value, delay])
  return debounced
}
