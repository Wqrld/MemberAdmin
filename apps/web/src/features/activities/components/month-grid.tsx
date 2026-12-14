import { ChevronLeft, ChevronRight } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { intlLocale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import type { Activity } from "../api"
import { dayKey, monthKey, parseMonthKey, shiftMonth } from "../lib"

const pad = (value: number) => String(value).padStart(2, "0")

/**
 * A month calendar built from the activities it is given. Days with activities
 * are buttons; the caller shows the selected day's items beneath, which reads
 * far better on a phone than cramming titles into cells.
 */
export function MonthGrid({
  month,
  onMonthChange,
  activities,
  selectedDay,
  onSelectDay,
  timezone,
}: {
  month: string
  onMonthChange: (month: string) => void
  activities: Activity[]
  selectedDay: string | undefined
  onSelectDay: (day: string) => void
  /** The association's timezone: days are cut at its midnight. */
  timezone: string
}) {
  const { t } = useTranslation("activities")
  const first = parseMonthKey(month)
  const year = first.getFullYear()
  const monthIndex = first.getMonth()
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  // Monday-first, as in the Netherlands.
  const offset = (first.getDay() + 6) % 7
  const today = dayKey(new Date(), timezone)

  const byDay = new Map<string, Activity[]>()
  for (const activity of activities) {
    const key = dayKey(activity.startsAt, timezone)
    byDay.set(key, [...(byDay.get(key) ?? []), activity])
  }

  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(intlLocale(), { weekday: "short" }).format(
      new Date(2024, 0, 1 + index)
    )
  )
  const title = new Intl.DateTimeFormat(intlLocale(), {
    month: "long",
    year: "numeric",
  }).format(first)

  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ]

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold capitalize">
          {title}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label={t("month.previous")}
            onClick={() => onMonthChange(shiftMonth(month, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onMonthChange(monthKey(new Date()))}
          >
            {t("month.today")}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("month.next")}
            onClick={() => onMonthChange(shiftMonth(month, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {weekdays.map((weekday) => (
          <span key={weekday} className="py-1 capitalize">
            {weekday}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, index) => {
          if (day === null) return <span key={`blank-${index}`} />
          const key = `${year}-${pad(monthIndex + 1)}-${pad(day)}`
          const items = byDay.get(key) ?? []
          const selected = selectedDay === key
          const live = items.filter((item) => item.status !== "CANCELLED")
          return (
            <button
              key={key}
              type="button"
              disabled={items.length === 0}
              onClick={() => onSelectDay(key)}
              aria-pressed={selected}
              aria-label={`${day}${items.length ? `, ${t("month.count", { count: items.length })}` : ""}`}
              className={cn(
                "flex aspect-square min-h-11 flex-col items-center justify-start gap-1 rounded-lg border p-1 text-sm transition-colors sm:aspect-[4/3] sm:p-1.5",
                items.length === 0
                  ? "cursor-default border-transparent text-muted-foreground"
                  : "bg-card hover:bg-muted",
                selected && "border-[var(--brand-solid)] bg-muted",
                key === today &&
                  "font-semibold ring-1 ring-[var(--brand-solid)]"
              )}
            >
              <span className="tabular-nums">{day}</span>
              {items.length > 0 ? (
                <span className="flex items-center gap-0.5">
                  {live.slice(0, 3).map((item) => (
                    <span
                      key={item.id}
                      aria-hidden
                      className={cn(
                        "size-1.5 rounded-full",
                        item.signedUp
                          ? "bg-[var(--brand-solid)]"
                          : "bg-muted-foreground/60",
                        item.status === "DRAFT" &&
                          "bg-transparent ring-1 ring-muted-foreground"
                      )}
                    />
                  ))}
                  {items.length > 3 ? (
                    <span className="text-[10px] leading-none">
                      +{items.length - 3}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}
