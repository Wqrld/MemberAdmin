import * as React from "react"
import { Link } from "@tanstack/react-router"
import {
  Banknote,
  CalendarClock,
  Check,
  ChevronDown,
  FileSignature,
  Layers,
  Mail,
  Palette,
  Rocket,
  Upload,
  UserPlus,
  UserCheck,
  type LucideIcon,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import type {
  SetupStatus,
  SetupStepKey,
  SetupStepView,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { ButtonLink } from "@/components/button-link"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  useDismissSetupStep,
  useSendSetupTestEmail,
  useSetSetupHidden,
} from "../api"
import { CopyField } from "./copy-field"

type Target =
  | "/admin/settings/branding"
  | "/admin/finance/tiers"
  | "/admin/finance/dues"
  | "/admin/settings/billing"
  | "/admin/members/import"
  | "/admin/settings/signup-forms"
  | "/admin/settings/board"
  | "/admin/settings/data"
  | "/admin/settings/email-templates"

const META: Record<SetupStepKey, { icon: LucideIcon; to: Target }> = {
  branding: { icon: Palette, to: "/admin/settings/branding" },
  tiers: { icon: Layers, to: "/admin/finance/tiers" },
  dues: { icon: CalendarClock, to: "/admin/finance/dues" },
  billing: { icon: Banknote, to: "/admin/settings/billing" },
  import: { icon: Upload, to: "/admin/members/import" },
  signupForm: { icon: UserCheck, to: "/admin/settings/signup-forms" },
  board: { icon: UserPlus, to: "/admin/settings/board" },
  dpa: { icon: FileSignature, to: "/admin/settings/data" },
  email: { icon: Mail, to: "/admin/settings/email-templates" },
}

function StepRow({
  step,
  status,
  isNext,
}: {
  step: SetupStepView
  status: SetupStatus
  isNext: boolean
}) {
  const { t } = useTranslation("admin-settings")
  const tenant = useTenant()
  const dismiss = useDismissSetupStep()
  const testEmail = useSendSetupTestEmail()
  const { icon: Icon, to } = META[step.key]
  const done = step.state === "done"
  const skipped = step.state === "skipped"
  const origin = window.location.origin
  const slug = status.signupFormSlug

  return (
    <li
      data-testid={`setup-step-${step.key}`}
      data-state={step.state}
      className={cn(
        "flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:gap-4",
        isNext && "bg-[var(--brand-soft,transparent)]"
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full border",
          done
            ? "border-transparent bg-[var(--brand-solid)] text-white"
            : "text-muted-foreground"
        )}
      >
        {done ? <Check className="size-4" /> : <Icon className="size-4" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3
            className={cn(
              "font-medium",
              (done || skipped) && "text-muted-foreground"
            )}
          >
            {t(`setup.steps.${step.key}.title`)}
          </h3>
          <span className="sr-only">{t(`setup.state.${step.state}`)}</span>
          {skipped ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {t("setup.state.skipped")}
            </span>
          ) : null}
          {done ? (
            <span className="text-xs text-muted-foreground">
              {t("setup.state.done")}
            </span>
          ) : null}
        </div>
        <p className="text-sm text-pretty text-muted-foreground">
          {t(`setup.steps.${step.key}.why`)}
        </p>
        {step.key === "signupForm" && done && slug ? (
          <div className="mt-2 flex flex-col gap-3">
            <CopyField
              label={t("setup.shareLink")}
              value={`${origin}/join/${slug}`}
            />
            <CopyField
              label={t("setup.embedCode")}
              multiline
              value={`<iframe src="${origin}/join/${slug}?embed=1" title="${tenant.name}" width="100%" height="900" style="border:0" loading="lazy"></iframe>`}
            />
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        {step.key === "email" && !done ? (
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-8"
            disabled={testEmail.isPending}
            onClick={() => testEmail.mutate(undefined)}
          >
            {t("setup.sendTest")}
          </Button>
        ) : null}
        <ButtonLink
          to={to}
          variant={done || skipped ? "ghost" : isNext ? "default" : "outline"}
          className="min-h-11 sm:min-h-8"
        >
          {done ? t("setup.review") : t(`setup.steps.${step.key}.cta`)}
        </ButtonLink>
        {step.skippable && !done ? (
          <Button
            variant="ghost"
            className="min-h-11 sm:min-h-8"
            disabled={dismiss.isPending}
            onClick={() =>
              dismiss.mutate({ key: step.key, dismissed: !skipped })
            }
          >
            {skipped ? t("setup.undo") : t(`setup.steps.${step.key}.skip`)}
          </Button>
        ) : null}
      </div>
    </li>
  )
}

/**
 * First-run checklist. `variant="card"` is the overview version: it collapses
 * once everything is done and can be hidden; the page version is always open.
 */
export function SetupChecklist({
  status,
  variant = "card",
}: {
  status: SetupStatus
  variant?: "card" | "page"
}) {
  const { t } = useTranslation("admin-settings")
  const hide = useSetSetupHidden()
  const [open, setOpen] = React.useState(variant === "page" || !status.allDone)
  const pct = Math.round((status.completed / Math.max(status.total, 1)) * 100)
  const next = status.steps.find((s) => s.state === "todo")
  const panelId = React.useId()

  return (
    <section
      aria-labelledby="setup-checklist-h"
      data-testid="setup-checklist"
      className="overflow-hidden rounded-xl border bg-card"
    >
      {status.brandNew && variant === "card" ? (
        <div className="flex flex-col gap-3 border-b bg-muted/40 p-4 sm:flex-row sm:items-center sm:gap-4">
          <Rocket className="size-6 text-[var(--brand-ink)]" aria-hidden />
          <div className="flex-1">
            <h2 className="font-heading text-lg font-semibold">
              {t("setup.welcome.title")}
            </h2>
            <p className="text-sm text-pretty text-muted-foreground">
              {t("setup.welcome.body")}
            </p>
          </div>
          {next ? (
            <ButtonLink to={META[next.key].to} className="min-h-11 sm:min-h-8">
              {t("setup.welcome.start")}
            </ButtonLink>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="setup-checklist-h"
              className="font-heading text-lg font-semibold"
            >
              {status.allDone ? t("setup.doneTitle") : t("setup.title")}
            </h2>
            <p
              className="text-sm text-muted-foreground"
              data-testid="setup-progress-text"
            >
              {t("setup.progress", {
                done: status.completed,
                total: status.total,
              })}
            </p>
          </div>
          {variant === "card" ? (
            <Button
              variant="ghost"
              className="min-h-11 shrink-0 sm:min-h-8"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((o) => !o)}
            >
              {open ? t("setup.collapse") : t("setup.expand")}
              <ChevronDown
                className={cn(
                  "size-4 transition-transform",
                  open && "rotate-180"
                )}
                aria-hidden
              />
            </Button>
          ) : null}
        </div>
        <div
          role="progressbar"
          aria-label={t("setup.title")}
          aria-valuemin={0}
          aria-valuemax={status.total}
          aria-valuenow={status.completed}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-[var(--brand-solid)] transition-[width] duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div id={panelId} hidden={!open}>
        <ol className="divide-y border-t">
          {status.steps.map((step) => (
            <StepRow
              key={step.key}
              step={step}
              status={status}
              isNext={next?.key === step.key}
            />
          ))}
        </ol>
        {variant === "card" ? (
          <div className="flex justify-end border-t p-3">
            <Button
              variant="ghost"
              className="min-h-11 sm:min-h-8"
              disabled={hide.isPending}
              onClick={() => hide.mutate(true)}
            >
              {t("setup.hide")}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  )
}

export function SetupReopenLink() {
  const { t } = useTranslation("admin-settings")
  return (
    <Link
      to="/admin/setup"
      className="text-sm text-muted-foreground underline underline-offset-4"
    >
      {t("setup.reopen")}
    </Link>
  )
}
