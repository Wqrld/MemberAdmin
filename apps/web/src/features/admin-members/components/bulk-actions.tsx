import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import {
  ChevronUp,
  Download,
  FolderMinus,
  FolderPlus,
  Mail,
  Receipt,
  Repeat,
  Trash2,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import {
  PERMISSIONS,
  type BulkAction,
  type BulkResult,
  type MemberFilter,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { ErrorState } from "@/components/error-state"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api-client"
import { errorMessage, toastError } from "@/lib/errors"
import { textToHtml } from "@/features/admin-email/lib"
import { parseMoney } from "@/features/admin-finance/lib"
import { memberKeys, useBulk, useGroupOptions } from "../api"
import { MEMBER_STATUSES, todayInput } from "../lib"

export type BulkSelection =
  { ids: string[] } | { filter: MemberFilter; asOf?: string | undefined }

export type BulkKind =
  | "change_status"
  | "add_to_group"
  | "remove_from_group"
  | "export"
  | "trash"
  | "email"
  | "invoice"

const ICONS = {
  change_status: Repeat,
  add_to_group: FolderPlus,
  remove_from_group: FolderMinus,
  export: Download,
  trash: Trash2,
  email: Mail,
  invoice: Receipt,
} as const

/** Sticky bar shown while rows are selected. */
export function BulkBar({
  count,
  onAction,
  onClear,
}: {
  count: number
  onAction: (kind: BulkKind) => void
  onClear: () => void
}) {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const entries: { kind: BulkKind; allowed: boolean }[] = [
    { kind: "change_status", allowed: can(PERMISSIONS.MEMBERS_WRITE) },
    { kind: "add_to_group", allowed: can(PERMISSIONS.GROUPS_WRITE) },
    { kind: "remove_from_group", allowed: can(PERMISSIONS.GROUPS_WRITE) },
    { kind: "export", allowed: can(PERMISSIONS.MEMBERS_EXPORT) },
    { kind: "trash", allowed: can(PERMISSIONS.MEMBERS_DELETE) },
    { kind: "email", allowed: can(PERMISSIONS.COMMUNICATIONS_SEND) },
    { kind: "invoice", allowed: can(PERMISSIONS.PAYMENTS_MANAGE) },
  ]
  return (
    <div
      role="region"
      aria-label={t("bulk.bar")}
      className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-popover p-2 pl-4 shadow-lg"
    >
      <span className="font-medium tabular-nums">
        {t("bulk.selected", { count })}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button />}>
            {t("bulk.actions")}
            <ChevronUp data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="min-w-52">
            {entries
              .filter((entry) => entry.allowed)
              .map(({ kind }) => {
                const Icon = ICONS[kind]
                return (
                  <DropdownMenuItem key={kind} onClick={() => onAction(kind)}>
                    <Icon />
                    {t(`bulk.kinds.${kind}`)}
                  </DropdownMenuItem>
                )
              })}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" onClick={onClear}>
          <X data-icon="inline-start" />
          {t("bulk.clear")}
        </Button>
      </div>
    </div>
  )
}

function usePreview(selection: BulkSelection, action: BulkAction | null) {
  const { tenantId } = useTenant()
  const request = { ...selection, action, dryRun: true }
  return useQuery({
    queryKey: [...memberKeys.all(tenantId), "admin", "bulk-preview", request],
    queryFn: ({ signal }) =>
      api.post<BulkResult>("/members/bulk", request, { signal }),
    enabled: action !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

function reasonLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  reason: string
) {
  return t(`bulk.reasons.${reason}`, {
    defaultValue: reason.replaceAll("_", " "),
  })
}

/** Parameters, a dry-run preview of what would change, then confirm. */
export function BulkDialog({
  kind,
  selection,
  count,
  names,
  onClose,
  onDone,
}: {
  kind: BulkKind | null
  selection: BulkSelection
  count: number
  names: Map<string, string>
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useTranslation("admin-members")
  const navigate = useNavigate()
  const groups = useGroupOptions(
    kind === "add_to_group" || kind === "remove_from_group"
  )
  const bulk = useBulk()

  const [status, setStatus] = React.useState("")
  const [effectiveAt, setEffectiveAt] = React.useState(todayInput())
  const [reason, setReason] = React.useState("")
  const [groupId, setGroupId] = React.useState("")
  const [subject, setSubject] = React.useState("")
  const [body, setBody] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [amount, setAmount] = React.useState("")
  const [dueAt, setDueAt] = React.useState("")
  const [sendEmail, setSendEmail] = React.useState(true)

  // The dry run re-runs as the text changes, so wait for a pause in typing.
  const typed = JSON.stringify({ reason, subject, body, description, amount })
  const [settled, setSettled] = React.useState(typed)
  React.useEffect(() => {
    const handle = setTimeout(() => setSettled(typed), 400)
    return () => clearTimeout(handle)
  }, [typed])
  const debounced = JSON.parse(settled) as {
    reason: string
    subject: string
    body: string
    description: string
    amount: string
  }
  const debouncedReason = debounced.reason.trim()

  const action = React.useMemo<BulkAction | null>(() => {
    switch (kind) {
      case "change_status":
        if (!status) return null
        return {
          kind,
          status: status as BulkAction extends { status: infer S } ? S : never,
          ...(effectiveAt ? { effectiveAt: new Date(effectiveAt) } : {}),
          ...(debouncedReason ? { reason: debouncedReason } : {}),
        } as BulkAction
      case "add_to_group":
      case "remove_from_group":
        return groupId ? ({ kind, groupId } as BulkAction) : null
      case "trash":
        return { kind, ...(debouncedReason ? { reason: debouncedReason } : {}) }
      case "export":
        return { kind }
      case "email":
        return debounced.subject.trim() && debounced.body.trim()
          ? ({
              kind,
              subject: debounced.subject.trim(),
              bodyHtml: textToHtml(debounced.body),
              bodyText: debounced.body,
            } as BulkAction)
          : null
      case "invoice": {
        const amountCents = parseMoney(debounced.amount)
        return debounced.description.trim() && amountCents
          ? ({
              kind,
              description: debounced.description.trim(),
              amountCents,
              ...(dueAt ? { dueAt: new Date(dueAt) } : {}),
              sendEmail,
            } as BulkAction)
          : null
      }
      default:
        return null
    }
  }, [
    kind,
    status,
    effectiveAt,
    groupId,
    debouncedReason,
    debounced,
    dueAt,
    sendEmail,
  ])

  const preview = usePreview(selection, action)
  const result = preview.data

  const run = () => {
    if (!action) return
    bulk.mutate({ ...selection, action, dryRun: false } as never, {
      onSuccess: (done) => {
        if (done.action === "export") {
          toast.success(t("bulk.exportQueued"), {
            action: {
              label: t("bulk.openExports"),
              onClick: () => void navigate({ to: "/admin/exports" }),
            },
          })
        } else if (done.action === "email") {
          toast.success(t("bulk.emailDone", { affected: done.affected }), {
            action: done.campaignId
              ? {
                  label: t("bulk.openCampaign"),
                  onClick: () =>
                    void navigate({
                      to: "/admin/campaigns/$id" as never,
                      params: { id: done.campaignId } as never,
                    }),
                }
              : undefined,
          })
        } else {
          toast.success(
            t("bulk.done", {
              affected: done.affected,
              skipped: done.skippedCount,
            })
          )
        }
        onDone()
      },
      onError: toastError,
    })
  }

  const tooMany = count > 2000
  const noGroups =
    (kind === "add_to_group" || kind === "remove_from_group") &&
    !groups.isPending &&
    (groups.data?.length ?? 0) === 0

  return (
    <Dialog open={kind !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {kind ? (
          <>
            <DialogHeader>
              <DialogTitle>{t(`bulk.kinds.${kind}`)}</DialogTitle>
              <DialogDescription>
                {t(`bulk.describe.${kind}`, { count })}
              </DialogDescription>
            </DialogHeader>

            {kind === "change_status" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-status">{t("bulk.newStatus")}</Label>
                  <NativeSelect
                    id="bulk-status"
                    value={status}
                    onChange={(event) => setStatus(event.target.value)}
                  >
                    <option value="" disabled>
                      {t("bulk.chooseStatus")}
                    </option>
                    {MEMBER_STATUSES.map((value) => (
                      <option key={value} value={value}>
                        {t(`status.${value}`)}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-eff">{t("bulk.effectiveAt")}</Label>
                  <Input
                    id="bulk-eff"
                    type="date"
                    value={effectiveAt}
                    onChange={(event) => setEffectiveAt(event.target.value)}
                  />
                </div>
              </div>
            ) : null}

            {kind === "add_to_group" || kind === "remove_from_group" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bulk-group">{t("bulk.group")}</Label>
                <NativeSelect
                  id="bulk-group"
                  value={groupId}
                  onChange={(event) => setGroupId(event.target.value)}
                >
                  <option value="">{t("bulk.chooseGroup")}</option>
                  {(groups.data ?? []).map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </NativeSelect>
                {noGroups ? (
                  <p className="text-sm text-muted-foreground">
                    {t("bulk.noGroups")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {kind === "email" ? (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-subject">{t("bulk.subject")}</Label>
                  <Input
                    id="bulk-subject"
                    maxLength={300}
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-body">{t("bulk.body")}</Label>
                  <Textarea
                    id="bulk-body"
                    rows={6}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {t("bulk.bodyHint")}
                  </p>
                </div>
              </div>
            ) : null}

            {kind === "invoice" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5 sm:col-span-2">
                  <Label htmlFor="bulk-desc">
                    {t("bulk.invoiceDescription")}
                  </Label>
                  <Input
                    id="bulk-desc"
                    maxLength={300}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-amount">{t("bulk.amount")}</Label>
                  <Input
                    id="bulk-amount"
                    inputMode="decimal"
                    placeholder="25.00"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="bulk-due">{t("bulk.dueAt")}</Label>
                  <Input
                    id="bulk-due"
                    type="date"
                    value={dueAt}
                    onChange={(event) => setDueAt(event.target.value)}
                  />
                </div>
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={sendEmail}
                    onChange={(event) => setSendEmail(event.target.checked)}
                  />
                  {t("bulk.sendEmail")}
                </label>
              </div>
            ) : null}

            {kind === "change_status" || kind === "trash" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="bulk-reason">{t("bulk.reason")}</Label>
                <Textarea
                  id="bulk-reason"
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
            ) : null}

            <section
              aria-live="polite"
              aria-label={t("bulk.previewTitle")}
              className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
            >
              <h3 className="font-medium">{t("bulk.previewTitle")}</h3>
              {action === null ? (
                <p className="text-muted-foreground">
                  {t("bulk.previewWaiting")}
                </p>
              ) : preview.isPending ? (
                <Skeleton className="h-10 w-full" />
              ) : preview.isError ? (
                <ErrorState
                  error={preview.error}
                  onRetry={() => void preview.refetch()}
                />
              ) : result ? (
                <>
                  <p>
                    {t("bulk.previewSummary", {
                      affected: result.affected,
                      matched: result.matched,
                      skipped: result.skippedCount,
                    })}
                  </p>
                  {result.skipped.length > 0 ? (
                    <details>
                      <summary className="cursor-pointer text-muted-foreground">
                        {t("bulk.skippedList", { count: result.skippedCount })}
                      </summary>
                      <ul className="mt-2 max-h-40 overflow-y-auto">
                        {result.skipped.map((entry) => (
                          <li
                            key={entry.memberId}
                            className="flex justify-between gap-3 border-b py-1 last:border-0"
                          >
                            <span className="truncate">
                              {names.get(entry.memberId) ??
                                entry.memberId.slice(0, 8)}
                            </span>
                            <span className="text-muted-foreground">
                              {reasonLabel(t, entry.reason)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </>
              ) : null}
            </section>
            {tooMany ? (
              <p role="alert" className="text-sm text-destructive">
                {t("bulk.tooMany", { max: 2000 })}
              </p>
            ) : null}
            {bulk.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(bulk.error)}
              </p>
            ) : null}

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t("actions.cancel")}
              </Button>
              <Button
                variant={kind === "trash" ? "destructive" : "default"}
                disabled={
                  !result || result.affected === 0 || bulk.isPending || tooMany
                }
                onClick={run}
              >
                {t("bulk.confirm", { count: result?.affected ?? 0 })}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
