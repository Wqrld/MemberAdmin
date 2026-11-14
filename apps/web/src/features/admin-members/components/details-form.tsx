import * as React from "react"
import { Controller, useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { PERMISSIONS, memberAdminEditableSchema } from "@memberadmin/contracts"
import { Can } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { useFieldPolicy } from "@/lib/field-policy"
import { useMemberMutations, type MemberDetailDto } from "../api"
import { toDateInput } from "../lib"
import { MultiSelect } from "./multi-select"

const TEXT_KEYS = [
  "firstName",
  "namePrefix",
  "lastName",
  "preferredName",
  "pronouns",
  "email",
  "phone",
  "dateOfBirth",
  "addressLine1",
  "addressLine2",
  "postalCode",
  "city",
  "country",
  "studentNumber",
  "institution",
  "emergencyContactName",
  "emergencyContactPhone",
  "iban",
  "bic",
  "accountHolder",
  "locale",
  "joinedAt",
  "leftAt",
] as const
type TextKey = (typeof TEXT_KEYS)[number]
const REQUIRED: TextKey[] = ["firstName", "lastName", "email"]

interface Values {
  text: Record<TextKey, string>
  photoConsent: boolean
  custom: Record<string, unknown>
}

function detailDefaults(member: MemberDetailDto): Values {
  return {
    text: {
      firstName: member.firstName,
      namePrefix: member.namePrefix ?? "",
      lastName: member.lastName,
      preferredName: member.preferredName ?? "",
      pronouns: member.pronouns ?? "",
      email: member.email,
      phone: member.phone ?? "",
      dateOfBirth: toDateInput(member.dateOfBirth),
      addressLine1: member.addressLine1 ?? "",
      addressLine2: member.addressLine2 ?? "",
      postalCode: member.postalCode ?? "",
      city: member.city ?? "",
      country: member.country ?? "",
      studentNumber: member.studentNumber ?? "",
      institution: member.institution ?? "",
      emergencyContactName: member.emergencyContactName ?? "",
      emergencyContactPhone: member.emergencyContactPhone ?? "",
      iban: member.iban ?? "",
      bic: member.bic ?? "",
      accountHolder: member.accountHolder ?? "",
      locale: member.locale ?? "",
      joinedAt: toDateInput(member.joinedAt),
      leftAt: toDateInput(member.leftAt),
    },
    photoConsent: member.photoConsent,
    custom: { ...member.customFields },
  }
}

export function DetailsForm({
  member,
  readOnly,
}: {
  member: MemberDetailDto
  readOnly: boolean
}) {
  const { t } = useTranslation("admin-members")
  const tenant = useTenant()
  const fp = useFieldPolicy()
  const { update } = useMemberMutations(member.id)
  const defaults = React.useMemo(() => detailDefaults(member), [member])
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { dirtyFields, errors, isDirty },
  } = useForm<Values>({ defaultValues: defaults })

  const maskedOnly = member.iban === null && member.ibanMasked !== null
  const textErrors = errors.text ?? {}

  const onSubmit = handleSubmit((values) => {
    const payload: Record<string, unknown> = {}
    for (const key of TEXT_KEYS) {
      if (!dirtyFields.text?.[key]) continue
      if (key === "iban" && maskedOnly) continue
      const value = values.text[key].trim()
      payload[key] = value === "" && !REQUIRED.includes(key) ? null : value
    }
    if (dirtyFields.photoConsent) payload.photoConsent = values.photoConsent
    if (dirtyFields.custom) payload.customFields = values.custom
    if (Object.keys(payload).length === 0) {
      toast.info(t("details.nothingChanged"))
      return
    }
    const parsed = memberAdminEditableSchema.safeParse(payload)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0])
        setError(`text.${key}` as `text.${TextKey}`, { message: issue.message })
      }
      return
    }
    update.mutate(payload, {
      onSuccess: (saved) => {
        toast.success(t("details.saved"))
        reset(detailDefaults(saved))
      },
      onError: (error) => {
        const server = fieldErrors(error)
        const keys = Object.keys(server)
        if (keys.length === 0) return toastError(error)
        for (const key of keys)
          setError(`text.${key}` as `text.${TextKey}`, {
            message: server[key]!,
          })
      },
    })
  })

  const field = (
    key: TextKey,
    options: { type?: string; max?: number; className?: string } = {}
  ) =>
    // Details the association does not collect are not shown (existing values are kept).
    !fp.columnAsked(key, "edit") ? null : (
      <Field data-invalid={!!textErrors[key]} className={options.className}>
        <FieldLabel htmlFor={`d-${key}`}>
          {t(`fields.${key}`)}
          {fp.required(key) ? (
            <span aria-hidden className="text-muted-foreground">
              {" "}
              *
            </span>
          ) : null}
        </FieldLabel>
        <Input
          id={`d-${key}`}
          type={options.type ?? "text"}
          disabled={readOnly}
          autoComplete="off"
          {...(options.max ? { maxLength: options.max } : {})}
          aria-invalid={!!textErrors[key]}
          {...register(`text.${key}`)}
        />
        {textErrors[key]?.message ? (
          <FieldError errors={[{ message: textErrors[key]!.message }]} />
        ) : null}
      </Field>
    )

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      <FieldSet>
        <FieldLegend>{t("details.identity")}</FieldLegend>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("firstName")}
          {field("namePrefix")}
          {field("lastName")}
          {field("preferredName")}
          {field("pronouns")}
          {field("dateOfBirth", { type: "date" })}
        </div>
      </FieldSet>

      <FieldSet>
        <FieldLegend>{t("details.contact")}</FieldLegend>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("email", { type: "email" })}
          {field("phone", { type: "tel" })}
          {field("addressLine1")}
          {field("addressLine2")}
          {field("postalCode")}
          {field("city")}
          {field("country", { max: 2 })}
          <Field>
            <FieldLabel htmlFor="d-locale">{t("fields.locale")}</FieldLabel>
            <NativeSelect
              id="d-locale"
              disabled={readOnly}
              {...register("text.locale")}
            >
              <option value="">{t("details.localeDefault")}</option>
              {["nl", "en"].map((code) => (
                <option key={code} value={code}>
                  {code === "nl" ? "Nederlands" : "English"}
                </option>
              ))}
              {member.locale && !["nl", "en"].includes(member.locale) ? (
                <option value={member.locale}>{member.locale}</option>
              ) : null}
            </NativeSelect>
          </Field>
          {field("emergencyContactName")}
          {field("emergencyContactPhone", { type: "tel" })}
        </div>
      </FieldSet>

      <FieldSet>
        <FieldLegend>{t("details.membership")}</FieldLegend>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("studentNumber")}
          {field("institution")}
          {field("joinedAt", { type: "date" })}
          {field("leftAt", { type: "date" })}
        </div>
      </FieldSet>

      <Can
        permission={[PERMISSIONS.MEMBERS_WRITE, PERMISSIONS.PAYMENTS_MANAGE]}
      >
        <FieldSet>
          <FieldLegend>{t("details.bank")}</FieldLegend>
          <div className="grid gap-3 sm:grid-cols-2">
            {maskedOnly ? (
              <Field>
                <FieldLabel htmlFor="d-iban">{t("fields.iban")}</FieldLabel>
                <Input id="d-iban" value={member.ibanMasked ?? ""} disabled />
                <FieldDescription>{t("details.ibanMasked")}</FieldDescription>
              </Field>
            ) : (
              field("iban")
            )}
            {field("bic")}
            {field("accountHolder", { className: "sm:col-span-2" })}
          </div>
        </FieldSet>
      </Can>

      <FieldSet>
        <FieldLegend>{t("details.other")}</FieldLegend>
        <Controller
          control={control}
          name="photoConsent"
          render={({ field: f }) => (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={f.value}
                disabled={readOnly}
                onCheckedChange={(checked) => f.onChange(!!checked)}
              />
              {t("fields.photoConsent")}
            </label>
          )}
        />
        {tenant.customFields.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Controller
              control={control}
              name="custom"
              render={({ field: f }) => (
                <>
                  {tenant.customFields.map((custom) => {
                    const value = f.value[custom.key]
                    const set = (next: unknown) =>
                      f.onChange({ ...f.value, [custom.key]: next })
                    const id = `cf-${custom.key}`
                    return (
                      <Field key={custom.key}>
                        <FieldLabel htmlFor={id}>{custom.label}</FieldLabel>
                        {custom.type === "SELECT" ? (
                          <NativeSelect
                            id={id}
                            disabled={readOnly}
                            value={String(value ?? "")}
                            onChange={(event) =>
                              set(event.target.value || null)
                            }
                          >
                            <option value="" />
                            {custom.options.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </NativeSelect>
                        ) : custom.type === "MULTI_SELECT" ? (
                          <MultiSelect
                            label={custom.label}
                            options={custom.options.map((option) => ({
                              value: option,
                              label: option,
                            }))}
                            value={
                              Array.isArray(value) ? (value as string[]) : []
                            }
                            onChange={set}
                            className="w-full justify-between"
                          />
                        ) : custom.type === "BOOLEAN" ? (
                          <Checkbox
                            id={id}
                            checked={value === true}
                            disabled={readOnly}
                            onCheckedChange={(checked) => set(!!checked)}
                          />
                        ) : custom.type === "TEXTAREA" ? (
                          <Textarea
                            id={id}
                            disabled={readOnly}
                            value={String(value ?? "")}
                            onChange={(event) => set(event.target.value)}
                          />
                        ) : (
                          <Input
                            id={id}
                            disabled={readOnly}
                            type={
                              custom.type === "NUMBER"
                                ? "number"
                                : custom.type === "DATE"
                                  ? "date"
                                  : "text"
                            }
                            value={String(value ?? "")}
                            onChange={(event) =>
                              set(
                                custom.type === "NUMBER" &&
                                  event.target.value !== ""
                                  ? Number(event.target.value)
                                  : event.target.value
                              )
                            }
                          />
                        )}
                      </Field>
                    )
                  })}
                </>
              )}
            />
          </div>
        ) : null}
      </FieldSet>

      {!readOnly ? (
        <div className="sticky bottom-3 flex justify-end gap-2 rounded-xl border bg-popover p-2 shadow-sm">
          <Button
            type="button"
            variant="outline"
            disabled={!isDirty || update.isPending}
            onClick={() => reset(defaults)}
          >
            {t("details.discard")}
          </Button>
          <Button type="submit" disabled={!isDirty || update.isPending}>
            {update.isPending ? <Spinner data-icon="inline-start" /> : null}
            {t("actions.save")}
          </Button>
        </div>
      ) : null}
    </form>
  )
}
