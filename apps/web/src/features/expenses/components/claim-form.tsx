import * as React from "react"
import {
  useFieldArray,
  useForm,
  useWatch,
  type Control,
  type FieldErrors,
  type Resolver,
  type UseFormReturn,
} from "react-hook-form"
import { Plus, ScanText, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  createExpenseClaimSchema,
  formatIban,
  isValidIban,
  normalizeIban,
  type ExpenseCategoryView,
  type ExpenseClaimDetail,
} from "@memberadmin/contracts"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import { i18n } from "@/lib/i18n"
import {
  useCreateClaim,
  useResubmitClaim,
  useUpdateClaim,
  type ClaimCreateBody,
  type OwnPayoutDetail,
} from "../api"
import { todayIso } from "../lib/dates"
import { centsToInput, parseAmountToCents } from "../lib/money"
import type { ReceiptReading } from "../lib/parse-receipt"
import { releaseReceiptReader } from "../lib/reader-loader"
import {
  ReceiptField,
  type ReadOutcome,
  type ReceiptValue,
} from "./receipt-field"

/** Same ceiling as `expenseClaimLineInputSchema.amountCents`. */
const MAX_LINE_CENTS = 100_000_00

export interface LineValues {
  /** Stable across reorders and removals, for async receipt results. */
  key: string
  spentOn: string
  description: string
  categoryId: string
  amount: string
  receipt: ReceiptValue | null
  /** Filled from the receipt and not touched since: shown as "read from receipt — check". */
  fromReceipt: { amount: boolean; spentOn: boolean }
}

export interface ClaimFormValues {
  description: string
  committeeId: string
  activityId: string
  lines: LineValues[]
  /** `current`: the profile IBAN (new claim) or the claim's own (edit). */
  payout: "current" | "other"
  iban: string
  accountHolder: string
  saveIbanToProfile: boolean
}

export interface CommitteeOption {
  id: string
  name: string
}

export interface ActivityOption {
  id: string
  label: string
}

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`

const decimalSeparator = () => (i18n.language === "en" ? "." : ",")

function emptyLine(categories: ExpenseCategoryView[]): LineValues {
  return {
    key: newKey(),
    spentOn: "",
    description: "",
    // One category is no choice: preselect it.
    categoryId: categories.length === 1 ? categories[0]!.id : "",
    amount: "",
    receipt: null,
    fromReceipt: { amount: false, spentOn: false },
  }
}

function fullName(profile: OwnPayoutDetail): string {
  return [profile.firstName, profile.namePrefix, profile.lastName]
    .filter(Boolean)
    .join(" ")
}

function initialValues(
  profile: OwnPayoutDetail,
  categories: ExpenseCategoryView[],
  claim: ExpenseClaimDetail | undefined
): ClaimFormValues {
  const holder = profile.accountHolder ?? fullName(profile)
  if (!claim) {
    return {
      description: "",
      committeeId: "",
      activityId: "",
      lines: [emptyLine(categories)],
      payout: profile.iban ? "current" : "other",
      iban: "",
      accountHolder: holder,
      saveIbanToProfile: !profile.iban,
    }
  }
  return {
    description: claim.description,
    committeeId: claim.committeeId ?? "",
    activityId: claim.activityId ?? "",
    lines: claim.lines.map((line) => ({
      key: line.id,
      spentOn: line.spentOn,
      description: line.description,
      categoryId: line.categoryId,
      amount: centsToInput(line.amountCents, decimalSeparator()),
      receipt: {
        id: line.receipt.id,
        filename: line.receipt.filename,
        contentType: line.receipt.contentType,
        url: line.receipt.url,
      },
      fromReceipt: { amount: false, spentOn: false },
    })),
    payout: "current",
    iban: "",
    accountHolder: claim.payoutAccountHolder,
    saveIbanToProfile: false,
  }
}

function toBody(values: ClaimFormValues): ClaimCreateBody {
  return {
    description: values.description.trim(),
    committeeId: values.committeeId || null,
    activityId: values.activityId || null,
    lines: values.lines.map((line) => ({
      spentOn: line.spentOn,
      description: line.description.trim(),
      categoryId: line.categoryId,
      amountCents: parseAmountToCents(line.amount) ?? 0,
      receiptFileId: line.receipt?.id ?? "",
    })),
    ...(values.payout === "other"
      ? {
          iban: normalizeIban(values.iban),
          accountHolder: values.accountHolder.trim(),
          saveIbanToProfile: values.saveIbanToProfile,
        }
      : { saveIbanToProfile: false }),
  }
}

const LINE_FIELDS: Record<string, keyof LineValues> = {
  spentOn: "spentOn",
  description: "description",
  categoryId: "categoryId",
  amountCents: "amount",
  receiptFileId: "receipt",
}

/** API / contract path → form path ("lines.0.amountCents" → "lines.0.amount"). */
function toFormPath(path: string): string | null {
  const line = /^lines\.(\d+)\.(\w+)$/.exec(path)
  if (line) {
    const field = LINE_FIELDS[line[2]!]
    return field ? `lines.${line[1]}.${field}` : null
  }
  return [
    "description",
    "committeeId",
    "activityId",
    "iban",
    "accountHolder",
  ].includes(path)
    ? path
    : null
}

/** Server messages are English; the ones a member can meet here get their own words. */
function localize(
  path: string,
  message: string,
  t: (key: string) => string
): string {
  if (path.endsWith(".receiptFileId")) return t("errors.receipt")
  if (path.endsWith(".categoryId")) return t("errors.category")
  if (path.endsWith(".spentOn") && /future/i.test(message))
    return t("errors.futureDate")
  if (path === "committeeId") return t("errors.committee")
  if (path === "iban") return t("errors.iban")
  return message
}

type ErrorTree = Record<string, unknown>

function setError(tree: ErrorTree, path: string, message: string) {
  const parts = path.split(".")
  let node: ErrorTree | unknown[] = tree
  parts.forEach((part, index) => {
    const key = /^\d+$/.test(part) ? Number(part) : part
    const container = node as Record<string | number, unknown>
    if (index === parts.length - 1) {
      container[key] ??= { type: "validate", message }
      return
    }
    container[key] ??= /^\d+$/.test(parts[index + 1]!) ? [] : {}
    node = container[key] as ErrorTree
  })
}

export function ClaimForm({
  profile,
  categories,
  committees,
  activities,
  claim,
  onSaved,
  onCancel,
}: {
  profile: OwnPayoutDetail
  categories: ExpenseCategoryView[]
  /** Null when the committees module is off. */
  committees: CommitteeOption[] | null
  /** Null when activities cannot be linked (module off or no permission). */
  activities: ActivityOption[] | null
  claim?: ExpenseClaimDetail
  onSaved: (claim: ExpenseClaimDetail) => void
  onCancel: () => void
}) {
  const { t } = useTranslation("expenses")
  const create = useCreateClaim()
  const update = useUpdateClaim(claim?.id ?? "")
  const resubmit = useResubmitClaim(claim?.id ?? "")
  const pending = create.isPending || update.isPending || resubmit.isPending
  const today = todayIso()

  const [busyKeys, setBusyKeys] = React.useState<ReadonlySet<string>>(new Set())
  const busyRef = React.useRef(busyKeys)
  React.useEffect(() => {
    busyRef.current = busyKeys
  }, [busyKeys])
  const setBusy = React.useCallback((key: string, busy: boolean) => {
    setBusyKeys((previous) => {
      if (previous.has(key) === busy) return previous
      const next = new Set(previous)
      if (busy) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  // Free the OCR worker (tens of MB) when the member leaves the form.
  React.useEffect(() => () => releaseReceiptReader(), [])

  const hasCurrentAccount = claim !== undefined || profile.iban !== null

  const resolver = React.useCallback<Resolver<ClaimFormValues>>(
    async (values) => {
      const errors: ErrorTree = {}
      const required = t("errors.required")
      if (!values.description.trim()) setError(errors, "description", required)
      values.lines.forEach((line, i) => {
        if (!line.spentOn) setError(errors, `lines.${i}.spentOn`, required)
        else if (line.spentOn > today)
          setError(errors, `lines.${i}.spentOn`, t("errors.futureDate"))
        if (!line.description.trim())
          setError(errors, `lines.${i}.description`, required)
        if (!line.categoryId)
          setError(errors, `lines.${i}.categoryId`, required)
        const cents = parseAmountToCents(line.amount)
        if (!line.amount.trim()) setError(errors, `lines.${i}.amount`, required)
        else if (cents === null || cents < 1)
          setError(errors, `lines.${i}.amount`, t("errors.amount"))
        else if (cents > MAX_LINE_CENTS)
          setError(errors, `lines.${i}.amount`, t("errors.amountTooHigh"))
        if (busyRef.current.has(line.key))
          setError(errors, `lines.${i}.receipt`, t("errors.receiptBusy"))
        else if (!line.receipt)
          setError(errors, `lines.${i}.receipt`, t("errors.receipt"))
      })
      if (values.payout === "other") {
        if (!values.iban.trim()) setError(errors, "iban", required)
        else if (!isValidIban(normalizeIban(values.iban)))
          setError(errors, "iban", t("errors.iban"))
        if (!values.accountHolder.trim())
          setError(errors, "accountHolder", required)
      }
      // The contract has the final word (lengths, limits) for whatever is left.
      if (Object.keys(errors).length === 0) {
        const parsed = createExpenseClaimSchema.safeParse(toBody(values))
        if (!parsed.success)
          for (const issue of parsed.error.issues) {
            const path = toFormPath(issue.path.join("."))
            if (path) setError(errors, path, issue.message)
          }
      }
      return Object.keys(errors).length > 0
        ? { values: {}, errors: errors as FieldErrors<ClaimFormValues> }
        : { values, errors: {} }
    },
    [t, today]
  )

  const form = useForm<ClaimFormValues>({
    resolver,
    defaultValues: initialValues(profile, categories, claim),
  })
  const { control, register, formState } = form
  const lines = useFieldArray({ control, name: "lines" })

  const save = (resubmitAfter: boolean) =>
    form.handleSubmit(async (values) => {
      const body = toBody(values)
      try {
        let saved = claim
          ? await update.mutateAsync(body)
          : await create.mutateAsync(body)
        if (resubmitAfter) saved = await resubmit.mutateAsync()
        onSaved(saved)
      } catch (error) {
        const server = fieldErrors(error)
        let placed = 0
        for (const [path, message] of Object.entries(server)) {
          const formPath = toFormPath(path)
          if (!formPath) continue
          form.setError(formPath as never, {
            message: localize(path, message, t),
          })
          placed += 1
        }
        if (placed === 0) toastError(error)
      }
    })

  const applyReading = React.useCallback(
    (key: string, reading: ReceiptReading): ReadOutcome => {
      const index = form
        .getValues("lines")
        .findIndex((line) => line.key === key)
      if (index < 0) return "kept"
      const line = form.getValues(`lines.${index}`)
      if (reading.amountCents === null && reading.spentOn === null)
        // Only worth saying when the member still has something to fill in.
        return line.amount.trim() === "" || line.spentOn === ""
          ? "nothing"
          : "kept"
      const filled = { ...line.fromReceipt }
      // Only ever fill what is still empty: the member's own input always wins.
      if (reading.amountCents !== null && line.amount.trim() === "") {
        form.setValue(
          `lines.${index}.amount`,
          centsToInput(reading.amountCents, decimalSeparator()),
          {
            shouldDirty: true,
          }
        )
        filled.amount = true
      }
      if (reading.spentOn !== null && line.spentOn === "") {
        form.setValue(`lines.${index}.spentOn`, reading.spentOn, {
          shouldDirty: true,
        })
        filled.spentOn = true
      }
      form.setValue(`lines.${index}.fromReceipt`, filled)
      return filled.amount !== line.fromReceipt.amount ||
        filled.spentOn !== line.fromReceipt.spentOn
        ? "filled"
        : "kept"
    },
    [form]
  )

  const uploading = busyKeys.size > 0
  const returned = claim?.status === "RETURNED"
  const savedCategoryNames = React.useMemo(
    () =>
      new Map(
        (claim?.lines ?? []).map((line) => [line.categoryId, line.categoryName])
      ),
    [claim]
  )
  const showErrorsHint =
    formState.isSubmitted && Object.keys(formState.errors).length > 0

  return (
    <form
      noValidate
      // Enter does what the primary button does.
      onSubmit={save(returned)}
      className="flex flex-col gap-4"
    >
      <Card>
        <CardHeader>
          <CardTitle>{t("form.about")}</CardTitle>
        </CardHeader>
        <CardContent>
          <FieldGroup className="gap-4">
            <Field data-invalid={!!formState.errors.description}>
              <FieldLabel htmlFor="c-description">
                {t("form.description")}
              </FieldLabel>
              <Textarea
                id="c-description"
                rows={2}
                maxLength={300}
                aria-invalid={!!formState.errors.description}
                {...register("description")}
              />
              {!formState.errors.description ? (
                <FieldDescription>{t("form.descriptionHint")}</FieldDescription>
              ) : null}
              <FieldError errors={[formState.errors.description]} />
            </Field>
            {committees && committees.length > 0 ? (
              <Field data-invalid={!!formState.errors.committeeId}>
                <FieldLabel htmlFor="c-committee">
                  {t("form.committee")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {t("form.optional")}
                  </span>
                </FieldLabel>
                <NativeSelect
                  id="c-committee"
                  aria-invalid={!!formState.errors.committeeId}
                  {...register("committeeId")}
                >
                  <option value="">{t("form.none")}</option>
                  {committees.map((committee) => (
                    <option key={committee.id} value={committee.id}>
                      {committee.name}
                    </option>
                  ))}
                </NativeSelect>
                {!formState.errors.committeeId ? (
                  <FieldDescription>{t("form.committeeHint")}</FieldDescription>
                ) : null}
                <FieldError errors={[formState.errors.committeeId]} />
              </Field>
            ) : null}
            {activities && activities.length > 0 ? (
              <Field data-invalid={!!formState.errors.activityId}>
                <FieldLabel htmlFor="c-activity">
                  {t("form.activity")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {t("form.optional")}
                  </span>
                </FieldLabel>
                <NativeSelect
                  id="c-activity"
                  aria-invalid={!!formState.errors.activityId}
                  {...register("activityId")}
                >
                  <option value="">{t("form.none")}</option>
                  {activities.map((activity) => (
                    <option key={activity.id} value={activity.id}>
                      {activity.label}
                    </option>
                  ))}
                </NativeSelect>
                <FieldError errors={[formState.errors.activityId]} />
              </Field>
            ) : null}
          </FieldGroup>
        </CardContent>
      </Card>

      <section aria-labelledby="c-lines" className="flex flex-col gap-3">
        <h2 id="c-lines" className="font-heading text-lg font-semibold">
          {t("form.lines")}
        </h2>
        {lines.fields.map((field, index) => (
          <LineCard
            key={field.id}
            form={form}
            index={index}
            categories={categories}
            savedCategoryNames={savedCategoryNames}
            canRemove={lines.fields.length > 1}
            onRemove={() => lines.remove(index)}
            onRead={applyReading}
            onBusyChange={setBusy}
            today={today}
          />
        ))}
        {lines.fields.length < 50 ? (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() =>
              lines.append(emptyLine(categories), { shouldFocus: false })
            }
          >
            <Plus data-icon="inline-start" />
            {t("form.addLine")}
          </Button>
        ) : null}
      </section>

      <PayoutSection
        form={form}
        profile={profile}
        claim={claim}
        hasCurrentAccount={hasCurrentAccount}
      />

      <div className="sticky bottom-20 z-10 flex flex-col gap-2 rounded-xl border bg-background/95 p-3 shadow-sm backdrop-blur md:bottom-4">
        <div className="flex items-center gap-3">
          <TotalLabel control={control} currency={claim?.currency ?? "EUR"} />
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={onCancel}
            >
              {t("form.cancel")}
            </Button>
            {returned ? (
              <Button
                type="button"
                variant="outline"
                disabled={pending || uploading}
                onClick={() => void save(false)()}
              >
                {t("form.saveOnly")}
              </Button>
            ) : null}
            <Button type="submit" disabled={pending || uploading}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {returned
                ? t("form.saveAndResubmit")
                : claim
                  ? t("form.save")
                  : t("form.submit")}
            </Button>
          </div>
        </div>
        {uploading ? (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t("form.waitForUpload")}
          </p>
        ) : showErrorsHint ? (
          <p className="text-sm text-destructive" role="alert">
            {t("form.fixErrors")}
          </p>
        ) : null}
      </div>
    </form>
  )
}

function TotalLabel({
  control,
  currency,
}: {
  control: Control<ClaimFormValues>
  currency: string
}) {
  const { t } = useTranslation("expenses")
  const lines = useWatch({ control, name: "lines" })
  const total = lines.reduce(
    (sum, line) => sum + (parseAmountToCents(line.amount) ?? 0),
    0
  )
  return (
    <div className="flex flex-col" aria-live="polite">
      <span className="text-xs text-muted-foreground">{t("form.total")}</span>
      <span className="font-heading text-lg leading-tight font-semibold tabular-nums">
        {formatMoney(total, currency)}
      </span>
    </div>
  )
}

function FromReceiptHint() {
  const { t } = useTranslation("expenses")
  return (
    <FieldDescription className="flex items-center gap-1.5 font-medium text-foreground">
      <ScanText className="size-3.5 shrink-0" aria-hidden />
      {t("form.fromReceipt")}
    </FieldDescription>
  )
}

function LineCard({
  form,
  index,
  categories,
  canRemove,
  onRemove,
  onRead,
  onBusyChange,
  today,
  savedCategoryNames,
}: {
  form: UseFormReturn<ClaimFormValues>
  index: number
  categories: ExpenseCategoryView[]
  savedCategoryNames: ReadonlyMap<string, string>
  canRemove: boolean
  onRemove: () => void
  onRead: (key: string, reading: ReceiptReading) => ReadOutcome
  onBusyChange: (key: string, busy: boolean) => void
  today: string
}) {
  const { t } = useTranslation("expenses")
  const { control, register, setValue, formState } = form
  const line = useWatch({ control, name: `lines.${index}` })
  const errors = formState.errors.lines?.[index]
  const id = (field: string) => `l-${line.key}-${field}`
  const n = index + 1

  // A category archived since keeps its name on an old line, so the member sees what to change.
  const options =
    categories.some((c) => c.id === line.categoryId) || !line.categoryId
      ? categories
      : [
          ...categories,
          {
            id: line.categoryId,
            name: savedCategoryNames.get(line.categoryId) ?? "—",
          },
        ]

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{t("form.line", { n })}</CardTitle>
        {canRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("form.removeLine", { n })}
            onClick={onRemove}
          >
            <Trash2 />
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={!!errors?.receipt} className="sm:col-span-2">
            <FieldLabel htmlFor={id("receipt")}>
              {t("receipt.label")}
            </FieldLabel>
            <ReceiptField
              id={id("receipt")}
              value={line.receipt}
              invalid={!!errors?.receipt}
              onChange={(receipt) =>
                setValue(`lines.${index}.receipt`, receipt, {
                  shouldDirty: true,
                  shouldValidate: formState.isSubmitted,
                })
              }
              onRead={(reading) => onRead(line.key, reading)}
              missingValues={line.amount.trim() === "" || line.spentOn === ""}
              onBusyChange={(busy) => onBusyChange(line.key, busy)}
            />
            <FieldError
              errors={[errors?.receipt as { message?: string } | undefined]}
            />
          </Field>

          <Field data-invalid={!!errors?.spentOn}>
            <FieldLabel htmlFor={id("date")}>{t("form.spentOn")}</FieldLabel>
            <Input
              id={id("date")}
              type="date"
              max={today}
              aria-invalid={!!errors?.spentOn}
              {...register(`lines.${index}.spentOn`, {
                onChange: () =>
                  setValue(`lines.${index}.fromReceipt.spentOn`, false),
              })}
            />
            {line.fromReceipt.spentOn && !errors?.spentOn ? (
              <FromReceiptHint />
            ) : null}
            <FieldError errors={[errors?.spentOn]} />
          </Field>

          <Field data-invalid={!!errors?.amount}>
            <FieldLabel htmlFor={id("amount")}>{t("form.amount")}</FieldLabel>
            <InputGroup>
              <InputGroupAddon>
                <InputGroupText>€</InputGroupText>
              </InputGroupAddon>
              <InputGroupInput
                id={id("amount")}
                inputMode="decimal"
                autoComplete="off"
                placeholder={centsToInput(1250, decimalSeparator())}
                className="tabular-nums"
                aria-invalid={!!errors?.amount}
                {...register(`lines.${index}.amount`, {
                  onChange: () =>
                    setValue(`lines.${index}.fromReceipt.amount`, false),
                  onBlur: (event: React.FocusEvent<HTMLInputElement>) => {
                    // Tidy "12,5" into "12,50" so the member sees what will be claimed.
                    const cents = parseAmountToCents(event.target.value)
                    if (cents !== null)
                      setValue(
                        `lines.${index}.amount`,
                        centsToInput(cents, decimalSeparator())
                      )
                  },
                })}
              />
            </InputGroup>
            {line.fromReceipt.amount && !errors?.amount ? (
              <FromReceiptHint />
            ) : null}
            <FieldError errors={[errors?.amount]} />
          </Field>

          <Field data-invalid={!!errors?.description} className="sm:col-span-2">
            <FieldLabel htmlFor={id("description")}>
              {t("form.lineDescription")}
            </FieldLabel>
            <Input
              id={id("description")}
              maxLength={300}
              aria-invalid={!!errors?.description}
              {...register(`lines.${index}.description`)}
            />
            <FieldError errors={[errors?.description]} />
          </Field>

          <Field data-invalid={!!errors?.categoryId} className="sm:col-span-2">
            <FieldLabel htmlFor={id("category")}>
              {t("form.category")}
            </FieldLabel>
            <NativeSelect
              id={id("category")}
              aria-invalid={!!errors?.categoryId}
              {...register(`lines.${index}.categoryId`)}
            >
              <option value="" disabled>
                {t("form.choose")}
              </option>
              {options.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </NativeSelect>
            <FieldError errors={[errors?.categoryId]} />
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  )
}

function PayoutSection({
  form,
  profile,
  claim,
  hasCurrentAccount,
}: {
  form: UseFormReturn<ClaimFormValues>
  profile: OwnPayoutDetail
  claim: ExpenseClaimDetail | undefined
  hasCurrentAccount: boolean
}) {
  const { t } = useTranslation("expenses")
  const { control, register, setValue, formState } = form
  const errors = formState.errors
  const payout = useWatch({ control, name: "payout" })
  const iban = useWatch({ control, name: "iban" })
  const save = useWatch({ control, name: "saveIbanToProfile" })
  const ibanState =
    iban.trim() === ""
      ? "empty"
      : isValidIban(normalizeIban(iban))
        ? "valid"
        : "invalid"

  const current = claim
    ? {
        masked: claim.payoutIbanMasked,
        holder: claim.payoutAccountHolder,
        label: t("form.useCurrent"),
      }
    : profile.iban
      ? {
          masked: profile.ibanMasked ?? formatIban(profile.iban),
          holder: profile.accountHolder ?? fullName(profile),
          label: t("form.useProfile"),
        }
      : null

  const choice = (value: "current" | "other", children: React.ReactNode) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-checked:border-primary has-checked:bg-muted/40">
      <input
        type="radio"
        value={value}
        className="mt-0.5 size-4 shrink-0 accent-primary"
        {...register("payout")}
      />
      <span className="flex min-w-0 flex-col gap-0.5">{children}</span>
    </label>
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("form.payout")}</CardTitle>
        <CardDescription>
          {hasCurrentAccount ? t("form.payoutBody") : t("form.noProfileIban")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          {hasCurrentAccount && current ? (
            <FieldSet>
              <FieldLegend className="sr-only">{t("form.payout")}</FieldLegend>
              <div className="flex flex-col gap-2">
                {choice(
                  "current",
                  <>
                    <span className="text-sm font-medium">{current.label}</span>
                    <span className="font-mono text-sm">{current.masked}</span>
                    <span className="text-sm text-muted-foreground">
                      {current.holder}
                    </span>
                  </>
                )}
                {choice(
                  "other",
                  <span className="text-sm font-medium">
                    {t("form.useOther")}
                  </span>
                )}
              </div>
            </FieldSet>
          ) : null}

          {payout === "other" ? (
            <>
              <Field data-invalid={!!errors.iban}>
                <FieldLabel htmlFor="c-iban">{t("form.iban")}</FieldLabel>
                <Input
                  id="c-iban"
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono uppercase"
                  aria-invalid={!!errors.iban || ibanState === "invalid"}
                  {...register("iban", {
                    onBlur: (event: React.FocusEvent<HTMLInputElement>) => {
                      const raw = event.target.value.trim()
                      if (raw && isValidIban(normalizeIban(raw)))
                        setValue("iban", formatIban(raw))
                    },
                  })}
                />
                {errors.iban ? null : ibanState === "invalid" ? (
                  <FieldDescription className="text-destructive">
                    {t("errors.iban")}
                  </FieldDescription>
                ) : ibanState === "valid" ? (
                  <FieldDescription>{t("form.ibanValid")}</FieldDescription>
                ) : (
                  <FieldDescription>{t("form.ibanHint")}</FieldDescription>
                )}
                <FieldError errors={[errors.iban]} />
              </Field>
              <Field data-invalid={!!errors.accountHolder}>
                <FieldLabel htmlFor="c-holder">
                  {t("form.accountHolder")}
                </FieldLabel>
                <Input
                  id="c-holder"
                  autoComplete="name"
                  maxLength={200}
                  aria-invalid={!!errors.accountHolder}
                  {...register("accountHolder")}
                />
                <FieldError errors={[errors.accountHolder]} />
              </Field>
              <Field orientation="horizontal" className="items-start">
                <Checkbox
                  id="c-save"
                  checked={save}
                  onCheckedChange={(checked) =>
                    setValue("saveIbanToProfile", checked === true)
                  }
                />
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="c-save">{t("form.saveToProfile")}</Label>
                  <p className="text-sm text-muted-foreground">
                    {t("form.saveToProfileBody")}
                  </p>
                </div>
              </Field>
            </>
          ) : null}
        </FieldGroup>
      </CardContent>
    </Card>
  )
}
