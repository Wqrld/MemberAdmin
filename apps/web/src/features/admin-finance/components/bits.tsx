import * as React from "react"
import { Link } from "@tanstack/react-router"
import { Search, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { useMemberSearch, type MemberHit } from "../api"
import { invoiceBadge } from "../lib"

export function InvoiceStatusBadge({
  status,
  overdue,
}: {
  status: string
  overdue: boolean
}) {
  const { t } = useTranslation("admin-finance")
  const late = overdue && (status === "OPEN" || status === "PARTIALLY_PAID")
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={invoiceBadge(status, overdue)}>
        {t(`invoiceStatus.${status}`)}
      </Badge>
      {late ? (
        <Badge variant="destructive">{t("invoiceStatus.OVERDUE")}</Badge>
      ) : null}
    </span>
  )
}

export function MemberLink({
  id,
  name,
  className,
}: {
  id: string
  name: string
  className?: string
}) {
  return (
    <Link
      to="/admin/members/$id"
      params={{ id } as never}
      className={cn("rounded-sm font-medium hover:underline", className)}
      onClick={(event) => event.stopPropagation()}
    >
      {name}
    </Link>
  )
}

/** A figure with its caption; `tone` colours it for money that needs attention. */
export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  tone?: "warn" | "good"
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-heading text-2xl font-semibold tracking-tight tabular-nums",
          tone === "warn" && "text-destructive"
        )}
      >
        {value}
      </span>
      {hint ? (
        <span className="text-xs text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  )
}

/** Inline member search: type two letters, click a result. */
export function MemberSearch({
  onPick,
  picked,
  onClear,
  autoFocus,
}: {
  onPick: (member: MemberHit) => void
  picked?: { id: string; displayName: string } | null
  onClear?: () => void
  autoFocus?: boolean
}) {
  const { t } = useTranslation("admin-finance")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const results = useMemberSearch(debounced)

  if (picked) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3 py-2">
        <span className="min-w-0 truncate font-medium">
          {picked.displayName}
        </span>
        {onClear ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={t("picker.change")}
            onClick={onClear}
          >
            <X />
          </Button>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          autoFocus={autoFocus ?? false}
          value={q}
          placeholder={t("picker.search")}
          aria-label={t("picker.search")}
          className="pl-8"
          onChange={(event) => setQ(event.target.value)}
        />
      </div>
      {debounced.length < 2 ? (
        <p className="text-sm text-muted-foreground">{t("picker.hint")}</p>
      ) : results.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : (results.data?.length ?? 0) === 0 ? (
        <p className="text-sm text-muted-foreground">{t("picker.none")}</p>
      ) : (
        <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
          {results.data?.map((member) => (
            <li key={member.id}>
              <button
                type="button"
                className="flex w-full flex-col rounded-lg border p-2 text-left hover:bg-muted"
                onClick={() => onPick(member)}
              >
                <span className="truncate font-medium">
                  {member.displayName}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {member.email}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A confirm-then-run action step description. */
export function Steps({
  steps,
  current,
}: {
  steps: string[]
  current: number
}) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      {steps.map((step, index) => {
        const done = index < current
        const active = index === current
        return (
          <li
            key={step}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex items-center gap-2",
              active ? "font-medium text-foreground" : "text-muted-foreground"
            )}
          >
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full border text-xs tabular-nums",
                done && "border-transparent bg-primary text-primary-foreground",
                active && "border-primary"
              )}
            >
              {index + 1}
            </span>
            {step}
          </li>
        )
      })}
    </ol>
  )
}
