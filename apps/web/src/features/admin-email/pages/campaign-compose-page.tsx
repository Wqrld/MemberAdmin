import * as React from "react"
import { useNavigate, useParams } from "@tanstack/react-router"
import {
  CalendarClock,
  CalendarX,
  Copy,
  Eye,
  FlaskConical,
  Maximize2,
  MoreHorizontal,
  Paperclip,
  Send,
  Trash2,
  UserSearch,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"
import {
  createCampaignSchema,
  type CampaignAudienceInput,
} from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { fmtDateTime } from "@/features/admin-members/lib"
import { errorMessage } from "@/lib/errors"
import { uploadFile } from "@/lib/upload-file"
import { useSession } from "@/app/session"
import {
  EDITABLE_STATUSES,
  useCampaign,
  useCampaignMutations,
  useComposerInfo,
  usePreviewCampaign,
  type CampaignFull,
} from "../api"
import { AudiencePicker } from "../components/audience-picker"
import { CampaignEditor } from "../components/campaign-editor"
import { DeliveryLog } from "../components/delivery-log"
import { MailFrame } from "../components/mail-frame"
import { VariableMenu } from "../components/variable-menu"
import { fmtBytes, insertAtCaret, statusVariant, toLocalInput } from "../lib"

type Audience = Partial<CampaignAudienceInput>
type Attachment = CampaignFull["attachments"][number]

export function CampaignNewPage() {
  return <Composer campaign={undefined} />
}

export function CampaignEditPage() {
  const { id } = useParams({ strict: false }) as { id: string }
  const { t } = useTranslation("admin-email")
  const campaign = useCampaign(id)
  if (campaign.isError)
    return (
      <div className="p-4 md:p-6">
        <ErrorState
          error={campaign.error}
          onRetry={() => void campaign.refetch()}
        />
      </div>
    )
  if (!campaign.data)
    return (
      <div
        className="mx-auto w-full max-w-6xl p-4 md:p-6"
        aria-label={t("loading")}
      >
        <Skeleton className="h-64 w-full rounded-xl" aria-busy />
      </div>
    )
  if (!EDITABLE_STATUSES.includes(campaign.data.status))
    return <SentView campaign={campaign.data} />
  return <Composer key={campaign.data.id} campaign={campaign.data} />
}

const AUTOSAVE_MS = 2000
const PREVIEW_MS = 900

type SaveState =
  "idle" | "dirty" | "saving" | "saved" | "error" | "needsSubject"

function Composer({ campaign }: { campaign: CampaignFull | undefined }) {
  const { t } = useTranslation("admin-email")
  const navigate = useNavigate()
  const info = useComposerInfo()
  const mutations = useCampaignMutations()
  const preview = usePreviewCampaign()

  const [id, setId] = React.useState(campaign?.id)
  const [status, setStatus] = React.useState(campaign?.status ?? "DRAFT")
  const [scheduledAt, setScheduledAt] = React.useState(
    campaign?.scheduledAt ?? null
  )
  const [subject, setSubject] = React.useState(campaign?.subject ?? "")
  const [body, setBody] = React.useState(campaign?.bodyHtml ?? "")
  const [bodyEmpty, setBodyEmpty] = React.useState(
    !campaign || !campaign.bodyHtml.replace(/<[^>]+>/g, "").trim()
  )
  // A campaign written before the editor kept its typed source as plain text;
  // the first edit here drops it so the text part follows the new body.
  const [bodyText, setBodyText] = React.useState<string | null>(
    campaign?.bodyText ?? null
  )
  const [audience, setAudience] = React.useState<Audience>(
    campaign?.audience ?? {}
  )
  const [replyTo, setReplyTo] = React.useState(campaign?.replyTo ?? "")
  const [attachments, setAttachments] = React.useState<Attachment[]>(
    campaign?.attachments ?? []
  )
  const [when, setWhen] = React.useState(toLocalInput(campaign?.scheduledAt))
  const [errors, setErrors] = React.useState<{
    subject?: string
    body?: string
    when?: string
    replyTo?: string
  }>({})
  const [confirm, setConfirm] = React.useState<
    "send" | "schedule" | "delete" | null
  >(null)
  const [previewAs, setPreviewAs] = React.useState<{
    id: string
    name: string
  } | null>(null)
  const [pickingPreview, setPickingPreview] = React.useState(false)
  const [bigPreview, setBigPreview] = React.useState(false)
  const [testOthers, setTestOthers] = React.useState(false)
  const [busy, setBusy] = React.useState<string | null>(null)
  const [saveState, setSaveState] = React.useState<SaveState>("idle")
  const [savedAt, setSavedAt] = React.useState<Date | null>(null)
  const [revision, setRevision] = React.useState(0)

  const subjectRef = React.useRef<HTMLInputElement>(null)
  // The id as of the latest save; `id` state follows it for rendering.
  const idRef = React.useRef(campaign?.id)
  const queue = React.useRef<Promise<unknown>>(Promise.resolve())

  const touch = () => {
    setRevision((r) => r + 1)
    setSaveState("dirty")
  }

  function payload() {
    return {
      subject: subject.trim(),
      bodyHtml: body.trim() ? body : "<p></p>",
      bodyText,
      audience,
      replyTo: replyTo.trim() ? replyTo.trim().toLowerCase() : null,
      attachmentFileIds: attachments.map((a) => a.id),
    }
  }

  /** Create or update, one at a time; resolves with the campaign id (or null without a subject). */
  function save(): Promise<string | null> {
    const run = async (): Promise<string | null> => {
      const data = payload()
      if (!data.subject) {
        setSaveState("needsSubject")
        return null
      }
      setSaveState("saving")
      try {
        const current = idRef.current
        if (current) {
          await mutations.update.mutateAsync({ id: current, ...data })
        } else {
          const created = await mutations.create.mutateAsync(data)
          idRef.current = created.id
          setId(created.id)
          // Keep the editor mounted (a route change would remount it mid-sentence):
          // only the address bar moves to the draft's own URL.
          window.history.replaceState(
            window.history.state,
            "",
            `/admin/campaigns/${created.id}`
          )
        }
        setSaveState("saved")
        setSavedAt(new Date())
        return idRef.current ?? null
      } catch (error) {
        setSaveState("error")
        throw error
      }
    }
    const next = queue.current.then(run, run)
    queue.current = next.catch(() => undefined)
    return next
  }

  // Autosave a moment after the last change.
  React.useEffect(() => {
    if (revision === 0) return
    const handle = setTimeout(() => {
      save().catch((error) => toast.error(errorMessage(error)))
    }, AUTOSAVE_MS)
    return () => clearTimeout(handle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision])

  // Leaving with unsaved edits: save what is there, and warn on a tab close.
  const pendingRef = React.useRef(false)
  const saveRef = React.useRef(save)
  React.useEffect(() => {
    pendingRef.current = saveState === "dirty"
    saveRef.current = save
  })
  React.useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pendingRef.current) event.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => {
      window.removeEventListener("beforeunload", warn)
      if (pendingRef.current) void saveRef.current().catch(() => undefined)
    }
  }, [])

  // Live preview, debounced.
  const runPreview = React.useCallback(
    (memberId?: string) => {
      const data = payload()
      preview.mutate(
        {
          subject: data.subject || "…",
          bodyHtml: data.bodyHtml,
          audience: data.audience,
          ...(memberId ? { memberId } : {}),
        },
        { onError: (error) => toast.error(errorMessage(error)) }
      )
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subject, body, audience]
  )
  React.useEffect(() => {
    const handle = setTimeout(() => runPreview(previewAs?.id), PREVIEW_MS)
    return () => clearTimeout(handle)
  }, [runPreview, previewAs])

  /** Field checks before anything leaves the building. */
  function validate(): boolean {
    const next: typeof errors = {}
    if (!subject.trim()) next.subject = t("errors.subject")
    if (bodyEmpty) next.body = t("errors.body")
    if (replyTo.trim() && !z.string().email().safeParse(replyTo.trim()).success)
      next.replyTo = t("errors.replyTo")
    const parsed = createCampaignSchema.safeParse(payload())
    if (!parsed.success && !next.subject && !next.body)
      next.subject = t("errors.subject")
    setErrors(next)
    if (next.subject) subjectRef.current?.focus()
    return Object.keys(next).length === 0
  }

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key)
    try {
      await action()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  async function addAttachment(file: File | undefined) {
    if (!file) return
    const max = info.data?.maxAttachmentBytes ?? 7 * 1024 * 1024
    const used = attachments.reduce((sum, a) => sum + a.sizeBytes, 0)
    if (used + file.size > max) {
      toast.error(t("attachments.tooLarge", { max: fmtBytes(max) }))
      return
    }
    await run("attach", async () => {
      const uploaded = await uploadFile(file, "EMAIL_ATTACHMENT", {
        isPublic: false,
      })
      setAttachments((prev) => [
        ...prev,
        {
          id: uploaded.id,
          filename: uploaded.filename,
          contentType: uploaded.contentType,
          sizeBytes: uploaded.sizeBytes,
        },
      ])
      touch()
    })
  }

  const result = preview.data
  const excludedTotal =
    (result?.excluded?.noNewsletterConsent ?? 0) +
    (result?.excluded?.suppressed ?? 0) +
    (result?.excluded?.noEmail ?? 0)
  const defaultReplyTo =
    info.data?.defaultReplyTo ?? campaign?.defaultReplyTo ?? null
  const attachmentBytes = attachments.reduce((sum, a) => sum + a.sizeBytes, 0)
  const isScheduled = status === "SCHEDULED"

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={
          subject.trim() ||
          (campaign ? campaign.subject : t("compose.titleNew"))
        }
        description={t("compose.description")}
        actions={
          <div className="flex items-center gap-2">
            <SaveIndicator state={saveState} savedAt={savedAt} />
            <Badge variant={statusVariant(status)}>
              {t(`status.${status}`)}
            </Badge>
            {id ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t("actions.more")}
                    />
                  }
                >
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onClick={() =>
                      void run("duplicate", async () => {
                        await save()
                        const copy = await mutations.duplicate.mutateAsync(id)
                        toast.success(t("actions.duplicated"))
                        void navigate({
                          to: "/admin/campaigns/$id" as never,
                          params: { id: copy.id } as never,
                        })
                      })
                    }
                  >
                    <Copy />
                    {t("actions.duplicate")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setConfirm("delete")}
                  >
                    <Trash2 />
                    {t("actions.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        }
      />

      {campaign?.status === "FAILED" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("compose.failedTitle")}</AlertTitle>
          <AlertDescription>{t("compose.failedBody")}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>{t("compose.message")}</CardTitle>
              <CardDescription>{t("compose.messageHint")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <Field data-invalid={!!errors.subject}>
                <div className="flex items-end justify-between gap-2">
                  <FieldLabel htmlFor="c-subject">
                    {t("compose.subject")}
                  </FieldLabel>
                  <VariableMenu
                    variables={(info.data?.items ?? []).filter(
                      (v) => v.name !== "unsubscribe_url"
                    )}
                    compact
                    onPick={(token) => {
                      const { value, caret } = insertAtCaret(
                        subjectRef.current,
                        subject,
                        token
                      )
                      setSubject(value)
                      touch()
                      requestAnimationFrame(() => {
                        subjectRef.current?.focus()
                        subjectRef.current?.setSelectionRange(caret, caret)
                      })
                    }}
                  />
                </div>
                <Input
                  id="c-subject"
                  ref={subjectRef}
                  value={subject}
                  maxLength={300}
                  placeholder={t("compose.subjectPlaceholder")}
                  aria-invalid={!!errors.subject}
                  onChange={(event) => {
                    setSubject(event.target.value)
                    if (errors.subject)
                      setErrors((e) => ({ ...e, subject: undefined }))
                    touch()
                  }}
                />
                <FieldError>{errors.subject}</FieldError>
              </Field>

              <Field data-invalid={!!errors.body}>
                <FieldLabel htmlFor="c-body">{t("compose.body")}</FieldLabel>
                <CampaignEditor
                  id="c-body"
                  initialHtml={campaign?.bodyHtml ?? ""}
                  variables={info.data?.items ?? []}
                  invalid={!!errors.body}
                  aria-describedby="c-body-hint"
                  onChange={(html, empty) => {
                    setBody(html)
                    setBodyEmpty(empty)
                    setBodyText(null)
                    if (errors.body && !empty)
                      setErrors((e) => ({ ...e, body: undefined }))
                    touch()
                  }}
                />
                <FieldDescription id="c-body-hint">
                  {t("compose.bodyHint")}
                </FieldDescription>
                <FieldError>{errors.body}</FieldError>
              </Field>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    {t("attachments.title")}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy === "attach" || attachments.length >= 10}
                    render={<label />}
                    nativeButton={false}
                  >
                    {busy === "attach" ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <Paperclip data-icon="inline-start" />
                    )}
                    {t("attachments.add")}
                    <input
                      type="file"
                      className="sr-only"
                      onChange={(event) => {
                        void addAttachment(event.target.files?.[0])
                        event.target.value = ""
                      }}
                    />
                  </Button>
                </div>
                {attachments.length > 0 ? (
                  <ul className="flex flex-col gap-1.5">
                    {attachments.map((file) => (
                      <li
                        key={file.id}
                        className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm"
                      >
                        <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">
                          {file.filename}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {fmtBytes(file.sizeBytes)}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("attachments.remove", {
                            name: file.filename,
                          })}
                          onClick={() => {
                            setAttachments((prev) =>
                              prev.filter((a) => a.id !== file.id)
                            )
                            touch()
                          }}
                        >
                          <X />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {attachments.length > 0
                    ? t("attachments.usage", {
                        used: fmtBytes(attachmentBytes),
                        max: fmtBytes(
                          info.data?.maxAttachmentBytes ?? 7 * 1024 * 1024
                        ),
                      })
                    : t("attachments.hint")}
                </p>
              </div>

              <Field data-invalid={!!errors.replyTo}>
                <FieldLabel htmlFor="c-reply">
                  {t("compose.replyTo")}
                </FieldLabel>
                <Input
                  id="c-reply"
                  type="email"
                  value={replyTo}
                  autoComplete="off"
                  placeholder={defaultReplyTo ?? t("compose.replyToNone")}
                  aria-invalid={!!errors.replyTo}
                  onChange={(event) => {
                    setReplyTo(event.target.value)
                    if (errors.replyTo)
                      setErrors((e) => ({ ...e, replyTo: undefined }))
                    touch()
                  }}
                />
                <FieldDescription>
                  {defaultReplyTo
                    ? t("compose.replyToHint", { email: defaultReplyTo })
                    : t("compose.replyToHintNone")}
                </FieldDescription>
                <FieldError>{errors.replyTo}</FieldError>
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("compose.audience")}</CardTitle>
              <CardDescription>{t("compose.audienceHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              <AudiencePicker
                value={audience}
                onChange={(next) => {
                  // The picker normalises its value on mount; that is not an edit.
                  if (JSON.stringify(next) === JSON.stringify(audience)) return
                  setAudience(next)
                  touch()
                }}
              />
            </CardContent>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("preview.title")}</CardTitle>
              <CardDescription aria-live="polite">
                {result ? (
                  <>
                    <span className="font-medium text-foreground">
                      {t("preview.recipients", {
                        count: result.recipientCount,
                      })}
                    </span>
                    {excludedTotal > 0
                      ? ` · ${t("preview.excludedShort", { count: excludedTotal })}`
                      : null}
                  </>
                ) : (
                  t("preview.description")
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {excludedTotal > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t("preview.excluded", {
                    noConsent: result?.excluded?.noNewsletterConsent ?? 0,
                    suppressed: result?.excluded?.suppressed ?? 0,
                    noEmail: result?.excluded?.noEmail ?? 0,
                  })}
                </p>
              ) : null}
              {(result?.unknownVariables?.length ?? 0) > 0 ? (
                <Alert variant="destructive">
                  <AlertTitle>{t("preview.unknownTitle")}</AlertTitle>
                  <AlertDescription>
                    {t("preview.unknownBody", {
                      names: result!
                        .unknownVariables!.map((v) => `{{${v}}}`)
                        .join(", "),
                    })}
                  </AlertDescription>
                </Alert>
              ) : null}
              {result?.rendered ? (
                <>
                  <div className="flex flex-col gap-0.5 text-sm">
                    <span className="text-xs text-muted-foreground">
                      {t("preview.renderedFor", {
                        email: result.rendered.toEmail,
                      })}
                    </span>
                    <span className="truncate font-medium">
                      {result.rendered.subject}
                    </span>
                  </div>
                  <div className="relative">
                    <MailFrame
                      html={result.rendered.html}
                      title={t("preview.frame")}
                      className="h-[28rem]"
                    />
                    {preview.isPending ? (
                      <Spinner className="absolute top-2 right-2 text-muted-foreground" />
                    ) : null}
                  </div>
                </>
              ) : (
                <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {result ? t("preview.noRecipients") : t("preview.loading")}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPickingPreview(true)}
                >
                  <UserSearch data-icon="inline-start" />
                  {previewAs
                    ? t("preview.asName", { name: previewAs.name })
                    : t("preview.as")}
                </Button>
                {result?.rendered ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setBigPreview(true)}
                  >
                    <Maximize2 data-icon="inline-start" />
                    {t("preview.open")}
                  </Button>
                ) : null}
              </div>
              <MemberPickerDialog
                open={pickingPreview}
                onOpenChange={setPickingPreview}
                title={t("preview.as")}
                onPick={(member) => {
                  setPreviewAs({ id: member.id, name: member.displayName })
                  setPickingPreview(false)
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("send.title")}</CardTitle>
              <CardDescription>
                {isScheduled && scheduledAt
                  ? t("send.scheduledFor", { when: fmtDateTime(scheduledAt) })
                  : t("send.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void run("test", async () => {
                        if (!validate()) return
                        const savedId = await save()
                        if (!savedId) return
                        const res = await mutations.test.mutateAsync({
                          id: savedId,
                        })
                        toast.success(
                          t("test.sent", { list: res.sentTo.join(", ") })
                        )
                      })
                    }
                  >
                    {busy === "test" ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <FlaskConical data-icon="inline-start" />
                    )}
                    {t("test.toMe")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => validate() && setTestOthers(true)}
                  >
                    {t("test.toOthers")}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("test.hint")}
                </p>
              </div>

              <div className="flex flex-col gap-2 border-t pt-4">
                {isScheduled ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void run("unschedule", async () => {
                        if (!id) return
                        const updated =
                          await mutations.unschedule.mutateAsync(id)
                        setStatus(updated.status)
                        setScheduledAt(null)
                        toast.success(t("send.unscheduled"))
                      })
                    }
                  >
                    <CalendarX data-icon="inline-start" />
                    {t("send.unschedule")}
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field
                      className="min-w-0 flex-1"
                      data-invalid={!!errors.when}
                    >
                      <FieldLabel htmlFor="c-when">
                        {t("send.scheduleAt")}
                      </FieldLabel>
                      <Input
                        id="c-when"
                        type="datetime-local"
                        value={when}
                        aria-invalid={!!errors.when}
                        onChange={(event) => {
                          setWhen(event.target.value)
                          setErrors((e) => ({ ...e, when: undefined }))
                        }}
                      />
                      <FieldError>{errors.when}</FieldError>
                    </Field>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => {
                        if (!when || new Date(when).getTime() <= Date.now()) {
                          setErrors((prev) => ({
                            ...prev,
                            when: t("errors.when"),
                          }))
                          return
                        }
                        if (validate()) setConfirm("schedule")
                      }}
                    >
                      <CalendarClock data-icon="inline-start" />
                      {t("send.schedule")}
                    </Button>
                  </div>
                )}
                <Button
                  type="button"
                  className="w-full"
                  disabled={busy !== null}
                  onClick={() => {
                    if (!validate()) return
                    runPreview()
                    setConfirm("send")
                  }}
                >
                  <Send data-icon="inline-start" />
                  {t("send.now")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={bigPreview} onOpenChange={setBigPreview}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{result?.rendered?.subject}</DialogTitle>
            <DialogDescription>
              {result?.rendered
                ? t("preview.renderedFor", { email: result.rendered.toEmail })
                : null}
            </DialogDescription>
          </DialogHeader>
          {result?.rendered ? (
            <WidePreview html={result.rendered.html} />
          ) : null}
        </DialogContent>
      </Dialog>

      <TestOthersDialog
        open={testOthers}
        onOpenChange={setTestOthers}
        onSend={async (emails) => {
          const savedId = await save()
          if (!savedId) return
          const res = await mutations.test.mutateAsync({ id: savedId, emails })
          toast.success(t("test.sent", { list: res.sentTo.join(", ") }))
          setTestOthers(false)
        }}
      />

      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t("actions.deleteTitle")}
        description={t("actions.deleteBody")}
        confirmLabel={t("actions.delete")}
        pending={busy === "delete"}
        onConfirm={() =>
          void run("delete", async () => {
            if (!id) return
            await queue.current
            await mutations.remove.mutateAsync(id)
            setSaveState("idle")
            pendingRef.current = false
            toast.success(t("actions.deleted"))
            setConfirm(null)
            void navigate({ to: "/admin/campaigns" })
          })
        }
      />

      <ConfirmDialog
        open={confirm === "send" || confirm === "schedule"}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={
          confirm === "schedule"
            ? t("confirm.scheduleTitle")
            : t("confirm.sendTitle")
        }
        destructive={false}
        pending={busy === "send"}
        confirmLabel={
          confirm === "schedule" ? t("send.schedule") : t("send.now")
        }
        description={
          confirm === "schedule"
            ? t("confirm.scheduleBody", {
                when: when ? fmtDateTime(new Date(when).toISOString()) : "",
              })
            : preview.isPending || !result
              ? t("confirm.counting")
              : t("confirm.sendBody", {
                  count: result.recipientCount,
                  skipped: excludedTotal,
                })
        }
        onConfirm={() =>
          void run("send", async () => {
            const savedId = await save()
            if (!savedId) return
            if (confirm === "schedule") {
              await mutations.schedule.mutateAsync({
                id: savedId,
                scheduledAt: new Date(when).toISOString(),
              })
              toast.success(t("confirm.scheduled"))
            } else {
              const sent = await mutations.send.mutateAsync(savedId)
              toast.success(t("confirm.sent", { count: sent.recipientCount }))
            }
            setConfirm(null)
            void navigate({
              to: "/admin/campaigns/$id" as never,
              params: { id: savedId } as never,
            })
          })
        }
      />
    </div>
  )
}

function SaveIndicator({
  state,
  savedAt,
}: {
  state: SaveState
  savedAt: Date | null
}) {
  const { t } = useTranslation("admin-email")
  const text =
    state === "saving"
      ? t("autosave.saving")
      : state === "dirty"
        ? t("autosave.dirty")
        : state === "error"
          ? t("autosave.error")
          : state === "needsSubject"
            ? t("autosave.needsSubject")
            : state === "saved" && savedAt
              ? t("autosave.saved", {
                  time: savedAt.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })
              : null
  if (!text) return null
  return (
    <span
      aria-live="polite"
      className={
        "text-xs " +
        (state === "error" ? "text-destructive" : "text-muted-foreground")
      }
    >
      {text}
    </span>
  )
}

function WidePreview({ html }: { html: string }) {
  const { t } = useTranslation("admin-email")
  const [width, setWidth] = React.useState<"phone" | "desktop">("desktop")
  return (
    <div className="flex flex-col gap-3">
      <ToggleGroup
        value={[width]}
        onValueChange={(value) =>
          value[0] && setWidth(value[0] as "phone" | "desktop")
        }
        variant="outline"
        size="sm"
      >
        <ToggleGroupItem value="desktop">
          {t("preview.desktop")}
        </ToggleGroupItem>
        <ToggleGroupItem value="phone">{t("preview.phone")}</ToggleGroupItem>
      </ToggleGroup>
      <div className="flex justify-center rounded-lg bg-muted p-2">
        <MailFrame
          html={html}
          title={t("preview.frame")}
          className={
            width === "phone"
              ? "h-[70vh] w-[375px] max-w-full"
              : "h-[70vh] w-full"
          }
        />
      </div>
    </div>
  )
}

const emailList = z.array(z.string().trim().toLowerCase().email()).min(1).max(5)

function TestOthersDialog({
  open,
  onOpenChange,
  onSend,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSend: (emails: string[]) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? (
          <TestOthersForm
            onCancel={() => onOpenChange(false)}
            onSend={onSend}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function TestOthersForm({
  onCancel,
  onSend,
}: {
  onCancel: () => void
  onSend: (emails: string[]) => Promise<void>
}) {
  const { t } = useTranslation("admin-email")
  const [value, setValue] = React.useState("")
  const [error, setError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const parsed = emailList.safeParse(value.split(/[\s,;]+/).filter(Boolean))
    if (!parsed.success) {
      setError(t("test.invalid"))
      return
    }
    setBusy(true)
    try {
      await onSend(parsed.data)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t("test.othersTitle")}</DialogTitle>
        <DialogDescription>{t("test.othersBody")}</DialogDescription>
      </DialogHeader>
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor="test-emails">{t("test.addresses")}</FieldLabel>
        <Textarea
          id="test-emails"
          rows={3}
          value={value}
          aria-invalid={!!error}
          placeholder="penningmeester@…, secretaris@…"
          onChange={(e) => setValue(e.target.value)}
        />
        <FieldError>{error}</FieldError>
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <FlaskConical data-icon="inline-start" />
          )}
          {t("test.send")}
        </Button>
      </DialogFooter>
    </form>
  )
}

// --- sent / sending ------------------------------------------------------------------

function SentView({ campaign }: { campaign: CampaignFull }) {
  const { t } = useTranslation("admin-email")
  const navigate = useNavigate()
  const mutations = useCampaignMutations()
  const preview = usePreviewCampaign()
  const { mutate } = preview
  const { user } = useSession()

  // The content as the viewer would have received it: rendering for yourself
  // avoids resolving the whole (current) audience again.
  React.useEffect(() => {
    mutate({
      subject: campaign.subject,
      bodyHtml: campaign.bodyHtml,
      audience: { memberIds: [user.memberId] },
      memberId: user.memberId,
    })
  }, [mutate, campaign.subject, campaign.bodyHtml, user.memberId])

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={campaign.subject}
        description={
          campaign.status === "SENDING"
            ? t("detail.sendingHint")
            : t("compose.readOnly")
        }
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={statusVariant(campaign.status)}>
              {t(`status.${campaign.status}`)}
            </Badge>
            <Button
              type="button"
              variant="outline"
              disabled={mutations.duplicate.isPending}
              onClick={() =>
                mutations.duplicate.mutate(campaign.id, {
                  onSuccess: (copy) => {
                    toast.success(t("actions.duplicated"))
                    void navigate({
                      to: "/admin/campaigns/$id" as never,
                      params: { id: copy.id } as never,
                    })
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                })
              }
            >
              <Copy data-icon="inline-start" />
              {t("actions.duplicate")}
            </Button>
          </div>
        }
      />
      <SentSummary campaign={campaign} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <DeliveryLog
          campaignId={campaign.id}
          live={campaign.status === "SENDING"}
        />
        <Card>
          <CardHeader>
            <CardTitle>{t("detail.content")}</CardTitle>
            {campaign.attachments.length > 0 ? (
              <CardDescription>
                {t("detail.attachments", {
                  list: campaign.attachments.map((a) => a.filename).join(", "),
                })}
              </CardDescription>
            ) : null}
          </CardHeader>
          <CardContent>
            {preview.data?.rendered ? (
              <MailFrame
                html={preview.data.rendered.html}
                title={t("preview.frame")}
                className="h-[28rem]"
              />
            ) : preview.isPending ? (
              <Skeleton className="h-[28rem] w-full" />
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Eye className="size-4" />
                {t("detail.noContentPreview")}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

const STAT_ORDER = [
  "SENT",
  "DELIVERED",
  "QUEUED",
  "SKIPPED",
  "BOUNCED",
  "COMPLAINED",
  "FAILED",
]

function SentSummary({ campaign }: { campaign: CampaignFull }) {
  const { t } = useTranslation("admin-email")
  const stats = STAT_ORDER.filter(
    (key) => (campaign.stats?.[key] ?? 0) > 0
  ).map((key) => [key, campaign.stats[key]!] as const)
  const total = Object.values(campaign.stats ?? {}).reduce((a, b) => a + b, 0)
  const queued = campaign.stats?.QUEUED ?? 0
  const done = total - queued
  const left =
    (campaign.excluded?.noNewsletterConsent ?? 0) +
    (campaign.excluded?.suppressed ?? 0) +
    (campaign.excluded?.noEmail ?? 0)
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("detail.delivery")}</CardTitle>
        <CardDescription>
          {campaign.sentAt
            ? t(
                campaign.status === "SENDING"
                  ? "detail.startedAt"
                  : "detail.sentAt",
                {
                  when: fmtDateTime(campaign.sentAt),
                }
              )
            : t(`status.${campaign.status}`)}
          {" · "}
          {t("preview.recipients", { count: campaign.recipientCount })}
          {left > 0
            ? ` · ${t("preview.excludedShort", { count: left })}`
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {campaign.status === "SENDING" && total > 0 ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-sm">
              <span>{t("detail.progress")}</span>
              <span className="text-muted-foreground tabular-nums">
                {done} / {total}
              </span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={done}
            >
              <div
                className="h-full rounded-full bg-[var(--brand-solid)] transition-[width]"
                style={{ width: `${Math.round((done / total) * 100)}%` }}
              />
            </div>
          </div>
        ) : null}
        {stats.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.noStats")}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {stats.map(([status, count]) => (
              <div key={status} className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">
                  {t(`messageStatus.${status}`, { defaultValue: status })}
                </dt>
                <dd className="font-heading text-2xl font-semibold tabular-nums">
                  {count}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  )
}
