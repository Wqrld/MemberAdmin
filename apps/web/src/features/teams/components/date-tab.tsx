import { cn } from "@/lib/utils"

/** Day and month in the training's own time zone, as a small calendar tab. */
export function DateTab({
  date,
  timezone,
  cancelled,
  className,
}: {
  date: Date
  timezone: string
  cancelled?: boolean
  className?: string
}) {
  const day = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    timeZone: timezone,
  }).format(date)
  const month = new Intl.DateTimeFormat(undefined, {
    month: "short",
    timeZone: timezone,
  }).format(date)
  return (
    <div
      aria-hidden
      className={cn(
        "flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-muted text-center leading-none",
        cancelled && "opacity-60",
        className
      )}
    >
      <span className="text-xl font-semibold text-[var(--brand-ink)] tabular-nums">
        {day}
      </span>
      <span className="mt-1 text-[11px] font-medium text-muted-foreground uppercase">
        {month}
      </span>
    </div>
  )
}
