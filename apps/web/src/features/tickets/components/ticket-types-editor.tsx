import * as React from "react"
import { Pencil, Plus, Ticket, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { TICKET_MAX_PER_ORDER } from "@memberadmin/contracts"
import { useModule } from "@/app/modules"
import { ButtonLink } from "@/components/button-link"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { fieldErrors, toastError } from "@/lib/errors"
import { formatMoney } from "@/lib/format"
import {
  centsToInput,
  dateToZoned,
  inputToCents,
  zonedToDate,
} from "@/features/admin-activities/lib"
import {
  useCreateTicketType,
  useDeleteTicketType,
  useTicketTypes,
  useUpdateTicketType,
  type TicketTypeView,
} from "../api"

interface Draft {
  name: string
  description: string
  price: string
  quota: string
  maxPerOrder: string
  membersOnly: boolean
  salesStart: string
  salesEnd: string
}

const empty: Draft = {
  name: "",
  description: "",
  price: "",
  quota: "",
  maxPerOrder: "10",
  membersOnly: false,
  salesStart: "",
  salesEnd: "",
}

function toDraft(type: TicketTypeView, timezone: string): Draft {
  return {
    name: type.name,
    description: type.description ?? "",
    price: type.priceCents ? centsToInput(type.priceCents) : "0",
    quota: type.quota === null ? "" : String(type.quota),
    maxPerOrder: String(type.maxPerOrder),
    membersOnly: type.membersOnly,
    salesStart: type.salesStartAt
      ? dateToZoned(new Date(type.salesStartAt), timezone)
      : "",
    salesEnd: type.salesEndAt
      ? dateToZoned(new Date(type.salesEndAt), timezone)
      : "",
  }
}

/**
 * Ticket types of one activity, on the activity edit page. Each type is saved
 * on its own (not with the activity form), so a price change never waits for
 * the rest of the form.
 */
export function TicketTypesEditor({
  activityId,
  timezone,
}: {
  activityId: string | undefined
  timezone: string
}) {
  const { t } = useTranslation("tickets")
  const on = useModule("ticketing")
  const types = useTicketTypes(activityId ?? "")
  const remove = useDeleteTicketType()
  const [editing, setEditing] = React.useState<TicketTypeView | "new" | null>(
    null
  )
  const [removing, setRemoving] = React.useState<TicketTypeView | null>(null)

  return (
    <Card data-testid="ticket-types">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ticket className="size-5 text-muted-foreground" aria-hidden />
          {t("types.title")}
        </CardTitle>
        <CardDescription>{t("types.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!on ? (
          <p className="text-sm text-muted-foreground">
            {t("types.moduleOff")}
          </p>
        ) : !activityId ? (
          <p className="text-sm text-muted-foreground">
            {t("types.saveFirst")}
          </p>
        ) : types.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : (
          <>
            {types.data?.length ? (
              <ul className="flex flex-col divide-y rounded-lg border">
                {types.data.map((type) => (
                  <li
                    key={type.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {type.name}
                        {type.membersOnly ? (
                          <Badge variant="secondary">
                            {t("checkout.membersOnly")}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {type.priceCents === 0
                          ? t("checkout.free")
                          : formatMoney(type.priceCents, type.currency)}
                        {" · "}
                        {type.quota === null
                          ? t("types.sold", { sold: type.soldCount })
                          : t("types.soldOfQuota", {
                              sold: type.soldCount,
                              quota: type.quota,
                            })}
                        {type.heldCount > 0
                          ? ` · ${t("types.held", { count: type.heldCount })}`
                          : ""}
                      </span>
                    </div>
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon-lg"
                        aria-label={`${t("types.edit")}: ${type.name}`}
                        onClick={() => setEditing(type)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-lg"
                        aria-label={`${t("types.remove")}: ${type.name}`}
                        onClick={() => setRemoving(type)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("types.empty")}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setEditing("new")}>
                <Plus data-icon="inline-start" />
                {t("types.add")}
              </Button>
              {types.data?.length ? (
                <ButtonLink
                  to={`/admin/activities/${activityId}/tickets` as never}
                  variant="ghost"
                >
                  {t("types.viewSales")}
                </ButtonLink>
              ) : null}
            </div>
          </>
        )}
      </CardContent>

      {editing && activityId ? (
        <TypeDialog
          activityId={activityId}
          timezone={timezone}
          type={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`${t("types.remove")}: ${removing?.name ?? ""}`}
        description={
          removing && removing.soldCount + removing.heldCount > 0
            ? t("types.archived")
            : ""
        }
        confirmLabel={t("types.remove")}
        pending={remove.isPending}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.id, {
            onSuccess: (result) => {
              toast.success(
                result.archived ? t("types.archived") : t("types.deleted")
              )
              setRemoving(null)
            },
            onError: toastError,
          })
        }
      />
    </Card>
  )
}

function TypeDialog({
  activityId,
  timezone,
  type,
  onClose,
}: {
  activityId: string
  timezone: string
  type: TicketTypeView | null
  onClose: () => void
}) {
  const { t } = useTranslation("tickets")
  const create = useCreateTicketType(activityId)
  const update = useUpdateTicketType()
  const [draft, setDraft] = React.useState<Draft>(
    type ? toDraft(type, timezone) : empty
  )
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))
  const pending = create.isPending || update.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const priceCents = inputToCents(draft.price) ?? 0
    const next: Record<string, string> = {}
    if (!draft.name.trim())
      next.name = t("common:validation.required", { defaultValue: "Required" })
    if (Number.isNaN(priceCents) || priceCents < 0)
      next.priceCents = "€ 0,00 – € 100.000"
    setErrors(next)
    if (Object.keys(next).length) return
    const input = {
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      priceCents,
      quota:
        draft.quota.trim() === "" ? null : Math.max(0, Number(draft.quota)),
      maxPerOrder: Math.min(
        TICKET_MAX_PER_ORDER,
        Math.max(1, Number(draft.maxPerOrder) || 1)
      ),
      membersOnly: draft.membersOnly,
      salesStartAt: draft.salesStart
        ? (zonedToDate(draft.salesStart, timezone) ?? null)
        : null,
      salesEndAt: draft.salesEnd
        ? (zonedToDate(draft.salesEnd, timezone) ?? null)
        : null,
    }
    const done = {
      onSuccess: () => {
        toast.success(t("types.saved"))
        onClose()
      },
      onError: (error: unknown) => {
        const fields = fieldErrors(error)
        if (Object.keys(fields).length) setErrors(fields)
        else toastError(error)
      },
    }
    if (type) update.mutate({ id: type.id, input }, done)
    else create.mutate(input, done)
  }

  const error = (key: string) =>
    errors[key] ? (
      <p className="text-xs text-destructive" role="alert">
        {errors[key]}
      </p>
    ) : null

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {type ? `${t("types.edit")}: ${type.name}` : t("types.add")}
          </DialogTitle>
          <DialogDescription>{t("types.description")}</DialogDescription>
        </DialogHeader>
        <form
          id="ticket-type-form"
          className="flex flex-col gap-3"
          onSubmit={submit}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tt-name">{t("types.name")}</Label>
            <Input
              id="tt-name"
              value={draft.name}
              maxLength={80}
              placeholder={t("types.namePlaceholder")}
              onChange={(e) => set("name", e.target.value)}
            />
            {error("name")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tt-description">
              {t("types.descriptionLabel")}
            </Label>
            <Textarea
              id="tt-description"
              value={draft.description}
              maxLength={300}
              rows={2}
              placeholder={t("types.descriptionPlaceholder")}
              onChange={(e) => set("description", e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tt-price">{t("types.price")}</Label>
              <Input
                id="tt-price"
                inputMode="decimal"
                value={draft.price}
                placeholder="12,50"
                onChange={(e) => set("price", e.target.value)}
              />
              {error("priceCents")}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tt-max">{t("types.maxPerOrder")}</Label>
              <Input
                id="tt-max"
                type="number"
                inputMode="numeric"
                min={1}
                max={TICKET_MAX_PER_ORDER}
                value={draft.maxPerOrder}
                onChange={(e) => set("maxPerOrder", e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tt-quota">{t("types.quota")}</Label>
            <Input
              id="tt-quota"
              type="number"
              inputMode="numeric"
              min={0}
              value={draft.quota}
              onChange={(e) => set("quota", e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("types.quotaHint")}
            </p>
            {error("quota")}
          </div>
          <label className="flex items-start gap-3 rounded-lg border p-3">
            <Switch
              checked={draft.membersOnly}
              onCheckedChange={(checked) => set("membersOnly", checked)}
              aria-label={t("types.membersOnly")}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-medium">
                {t("types.membersOnly")}
              </span>
              <span className="text-xs text-muted-foreground">
                {t("types.membersOnlyHint")}
              </span>
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tt-start">{t("types.salesStart")}</Label>
              <Input
                id="tt-start"
                type="datetime-local"
                value={draft.salesStart}
                onChange={(e) => set("salesStart", e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tt-end">{t("types.salesEnd")}</Label>
              <Input
                id="tt-end"
                type="datetime-local"
                value={draft.salesEnd}
                onChange={(e) => set("salesEnd", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                {t("types.salesEndHint")}
              </p>
              {error("salesEndAt")}
            </div>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("types.cancel")}
          </Button>
          <Button type="submit" form="ticket-type-form" disabled={pending}>
            {t("types.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
