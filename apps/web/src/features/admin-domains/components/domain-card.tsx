import {
  Check,
  CircleAlert,
  Clock,
  Globe,
  RefreshCw,
  Star,
  Trash2,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TenantDomainView } from "@memberadmin/contracts"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { intlLocale } from "@/lib/i18n"
import { FAILURE_KEYS, phaseOf } from "../lib"
import { DnsSteps } from "./dns-steps"

const formatChecked = (iso: string) =>
  new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso))

function StatusBadge({ domain }: { domain: TenantDomainView }) {
  const { t } = useTranslation("admin-domains")
  const phase = phaseOf(domain)
  if (phase === "active")
    return (
      <Badge variant="secondary">
        <Check data-icon="inline-start" />
        {t("status.active")}
      </Badge>
    )
  if (phase === "attention")
    return (
      <Badge variant="destructive">
        <CircleAlert data-icon="inline-start" />
        {t("status.attention")}
      </Badge>
    )
  return (
    <Badge variant="outline">
      <Clock data-icon="inline-start" />
      {t("status.waiting")}
    </Badge>
  )
}

export function DomainCard({
  domain,
  checking,
  onCheck,
  onMakePrimary,
  onRemove,
}: {
  domain: TenantDomainView
  checking: boolean
  onCheck: () => void
  onMakePrimary: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation("admin-domains")
  const phase = phaseOf(domain)
  const canonical = domain.kind === "CANONICAL"
  const touch = "min-h-11 sm:min-h-0"

  return (
    <li
      id={`domain-${domain.id}`}
      className="flex scroll-mt-4 flex-col gap-4 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <Globe
            className="mt-1 size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="min-w-0 font-mono text-sm font-medium break-all">
            {domain.hostname}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canonical ? (
            <Badge variant="outline">{t("status.builtIn")}</Badge>
          ) : (
            <StatusBadge domain={domain} />
          )}
          {domain.isPrimary ? (
            <Badge>
              <Star data-icon="inline-start" />
              {t("status.primary")}
            </Badge>
          ) : null}
        </div>
        {canonical ? (
          <p className="text-sm text-muted-foreground">{t("builtIn.body")}</p>
        ) : null}
      </div>

      {phase !== "active" && !canonical ? (
        <>
          {domain.failureReason ? (
            <Alert variant={phase === "attention" ? "destructive" : "default"}>
              <AlertDescription>
                {t(`reasons.${FAILURE_KEYS[domain.failureReason]}`)}
              </AlertDescription>
            </Alert>
          ) : null}
          {domain.status === "FAILED" && domain.failureReason !== "taken" ? (
            <p className="text-sm text-muted-foreground">{t("gaveUp")}</p>
          ) : null}
          {domain.dns && domain.failureReason !== "taken" ? (
            <DnsSteps hostname={domain.hostname} dns={domain.dns} />
          ) : null}
        </>
      ) : null}

      {phase === "active" && domain.dns ? (
        <details className="group rounded-lg border bg-muted/30 p-3">
          <summary className="min-h-6 cursor-pointer text-sm font-medium">
            {t("records.summary")}
          </summary>
          <div className="mt-4">
            <DnsSteps hostname={domain.hostname} dns={domain.dns} />
          </div>
        </details>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {phase !== "active" &&
        !canonical &&
        domain.failureReason !== "taken" ? (
          <Button className={touch} onClick={onCheck} disabled={checking}>
            {checking ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {t("actions.check")}
          </Button>
        ) : null}
        {phase === "active" && !domain.isPrimary ? (
          <Button variant="outline" className={touch} onClick={onMakePrimary}>
            <Star data-icon="inline-start" />
            {t("actions.makePrimary")}
          </Button>
        ) : null}
        {!canonical ? (
          <Button variant="ghost" className={touch} onClick={onRemove}>
            <Trash2 data-icon="inline-start" />
            {t("actions.remove")}
          </Button>
        ) : null}
        {domain.lastCheckedAt && phase !== "active" ? (
          <span className="text-xs text-muted-foreground sm:ml-auto">
            {t("lastChecked", { when: formatChecked(domain.lastCheckedAt) })}
          </span>
        ) : null}
      </div>
    </li>
  )
}
