import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { Activity } from "../api"

/** Places taken as a bar plus words: the bar alone is not accessible, the words alone are not scannable. */
export function CapacityMeter({
  activity,
  className,
  compact = false,
}: {
  activity: Pick<Activity, "capacity" | "registeredCount" | "waitlistCount">
  className?: string
  compact?: boolean
}) {
  const { t } = useTranslation("activities")
  const { capacity, registeredCount, waitlistCount } = activity

  if (capacity === null) {
    return (
      <span className={cn("text-sm text-muted-foreground", className)}>
        {t("capacity.signedUp", { count: registeredCount })}
      </span>
    )
  }

  const full = registeredCount >= capacity
  const ratio = Math.min(1, registeredCount / capacity)
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={capacity}
        aria-valuenow={registeredCount}
        aria-label={t("capacity.label")}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            full ? "bg-destructive/80" : "bg-[var(--brand-solid)]"
          )}
          style={{ width: `${ratio * 100}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground tabular-nums">
        {t("capacity.of", { taken: registeredCount, capacity })}
        {!compact && full && waitlistCount > 0
          ? ` · ${t("capacity.waiting", { count: waitlistCount })}`
          : null}
      </span>
    </div>
  )
}
