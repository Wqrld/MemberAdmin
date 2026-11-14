import { Link } from "@tanstack/react-router"
import { isRouteEnabled, useModules } from "@/app/modules"
import {
  CalendarDays,
  CircleAlert,
  FileSpreadsheet,
  Landmark,
  LogOut,
  Palette,
  Settings,
  UserCheck,
  UserX,
  type LucideIcon,
} from "lucide-react"
import type { TFunction } from "i18next"
import { useTranslation } from "react-i18next"
import { auditActorLabel } from "@/features/admin-board/lib"
import {
  PERMISSIONS,
  type AttentionCounts,
  type Permission,
} from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { intlLocale } from "@/lib/i18n"
import { useAttention, useRecentAudit, useSetupStatus } from "../api"
import { SetupChecklist } from "../components/setup-checklist"

function CountCard({
  to,
  icon: Icon,
  label,
  hint,
  count,
  loading,
  failed,
  search,
}: {
  to: string
  search?: Record<string, unknown> | undefined
  icon: LucideIcon
  label: string
  hint: string
  count: number
  loading: boolean
  failed: boolean
}) {
  const { t } = useTranslation("admin-settings")
  return (
    <Link
      to={to}
      search={search as never}
      className="group flex min-h-28 flex-col justify-between gap-3 rounded-xl border bg-card p-4 transition-colors outline-none hover:border-[var(--brand-solid)] focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="size-4" aria-hidden />
        {label}
      </div>
      {loading ? (
        <Skeleton className="h-9 w-16" />
      ) : failed ? (
        <span className="text-sm text-destructive">{t("overview.failed")}</span>
      ) : (
        <div className="flex items-baseline gap-2">
          <span className="font-heading text-4xl font-semibold tabular-nums">
            {count}
          </span>
          <span className="text-sm text-muted-foreground">
            {count === 0 ? t("overview.allClear") : hint}
          </span>
        </div>
      )}
    </Link>
  )
}

function LinkCard({
  to,
  icon: Icon,
  label,
  body,
}: {
  to: string
  icon: LucideIcon
  label: string
  body: string
}) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-1 rounded-xl border bg-card p-4 transition-colors outline-none hover:border-[var(--brand-solid)] focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex items-center gap-2 font-medium">
        <Icon className="size-4 text-[var(--brand-ink)]" aria-hidden />
        {label}
      </span>
      <span className="text-sm text-muted-foreground">{body}</span>
    </Link>
  )
}

/** "member.created_by_import" -> "Lid aangemaakt via import"; unknown actions stay as written. */
function auditActionLabel(t: TFunction, action: string): string {
  const [entity, ...rest] = action.split(".")
  const verb = rest.join(".")
  const entityLabel = t(`overview.audit.entity.${entity}`, { defaultValue: "" })
  if (!verb) return entityLabel || action
  const verbLabel = t(`overview.audit.verb.${verb}`, { defaultValue: "" })
  return entityLabel && verbLabel ? `${entityLabel} ${verbLabel}` : action
}

export function AdminOverviewPage() {
  const { t } = useTranslation("admin-settings")
  const { can, user } = useSession()
  const has = (permission: Permission) => can(permission)

  const audit = has(PERMISSIONS.AUDIT_READ)
  const manage = has(PERMISSIONS.SETTINGS_MANAGE)

  const attention = useAttention()
  const setup = useSetupStatus()
  const showSetup = !!setup.data && setup.data.total > 0 && !setup.data.hidden
  const recent = useRecentAudit(audit)
  const modules = useModules()

  // The API only includes the queues this member may act on.
  const cards: {
    key: keyof Omit<AttentionCounts, "total">
    to: string
    icon: LucideIcon
    search?: Record<string, unknown>
  }[] = [
    {
      key: "pendingApplications",
      to: "/admin/members/approvals",
      icon: UserCheck,
    },
    {
      key: "pendingResignations",
      to: "/admin/members/approvals",
      icon: LogOut,
    },
    {
      key: "autoDeactivated",
      to: "/admin/members",
      icon: UserX,
      search: {
        f: { and: [{ field: "autoDeactivated", op: "eq", value: true }] },
      },
    },
    { key: "overdueInvoices", to: "/admin/finance/debtors", icon: CircleAlert },
    {
      key: "unmatchedBankLines",
      to: "/admin/finance/bank",
      icon: FileSpreadsheet,
    },
    {
      key: "openCollections",
      to: "/admin/finance/collections",
      icon: Landmark,
    },
    { key: "draftActivities", to: "/admin/activities", icon: CalendarDays },
  ]
  const visible = cards.filter(
    (card) =>
      isRouteEnabled(modules, card.to) &&
      (card.key !== "pendingResignations" || modules.resignations) &&
      (!attention.data || attention.data[card.key] !== undefined) &&
      // Only worth a card while someone was deactivated; most associations never see it.
      (card.key !== "autoDeactivated" || !!attention.data?.autoDeactivated)
  )
  const hasCards =
    attention.isPending || attention.isError || visible.length > 0
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 p-4 md:p-6">
      <PageHeader
        title={t("overview.title")}
        description={t("overview.greeting", { name: user.displayName })}
      />

      {showSetup && setup.data ? <SetupChecklist status={setup.data} /> : null}

      {hasCards ? (
        <section aria-labelledby="needs-h" className="flex flex-col gap-3">
          <h2 id="needs-h" className="font-heading text-lg font-semibold">
            {t("overview.needsYou")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((card) => (
              <CountCard
                key={card.key}
                to={card.to}
                search={card.search}
                icon={card.icon}
                label={t(`overview.attention.${card.key}`)}
                hint={t(`overview.attention.${card.key}Hint`)}
                count={attention.data?.[card.key] ?? 0}
                loading={attention.isPending}
                failed={attention.isError}
              />
            ))}
          </div>
        </section>
      ) : null}

      {manage ? (
        <section aria-labelledby="setup-h" className="flex flex-col gap-3">
          <h2 id="setup-h" className="font-heading text-lg font-semibold">
            {t("overview.setup")}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <LinkCard
              to="/admin/settings"
              icon={Settings}
              label={t("overview.settingsLink")}
              body={t("overview.settingsBody")}
            />
            <LinkCard
              to="/admin/settings/branding"
              icon={Palette}
              label={t("overview.brandingLink")}
              body={t("overview.brandingBody")}
            />
            <LinkCard
              to="/admin/settings/signup-forms"
              icon={UserCheck}
              label={t("overview.formsLink")}
              body={t("overview.formsBody")}
            />
          </div>
        </section>
      ) : null}

      {audit ? (
        <section aria-labelledby="audit-h" className="flex flex-col gap-3">
          <h2 id="audit-h" className="font-heading text-lg font-semibold">
            {t("overview.recent")}
          </h2>
          {recent.isError ? (
            <ErrorState
              error={recent.error}
              onRetry={() => void recent.refetch()}
            />
          ) : recent.isPending ? (
            <Skeleton className="h-40 w-full rounded-xl" />
          ) : recent.data.items.length === 0 ? (
            <p className="text-muted-foreground">{t("overview.noActivity")}</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {recent.data.items.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-3 text-sm"
                >
                  <span>
                    <span className="font-medium">
                      {entry.actorLabel
                        ? auditActorLabel(t, entry.actorLabel)
                        : t("overview.system")}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {auditActionLabel(t, entry.action)}
                    </span>
                  </span>
                  <time
                    dateTime={entry.createdAt}
                    className="text-muted-foreground tabular-nums"
                  >
                    {new Intl.DateTimeFormat(intlLocale(), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(entry.createdAt))}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {!hasCards && !manage && !audit ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-muted-foreground">
          {t("overview.nothing")}
        </p>
      ) : null}
    </div>
  )
}
