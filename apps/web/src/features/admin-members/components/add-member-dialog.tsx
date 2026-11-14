import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  POLICY_FIELDS,
  memberAdminCreateSchema,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { fieldErrors, toastError } from "@/lib/errors"
import { useFieldPolicy } from "@/lib/field-policy"
import { useGroupOptions, useMemberActions, useTierOptions } from "../api"
import { MEMBER_STATUSES } from "../lib"
import { MultiSelect } from "./multi-select"

interface Values {
  firstName: string
  namePrefix: string
  lastName: string
  email: string
  phone: string
  status: string
  tierId: string
  joinedAt: string
  sendInvite: boolean
}

/**
 * Required details the quick-add form has no fixed input for (an address, a date of
 * birth, ...): shown only when the association's field policy requires them.
 */
const EXTRA_INPUT_TYPE: Record<string, string> = {
  dateOfBirth: "date",
  emergencyContactPhone: "tel",
}

const EMPTY: Values = {
  firstName: "",
  namePrefix: "",
  lastName: "",
  email: "",
  phone: "",
  status: "ACTIVE",
  tierId: "",
  joinedAt: "",
  sendInvite: false,
}

/** Board adds a member by hand (`POST /api/members`); the board adding someone is the approval. */
export function AddMemberDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const navigate = useNavigate()
  const { create } = useMemberActions()
  const canTier = can(PERMISSIONS.MEMBERSHIPS_MANAGE)
  const tiers = useTierOptions(canTier)
  const groups = useGroupOptions(open)
  const [values, setValues] = React.useState<Values>(EMPTY)
  const [groupIds, setGroupIds] = React.useState<string[]>([])
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const fp = useFieldPolicy()
  const extraColumns = POLICY_FIELDS.filter(
    (field) =>
      fp.policy[field.key] === "REQUIRED" &&
      field.key !== "phone" &&
      field.key !== "namePrefix"
  ).flatMap((field) => [...field.requiredColumns])
  const [extra, setExtra] = React.useState<Record<string, string>>({})

  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((previous) => ({ ...previous, [key]: value }))

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const payload: Record<string, unknown> = {
      firstName: values.firstName,
      lastName: values.lastName,
      email: values.email,
      status: values.status,
      sendInvite: values.sendInvite,
      ...(values.namePrefix ? { namePrefix: values.namePrefix } : {}),
      ...(values.phone ? { phone: values.phone } : {}),
      ...(values.joinedAt ? { joinedAt: values.joinedAt } : {}),
      ...(values.tierId && canTier ? { tierId: values.tierId } : {}),
      ...(groupIds.length > 0 ? { groupIds } : {}),
      ...Object.fromEntries(
        extraColumns
          .filter((column) => extra[column]?.trim())
          .map((column) => [column, extra[column]!.trim()])
      ),
    }
    // The server enforces the same rule; this saves a round trip.
    const missing = extraColumns.filter((column) => !extra[column]?.trim())
    if (fp.required("phone") && !values.phone.trim()) missing.push("phone")
    if (missing.length > 0) {
      setErrors(
        Object.fromEntries(missing.map((column) => [column, t("add.required")]))
      )
      return
    }
    const parsed = memberAdminCreateSchema.safeParse(payload)
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [
            String(issue.path[0] ?? ""),
            issue.message,
          ])
        )
      )
      return
    }
    setErrors({})
    create.mutate(payload, {
      onSuccess: (created) => {
        toast.success(t("add.created"))
        onOpenChange(false)
        void navigate({
          to: "/admin/members/$id",
          params: { id: created.id } as never,
        })
      },
      onError: (error) => {
        const server = fieldErrors(error)
        if (Object.keys(server).length > 0) setErrors(server)
        else toastError(error)
      },
    })
  }

  const err = (name: string) =>
    errors[name] ? <FieldError errors={[{ message: errors[name] }]} /> : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{t("add.title")}</DialogTitle>
            <DialogDescription>{t("add.body")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field data-invalid={!!errors.firstName}>
              <FieldLabel htmlFor="am-first">
                {t("fields.firstName")}
              </FieldLabel>
              <Input
                id="am-first"
                autoFocus
                autoComplete="off"
                value={values.firstName}
                onChange={(event) => set("firstName", event.target.value)}
              />
              {err("firstName")}
            </Field>
            {fp.columnAsked("namePrefix", "create") ? (
              <Field>
                <FieldLabel htmlFor="am-prefix">
                  {t("fields.namePrefix")}
                </FieldLabel>
                <Input
                  id="am-prefix"
                  autoComplete="off"
                  value={values.namePrefix}
                  onChange={(event) => set("namePrefix", event.target.value)}
                />
              </Field>
            ) : null}
            <Field data-invalid={!!errors.lastName} className="sm:col-span-2">
              <FieldLabel htmlFor="am-last">{t("fields.lastName")}</FieldLabel>
              <Input
                id="am-last"
                autoComplete="off"
                value={values.lastName}
                onChange={(event) => set("lastName", event.target.value)}
              />
              {err("lastName")}
            </Field>
            <Field data-invalid={!!errors.email} className="sm:col-span-2">
              <FieldLabel htmlFor="am-email">{t("fields.email")}</FieldLabel>
              <Input
                id="am-email"
                type="email"
                autoComplete="off"
                value={values.email}
                onChange={(event) => set("email", event.target.value)}
              />
              {err("email")}
            </Field>
            {fp.columnAsked("phone", "create") ? (
              <Field data-invalid={!!errors.phone}>
                <FieldLabel htmlFor="am-phone">{t("fields.phone")}</FieldLabel>
                <Input
                  id="am-phone"
                  type="tel"
                  autoComplete="off"
                  value={values.phone}
                  onChange={(event) => set("phone", event.target.value)}
                />
                {err("phone")}
              </Field>
            ) : null}
            {extraColumns.map((column) => (
              <Field key={column} data-invalid={!!errors[column]}>
                <FieldLabel htmlFor={`am-${column}`}>
                  {t(`fields.${column}`)}
                </FieldLabel>
                <Input
                  id={`am-${column}`}
                  type={EXTRA_INPUT_TYPE[column] ?? "text"}
                  autoComplete="off"
                  value={extra[column] ?? ""}
                  onChange={(event) =>
                    setExtra((previous) => ({
                      ...previous,
                      [column]: event.target.value,
                    }))
                  }
                />
                {err(column)}
              </Field>
            ))}
            <Field>
              <FieldLabel htmlFor="am-joined">
                {t("fields.joinedAt")}
              </FieldLabel>
              <Input
                id="am-joined"
                type="date"
                value={values.joinedAt}
                onChange={(event) => set("joinedAt", event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="am-status">{t("fields.status")}</FieldLabel>
              <NativeSelect
                id="am-status"
                value={values.status}
                onChange={(event) => set("status", event.target.value)}
              >
                {MEMBER_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`status.${status}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            {canTier ? (
              <Field>
                <FieldLabel htmlFor="am-tier">{t("add.tier")}</FieldLabel>
                <NativeSelect
                  id="am-tier"
                  value={values.tierId}
                  onChange={(event) => set("tierId", event.target.value)}
                >
                  <option value="">{t("add.noTier")}</option>
                  {(tiers.data ?? []).map((tier) => (
                    <option key={tier.id} value={tier.id}>
                      {tier.name}
                    </option>
                  ))}
                </NativeSelect>
                {err("tierId")}
              </Field>
            ) : null}
            {(groups.data?.length ?? 0) > 0 ? (
              <Field className="sm:col-span-2">
                <FieldLabel>{t("add.groups")}</FieldLabel>
                <MultiSelect
                  label={t("add.groups")}
                  options={(groups.data ?? []).map((group) => ({
                    value: group.id,
                    label: group.name,
                  }))}
                  value={groupIds}
                  onChange={setGroupIds}
                  className="w-full justify-between"
                />
              </Field>
            ) : null}
          </div>
          <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
            <div className="flex flex-col gap-0.5">
              <label htmlFor="am-invite" className="text-sm font-medium">
                {t("add.invite")}
              </label>
              <p className="text-sm text-muted-foreground">
                {t("add.inviteHint")}
              </p>
            </div>
            <Switch
              id="am-invite"
              checked={values.sendInvite}
              onCheckedChange={(checked) => set("sendInvite", checked)}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("add.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
