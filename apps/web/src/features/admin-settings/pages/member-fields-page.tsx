import * as React from "react"
import { Info, Lock } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  FIELD_STATES,
  POLICY_FIELDS,
  isFieldAsked,
  type FieldPolicy,
  type FieldPolicyView,
  type FieldState,
  type PolicyFieldDef,
  type PolicyFieldGroup,
  type PolicyFieldKey,
} from "@memberadmin/contracts"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { useMemberFieldPolicy, useUpdateMemberFieldPolicy } from "../api"

const GROUP_ORDER: PolicyFieldGroup[] = ["name", "contact", "student", "safety"]

export function MemberFieldsPage() {
  const { t } = useTranslation("admin-settings")
  const policy = useMemberFieldPolicy()
  return (
    <div className="flex w-full max-w-5xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("memberFields.title")}
        description={t("memberFields.description")}
      />
      {policy.isError ? (
        <ErrorState
          error={policy.error}
          onRetry={() => void policy.refetch()}
        />
      ) : policy.isPending ? (
        <div className="flex flex-col gap-4" aria-busy>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <Editor view={policy.data} />
      )}
    </div>
  )
}

function Editor({ view }: { view: FieldPolicyView }) {
  const { t } = useTranslation("admin-settings")
  const update = useUpdateMemberFieldPolicy()
  const [draft, setDraft] = React.useState<FieldPolicy>(view.fields)

  const changed = POLICY_FIELDS.filter(
    (field) => draft[field.key] !== view.fields[field.key]
  )
  const dirty = changed.length > 0

  const save = () =>
    update.mutate(
      { fields: draft },
      {
        onSuccess: (saved) => {
          setDraft(saved.fields)
          toast.success(t("memberFields.saved"))
        },
      }
    )

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{t("memberFields.minimisation")}</span>
        </p>

        <div className="flex items-start gap-3 rounded-xl border bg-card p-4">
          <Lock
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="flex flex-col gap-0.5">
            <span className="font-medium">
              {t("memberFields.always.title")}
            </span>
            <span className="text-sm text-muted-foreground">
              {t("memberFields.always.body")}
            </span>
          </div>
        </div>

        {GROUP_ORDER.map((group) => (
          <section key={group} className="flex flex-col gap-3">
            <h2 className="font-heading text-lg font-semibold tracking-tight">
              {t(`memberFields.groups.${group}`)}
            </h2>
            {POLICY_FIELDS.filter((field) => field.group === group).map(
              (field) => (
                <FieldRow
                  key={field.key}
                  field={field}
                  state={draft[field.key]}
                  saved={view.fields[field.key]}
                  filled={view.filledCounts[field.key]}
                  total={view.totalMembers}
                  onChange={(next) =>
                    setDraft((previous) => ({ ...previous, [field.key]: next }))
                  }
                />
              )
            )}
          </section>
        ))}

        <p className="text-sm text-muted-foreground">
          {t("memberFields.existingKept")}
        </p>

        <div
          className={cn(
            "sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 lg:mx-0 lg:rounded-xl lg:border lg:px-4",
            !dirty && "hidden"
          )}
          role="region"
          aria-label={t("memberFields.unsaved")}
        >
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {t("memberFields.changes", { count: changed.length })}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => setDraft(view.fields)}
              disabled={update.isPending}
            >
              {t("memberFields.discard")}
            </Button>
            <Button
              className="min-h-11"
              onClick={save}
              disabled={update.isPending}
            >
              {update.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("memberFields.save")}
            </Button>
          </div>
        </div>
      </div>

      <Preview policy={draft} />
    </div>
  )
}

function FieldRow({
  field,
  state,
  saved,
  filled,
  total,
  onChange,
}: {
  field: PolicyFieldDef
  state: FieldState
  saved: FieldState
  filled: number
  total: number
  onChange: (state: FieldState) => void
}) {
  const { t } = useTranslation("admin-settings")
  const labelId = React.useId()
  const changed = state !== saved

  // What a change means for people who are already in, said once and only when it matters.
  const warning =
    changed && state === "OFF" && filled > 0
      ? t("memberFields.warn.off", { count: filled })
      : changed && state === "REQUIRED" && filled < total
        ? t("memberFields.warn.required", { count: total - filled })
        : null

  return (
    <Card
      size="sm"
      className={cn(changed && "ring-2 ring-[var(--brand-solid)]")}
    >
      <CardHeader>
        <CardTitle id={labelId}>
          {t(`memberFields.fields.${field.key}.label`)}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {t(`memberFields.fields.${field.key}.why`)}
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div
          role="radiogroup"
          aria-labelledby={labelId}
          className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4"
        >
          {FIELD_STATES.map((option) => {
            const selected = option === state
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange(option)}
                className={cn(
                  "min-h-11 rounded-md px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  selected
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-background hover:text-foreground"
                )}
              >
                {t(`memberFields.states.${option}`)}
              </button>
            )
          })}
        </div>
        <p className="text-sm" aria-live="polite">
          {t(`memberFields.stateHelp.${state}`)}
        </p>
        <p className="text-xs text-muted-foreground">
          {filled > 0
            ? t("memberFields.filled", { count: filled, total })
            : t("memberFields.filledNone")}
        </p>
        {warning ? (
          <p
            role="note"
            className="rounded-md bg-amber-50 p-2.5 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100"
          >
            {warning}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}

/** A faithful sketch of the public sign-up form for the draft policy: labels and requiredness, no inputs to type in. */
function Preview({ policy }: { policy: FieldPolicy }) {
  const { t } = useTranslation("admin-settings")
  const asked = (key: PolicyFieldKey) => isFieldAsked(policy, key, "signup")
  const row = (key: PolicyFieldKey, label: string) =>
    asked(key) ? (
      <PreviewField
        key={key}
        label={label}
        optional={policy[key] !== "REQUIRED"}
      />
    ) : null

  return (
    <aside
      aria-label={t("memberFields.preview.title")}
      className="flex flex-col gap-3 lg:sticky lg:top-4"
    >
      <h2 className="font-heading text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        {t("memberFields.preview.title")}
      </h2>
      <div
        aria-hidden
        className="flex flex-col gap-4 rounded-xl border bg-card p-4"
      >
        <div className="flex flex-col gap-2.5">
          <PreviewField label={t("memberFields.preview.firstName")} />
          {row("namePrefix", t("memberFields.fields.namePrefix.label"))}
          <PreviewField label={t("memberFields.preview.lastName")} />
          <PreviewField label={t("memberFields.preview.email")} />
          {row("preferredName", t("memberFields.fields.preferredName.label"))}
          {row("pronouns", t("memberFields.fields.pronouns.label"))}
          {row("phone", t("memberFields.fields.phone.label"))}
          {row("dateOfBirth", t("memberFields.fields.dateOfBirth.label"))}
          {row("studentNumber", t("memberFields.fields.studentNumber.label"))}
          {row("institution", t("memberFields.fields.institution.label"))}
        </div>
        {asked("address") ? (
          <PreviewSection title={t("memberFields.fields.address.label")}>
            <PreviewField
              label={t("memberFields.preview.street")}
              optional={policy.address !== "REQUIRED"}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <PreviewField
                label={t("memberFields.preview.postalCode")}
                optional={policy.address !== "REQUIRED"}
              />
              <PreviewField
                label={t("memberFields.preview.city")}
                optional={policy.address !== "REQUIRED"}
              />
            </div>
          </PreviewSection>
        ) : null}
        {asked("emergencyContact") ? (
          <PreviewSection
            title={t("memberFields.fields.emergencyContact.label")}
          >
            <PreviewField
              label={t("memberFields.preview.contactName")}
              optional={policy.emergencyContact !== "REQUIRED"}
            />
            <PreviewField
              label={t("memberFields.preview.contactPhone")}
              optional={policy.emergencyContact !== "REQUIRED"}
            />
          </PreviewSection>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("memberFields.preview.note")}
      </p>
    </aside>
  )
}

function PreviewSection({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-2.5 border-t pt-3">
      <span className="text-sm font-semibold">{title}</span>
      {children}
    </div>
  )
}

function PreviewField({
  label,
  optional,
}: {
  label: string
  optional?: boolean
}) {
  const { t } = useTranslation("admin-settings")
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium">
        {label}
        {optional ? (
          <span className="font-normal text-muted-foreground">
            {" "}
            {t("memberFields.preview.optional")}
          </span>
        ) : null}
      </span>
      <span className="h-8 rounded-md border bg-muted/40" />
    </div>
  )
}
