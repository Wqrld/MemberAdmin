import { useTranslation } from "react-i18next"
import type { TenantDomainView } from "@memberadmin/contracts"
import { CopyField } from "@/features/admin-settings/components/copy-field"

type Dns = NonNullable<TenantDomainView["dns"]>

function Step({
  n,
  title,
  children,
}: {
  n: number
  title: string
  children: React.ReactNode
}) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
      >
        {n}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h4 className="text-sm font-medium">{title}</h4>
        {children}
      </div>
    </li>
  )
}

/** The record type is a fixed word, so it is shown, not offered for copying. */
function RecordType({ type }: { type: string }) {
  const { t } = useTranslation("admin-domains")
  return (
    <p className="text-sm">
      <span className="text-muted-foreground">{t("steps.type")}: </span>
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">
        {type}
      </code>
    </p>
  )
}

/**
 * The DNS records an association has to publish. Each value is its own copy
 * field, stacked: a registrar's DNS form takes them one box at a time, and a
 * table of long TXT values does not fit a phone.
 */
export function DnsSteps({ hostname, dns }: { hostname: string; dns: Dns }) {
  const { t } = useTranslation("admin-domains")
  const hasRouting = !!dns.cnameTarget || dns.ipAddresses.length > 0

  return (
    <ol className="flex flex-col gap-5">
      <Step n={1} title={t("steps.ownership.title")}>
        <p className="text-sm text-muted-foreground">
          {t("steps.ownership.body")}
        </p>
        <RecordType type={dns.ownership.type} />
        <CopyField label={t("steps.name")} value={dns.ownership.name} />
        <CopyField
          label={t("steps.value")}
          value={dns.ownership.value}
          multiline
        />
      </Step>

      {hasRouting ? (
        <Step n={2} title={t("steps.routing.title")}>
          {dns.cnameTarget ? (
            <>
              <p className="text-sm text-muted-foreground">
                {t("steps.routing.cname", { hostname })}
              </p>
              <RecordType type="CNAME" />
              <CopyField label={t("steps.name")} value={hostname} />
              <CopyField label={t("steps.target")} value={dns.cnameTarget} />
            </>
          ) : null}
          {dns.ipAddresses.length > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">
                {dns.cnameTarget
                  ? t("steps.routing.orAddress")
                  : t("steps.routing.address")}
              </p>
              {dns.ipAddresses.map((ip) => (
                <CopyField
                  key={ip}
                  label={
                    ip.includes(":")
                      ? t("steps.addressV6")
                      : t("steps.addressV4")
                  }
                  value={ip}
                />
              ))}
            </>
          ) : null}
        </Step>
      ) : null}
    </ol>
  )
}
