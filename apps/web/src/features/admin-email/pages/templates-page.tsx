import * as React from "react"
import { Eye, Mail, Pencil, RotateCcw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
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
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { errorMessage } from "@/lib/errors"
import {
  useEmailTemplates,
  useTemplateMutations,
  type EmailTemplate,
} from "../api"
import { MailFrame } from "../components/mail-frame"
import { insertAtCaret } from "../lib"
import { VariableMenu } from "../components/variable-menu"

type Locale = "en" | "nl"
const LOCALES: Locale[] = ["en", "nl"]

export function TemplatesPage() {
  const { t } = useTranslation("admin-email")
  const templates = useEmailTemplates()
  const [editing, setEditing] = React.useState<string | null>(null)
  const current = templates.data?.find((template) => template.key === editing)

  return (
    <div className="flex w-full max-w-4xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("templates.title")}
        description={t("templates.description")}
      />
      {templates.isError ? (
        <ErrorState
          error={templates.error}
          onRetry={() => void templates.refetch()}
        />
      ) : !templates.data ? (
        <Skeleton className="h-64 w-full rounded-xl" aria-busy />
      ) : templates.data.length === 0 ? (
        <EmptyState icon={Mail} title={t("templates.none")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {templates.data.map((template) => (
            <li key={template.key}>
              <Card>
                <CardHeader>
                  <CardTitle>{template.name}</CardTitle>
                  <CardDescription>{template.description}</CardDescription>
                  <div className="col-start-2 row-span-2 row-start-1 self-start justify-self-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(template.key)}
                    >
                      <Pencil data-icon="inline-start" />
                      {t("templates.edit")}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-2">
                  {LOCALES.map((locale) => (
                    <Badge
                      key={locale}
                      variant={
                        template.locales[locale].override
                          ? "default"
                          : "outline"
                      }
                    >
                      {locale.toUpperCase()}:{" "}
                      {template.locales[locale].override
                        ? t("templates.overridden")
                        : t("templates.default")}
                    </Badge>
                  ))}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {current ? (
        <TemplateDialog template={current} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  )
}

function TemplateDialog({
  template,
  onClose,
}: {
  template: EmailTemplate
  onClose: () => void
}) {
  const { t, i18n } = useTranslation("admin-email")
  const initial: Locale = i18n.language === "nl" ? "nl" : "en"
  const [locale, setLocale] = React.useState<Locale>(initial)
  const mutations = useTemplateMutations()
  const view = template.locales[locale]
  const base = view.override ?? view.default

  const [drafts, setDrafts] = React.useState<
    Record<Locale, { subject: string; heading: string; bodyHtml: string }>
  >(() => ({
    en: seed(template, "en"),
    nl: seed(template, "nl"),
  }))
  const draft = drafts[locale]
  const patch = (next: Partial<typeof draft>) =>
    setDrafts((previous) => ({
      ...previous,
      [locale]: { ...previous[locale], ...next },
    }))
  const [error, setError] = React.useState<string>()
  const [resetting, setResetting] = React.useState(false)
  const bodyRef = React.useRef<HTMLTextAreaElement>(null)
  const dirty =
    draft.subject !== base.subject ||
    draft.heading !== (base.heading ?? "") ||
    draft.bodyHtml !== base.bodyHtml

  function save() {
    if (!draft.subject.trim() || !draft.bodyHtml.trim()) {
      setError(t("templates.required"))
      return
    }
    setError(undefined)
    mutations.put.mutate(
      {
        key: template.key,
        locale,
        subject: draft.subject.trim(),
        heading: draft.heading.trim() || null,
        bodyHtml: draft.bodyHtml,
      },
      {
        onSuccess: () => toast.success(t("templates.saved")),
        onError: (e) => setError(errorMessage(e)),
      }
    )
  }

  function runPreview() {
    mutations.preview.mutate(
      {
        key: template.key,
        locale,
        subject: draft.subject,
        heading: draft.heading || null,
        bodyHtml: draft.bodyHtml,
      },
      { onError: (e) => setError(errorMessage(e)) }
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{template.name}</DialogTitle>
          <DialogDescription>{template.description}</DialogDescription>
        </DialogHeader>
        <div
          role="tablist"
          aria-label={t("templates.language")}
          className="flex gap-1 border-b"
        >
          {LOCALES.map((value) => (
            <button
              key={value}
              role="tab"
              type="button"
              aria-selected={locale === value}
              onClick={() => {
                setLocale(value)
                mutations.preview.reset()
              }}
              className={
                "inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium " +
                (locale === value
                  ? "border-[var(--brand-solid)] text-foreground"
                  : "border-transparent text-muted-foreground")
              }
            >
              {t(`templates.lang.${value}`)}
              {template.locales[value].override ? (
                <span
                  className="ml-2 size-1.5 rounded-full bg-[var(--brand-solid)]"
                  aria-label={t("templates.overridden")}
                />
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <VariableMenu
              variables={template.variables}
              onPick={(token) => {
                const { value, caret } = insertAtCaret(
                  bodyRef.current,
                  draft.bodyHtml,
                  token
                )
                patch({ bodyHtml: value })
                requestAnimationFrame(() => {
                  bodyRef.current?.focus()
                  bodyRef.current?.setSelectionRange(caret, caret)
                })
              }}
            />
            <span className="text-xs text-muted-foreground">
              {t("templates.insertHint")}
            </span>
          </div>
          <Field>
            <FieldLabel htmlFor="t-subject">{t("compose.subject")}</FieldLabel>
            <Input
              id="t-subject"
              value={draft.subject}
              maxLength={300}
              onChange={(event) => patch({ subject: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="t-heading">
              {t("templates.heading")}
            </FieldLabel>
            <Input
              id="t-heading"
              value={draft.heading}
              maxLength={300}
              onChange={(event) => patch({ heading: event.target.value })}
            />
          </Field>
          <Field data-invalid={!!error}>
            <FieldLabel htmlFor="t-body">{t("templates.body")}</FieldLabel>
            <Textarea
              id="t-body"
              ref={bodyRef}
              rows={10}
              value={draft.bodyHtml}
              className="font-mono text-sm"
              onChange={(event) => patch({ bodyHtml: event.target.value })}
            />
            <FieldDescription>{t("templates.bodyHint")}</FieldDescription>
            <FieldError>{error}</FieldError>
          </Field>
          {mutations.preview.data ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">
                {mutations.preview.data.subject}
              </p>
              <MailFrame
                html={mutations.preview.data.html}
                title={t("preview.frame")}
              />
            </div>
          ) : null}
        </div>
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            disabled={!view.override}
            onClick={() => setResetting(true)}
          >
            <RotateCcw data-icon="inline-start" />
            {t("templates.reset")}
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              disabled={mutations.preview.isPending}
              onClick={runPreview}
            >
              {mutations.preview.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Eye data-icon="inline-start" />
              )}
              {t("preview.run")}
            </Button>
            <Button
              type="button"
              disabled={mutations.put.isPending || (!dirty && !!view.override)}
              onClick={save}
            >
              {mutations.put.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              {t("templates.save", { lang: locale.toUpperCase() })}
            </Button>
          </div>
        </DialogFooter>
        <ConfirmDialog
          open={resetting}
          onOpenChange={setResetting}
          title={t("templates.resetTitle")}
          description={t("templates.resetBody", {
            lang: t(`templates.lang.${locale}`),
          })}
          confirmLabel={t("templates.reset")}
          pending={mutations.reset.isPending}
          onConfirm={() =>
            mutations.reset.mutate(
              { key: template.key, locale },
              {
                onSuccess: () => {
                  const fresh = template.locales[locale].default
                  setDrafts((previous) => ({
                    ...previous,
                    [locale]: {
                      subject: fresh.subject,
                      heading: fresh.heading,
                      bodyHtml: fresh.bodyHtml,
                    },
                  }))
                  mutations.preview.reset()
                  toast.success(t("templates.resetDone"))
                  setResetting(false)
                },
              }
            )
          }
        />
      </DialogContent>
    </Dialog>
  )
}

function seed(template: EmailTemplate, locale: Locale) {
  const text =
    template.locales[locale].override ?? template.locales[locale].default
  return {
    subject: text.subject,
    heading: text.heading ?? "",
    bodyHtml: text.bodyHtml,
  }
}
