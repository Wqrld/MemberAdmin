import * as React from "react"
import { ArrowLeft, ArrowRight, Plus, Trash2, UserSearch } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { createHandoverSchema } from "@memberadmin/contracts"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useMemberList } from "@/features/admin-members/api"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { errorMessage } from "@/lib/errors"
import { useHandoverMutations, type RoleItem } from "../api"
import { RoleChecks } from "./role-checks"
import { roleFilter } from "../lib"

interface Incoming {
  email: string
  firstName: string
  lastName: string
  roleIds: string[]
}
const blank = (): Incoming => ({
  email: "",
  firstName: "",
  lastName: "",
  roleIds: [],
})
const MODES = ["ON_ACCEPTANCE", "AT_DATE", "IMMEDIATE"] as const
type Mode = (typeof MODES)[number]

const STEPS = ["incoming", "outgoing", "when", "review"] as const

/** Swap the board: who comes in with which roles, who gives up which roles, and when. */
export function HandoverWizard({
  roles,
  onClose,
}: {
  roles: RoleItem[]
  onClose: () => void
}) {
  const { t } = useTranslation("admin-board")
  const { create } = useHandoverMutations()
  const [step, setStep] = React.useState(0)
  const [incoming, setIncoming] = React.useState<Incoming[]>([blank()])
  const [outRoles, setOutRoles] = React.useState<string[]>([])
  const [outMembers, setOutMembers] = React.useState<string[] | null>(null)
  const [mode, setMode] = React.useState<Mode>("ON_ACCEPTANCE")
  const [effectiveAt, setEffectiveAt] = React.useState("")
  const [note, setNote] = React.useState("")
  const [error, setError] = React.useState<string>()
  const [picking, setPicking] = React.useState<number | null>(null)

  const holders = useMemberList(
    {
      filter: outRoles.length
        ? { and: [{ field: "roleId", op: "in", value: outRoles }] }
        : roleFilter("-"),
      asOf: undefined,
      pageSize: 100,
    },
    outRoles.length > 0
  )
  const holderRows = holders.data?.pages.flatMap((page) => page.items) ?? []
  // Default: everyone currently holding the chosen roles steps down.
  const chosen = outMembers ?? holderRows.map((member) => member.id)

  const roleName = (id: string) =>
    roles.find((role) => role.id === id)?.name ?? id
  const setRow = (index: number, patch: Partial<Incoming>) =>
    setIncoming((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
    )

  function validate(): boolean {
    setError(undefined)
    if (step === 0) {
      const bad = incoming.some(
        (row) => !row.email.trim() || row.roleIds.length === 0
      )
      if (bad) return fail(t("handover.errors.incoming"))
    }
    if (step === 1) {
      if (outRoles.length === 0) return fail(t("handover.errors.outRoles"))
      if (chosen.length === 0) return fail(t("handover.errors.outMembers"))
    }
    if (step === 2 && mode === "AT_DATE") {
      if (!effectiveAt || new Date(effectiveAt) <= new Date())
        return fail(t("handover.errors.date"))
    }
    return true
  }
  function fail(message: string) {
    setError(message)
    return false
  }

  function submit() {
    const parsed = createHandoverSchema.safeParse({
      incoming: incoming.map((row) => ({
        email: row.email.trim(),
        ...(row.firstName.trim() ? { firstName: row.firstName.trim() } : {}),
        ...(row.lastName.trim() ? { lastName: row.lastName.trim() } : {}),
        roleIds: row.roleIds,
      })),
      outgoing: { memberIds: chosen, roleIds: outRoles },
      mode,
      ...(mode === "AT_DATE" ? { effectiveAt: new Date(effectiveAt) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    })
    if (!parsed.success) {
      setError(t("handover.errors.invalid"))
      return
    }
    create.mutate(parsed.data, {
      onSuccess: () => {
        toast.success(t("handover.created"))
        onClose()
      },
      onError: (e) => setError(errorMessage(e)),
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("handover.wizardTitle")}</DialogTitle>
          <DialogDescription>
            {t("handover.stepOf", { n: step + 1, total: STEPS.length })} ·{" "}
            {t(`handover.steps.${STEPS[step]}`)}
          </DialogDescription>
        </DialogHeader>

        {step === 0 ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              {t("handover.incomingHint")}
            </p>
            {incoming.map((row, index) => (
              <div
                key={index}
                className="flex flex-col gap-3 rounded-lg border p-3"
              >
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field className="sm:col-span-3">
                    <FieldLabel htmlFor={`in-email-${index}`}>
                      {t("invites.email")}
                    </FieldLabel>
                    <div className="flex gap-2">
                      <Input
                        id={`in-email-${index}`}
                        type="email"
                        value={row.email}
                        onChange={(event) =>
                          setRow(index, { email: event.target.value })
                        }
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setPicking(index)}
                      >
                        <UserSearch data-icon="inline-start" />
                        {t("handover.pickMember")}
                      </Button>
                    </div>
                  </Field>
                  <Field className="sm:col-span-1">
                    <FieldLabel htmlFor={`in-first-${index}`}>
                      {t("invites.firstName")}
                    </FieldLabel>
                    <Input
                      id={`in-first-${index}`}
                      value={row.firstName}
                      onChange={(event) =>
                        setRow(index, { firstName: event.target.value })
                      }
                    />
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor={`in-last-${index}`}>
                      {t("invites.lastName")}
                    </FieldLabel>
                    <Input
                      id={`in-last-${index}`}
                      value={row.lastName}
                      onChange={(event) =>
                        setRow(index, { lastName: event.target.value })
                      }
                    />
                  </Field>
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium">
                    {t("invites.roles")}
                  </p>
                  <RoleChecks
                    roles={roles}
                    idPrefix={`in-role-${index}`}
                    value={row.roleIds}
                    onChange={(next) => setRow(index, { roleIds: next })}
                  />
                </div>
                {incoming.length > 1 ? (
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setIncoming((rows) =>
                          rows.filter((_, i) => i !== index)
                        )
                      }
                    >
                      <Trash2 data-icon="inline-start" />
                      {t("handover.removePerson")}
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIncoming((rows) => [...rows, blank()])}
              >
                <Plus data-icon="inline-start" />
                {t("handover.addPerson")}
              </Button>
            </div>
            <MemberPickerDialog
              open={picking !== null}
              onOpenChange={(open) => !open && setPicking(null)}
              title={t("handover.pickMember")}
              onPick={(member) => {
                if (picking === null) return
                const [firstName = "", ...rest] = member.displayName.split(" ")
                setRow(picking, {
                  email: member.email,
                  firstName,
                  lastName: rest.join(" "),
                })
                setPicking(null)
              }}
            />
          </div>
        ) : null}

        {step === 1 ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              {t("handover.outgoingHint")}
            </p>
            <div>
              <p className="mb-2 text-sm font-medium">
                {t("handover.outRoles")}
              </p>
              <RoleChecks
                roles={roles}
                idPrefix="out-role"
                value={outRoles}
                onChange={(next) => {
                  setOutRoles(next)
                  setOutMembers(null)
                }}
              />
            </div>
            {outRoles.length > 0 ? (
              <div>
                <p className="mb-2 text-sm font-medium">
                  {t("handover.outMembers")}
                </p>
                {holders.isPending ? (
                  <Skeleton className="h-16 w-full" aria-busy />
                ) : holderRows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t("handover.noHolders")}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {holderRows.map((member) => (
                      <li
                        key={member.id}
                        className="flex items-center gap-3 rounded-lg border p-2"
                      >
                        <Checkbox
                          id={`out-m-${member.id}`}
                          checked={chosen.includes(member.id)}
                          onCheckedChange={(checked) =>
                            setOutMembers(
                              checked === true
                                ? [...chosen, member.id]
                                : chosen.filter((id) => id !== member.id)
                            )
                          }
                        />
                        <label
                          htmlFor={`out-m-${member.id}`}
                          className="min-w-0"
                        >
                          <span className="block truncate text-sm font-medium">
                            {member.displayName}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {member.email}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 text-sm font-medium">
                {t("handover.mode")}
              </legend>
              {MODES.map((value) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-[var(--brand-solid)]"
                >
                  <input
                    type="radio"
                    name="handover-mode"
                    className="mt-1"
                    checked={mode === value}
                    onChange={() => setMode(value)}
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">
                      {t(`handover.modes.${value}.name`)}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t(`handover.modes.${value}.hint`)}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            {mode === "AT_DATE" ? (
              <Field>
                <FieldLabel htmlFor="ho-date">
                  {t("handover.effectiveAt")}
                </FieldLabel>
                <Input
                  id="ho-date"
                  type="datetime-local"
                  value={effectiveAt}
                  onChange={(event) => setEffectiveAt(event.target.value)}
                />
              </Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="ho-note">{t("handover.note")}</FieldLabel>
              <Textarea
                id="ho-note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <FieldDescription>{t("handover.noteHint")}</FieldDescription>
            </Field>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="flex flex-col gap-4 text-sm">
            <section>
              <h3 className="mb-1 font-medium">
                {t("handover.reviewIncoming")}
              </h3>
              <ul className="flex flex-col gap-1">
                {incoming.map((row, index) => (
                  <li key={index}>
                    {row.email}{" "}
                    {row.roleIds.map((id) => (
                      <Badge key={id} variant="secondary" className="mr-1">
                        {roleName(id)}
                      </Badge>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h3 className="mb-1 font-medium">
                {t("handover.reviewOutgoing")}
              </h3>
              <p>
                {t("handover.reviewOutBody", { count: chosen.length })}{" "}
                {outRoles.map((id) => (
                  <Badge key={id} variant="outline" className="mr-1">
                    {roleName(id)}
                  </Badge>
                ))}
              </p>
            </section>
            <section>
              <h3 className="mb-1 font-medium">{t("handover.reviewWhen")}</h3>
              <p>{t(`handover.modes.${mode}.hint`)}</p>
            </section>
            {mode === "IMMEDIATE" ? (
              <Alert variant="destructive">
                <AlertTitle>{t("handover.immediateTitle")}</AlertTitle>
                <AlertDescription>
                  {t("handover.immediateBody")}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}

        {error ? <FieldError>{error}</FieldError> : null}
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={step === 0}
            onClick={() => {
              setError(undefined)
              setStep(step - 1)
            }}
          >
            <ArrowLeft data-icon="inline-start" />
            {t("back")}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button
              type="button"
              onClick={() => validate() && setStep(step + 1)}
            >
              {t("next")}
              <ArrowRight data-icon="inline-end" />
            </Button>
          ) : (
            <Button type="button" disabled={create.isPending} onClick={submit}>
              {create.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("handover.create")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
