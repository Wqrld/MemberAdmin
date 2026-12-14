import { useTranslation } from "react-i18next"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { intlLocale } from "@/lib/i18n"
import {
  HORIZON_DAYS,
  WEEKDAY_CODES,
  buildRrule,
  previewOccurrences,
  type Frequency,
} from "../recurrence"

export interface RecurrenceState {
  frequency: Frequency
  interval: number
  weekdays: string[]
  /** `YYYY-MM-DD` or empty. */
  until: string
}

export function RecurrenceFields({
  value,
  onChange,
  startLocal,
}: {
  value: RecurrenceState
  onChange: (value: RecurrenceState) => void
  startLocal: string
}) {
  const { t } = useTranslation("admin-activities")
  const occurrences = previewOccurrences(
    startLocal,
    value,
    value.until || undefined
  )
  const dayFormat = new Intl.DateTimeFormat(intlLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
  const weekdayLabel = (index: number) =>
    new Intl.DateTimeFormat(intlLocale(), {
      weekday: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2024, 0, 1 + index)))

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("series.repeat")}</CardTitle>
        <CardDescription>
          {t("series.horizon", { days: HORIZON_DAYS })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="r-freq">{t("series.frequency")}</Label>
            <NativeSelect
              id="r-freq"
              value={value.frequency}
              onChange={(event) =>
                onChange({
                  ...value,
                  frequency: event.target.value as Frequency,
                })
              }
            >
              {(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const).map((f) => (
                <option key={f} value={f}>
                  {t(`series.freq.${f}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="r-interval">{t("series.every")}</Label>
            <Input
              id="r-interval"
              type="number"
              min={1}
              max={52}
              inputMode="numeric"
              value={value.interval}
              onChange={(event) =>
                onChange({
                  ...value,
                  interval: Math.max(1, Number(event.target.value) || 1),
                })
              }
            />
          </div>
        </div>

        {value.frequency === "WEEKLY" ? (
          <div className="flex flex-col gap-1.5">
            <Label>{t("series.on")}</Label>
            <ToggleGroup
              multiple
              variant="outline"
              spacing={1}
              value={value.weekdays}
              onValueChange={(weekdays) => onChange({ ...value, weekdays })}
              className="flex-wrap"
            >
              {WEEKDAY_CODES.map((code, index) => (
                <ToggleGroupItem
                  key={code}
                  value={code}
                  className="min-h-11 min-w-11"
                  aria-label={weekdayLabel(index)}
                >
                  {weekdayLabel(index)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {t("series.onHint")}
            </p>
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="r-until">{t("series.until")}</Label>
          <Input
            id="r-until"
            type="date"
            value={value.until}
            onChange={(event) =>
              onChange({ ...value, until: event.target.value })
            }
          />
          <p className="text-xs text-muted-foreground">
            {t("series.untilHint")}
          </p>
        </div>

        <div className="rounded-lg border bg-muted/40 p-3" aria-live="polite">
          <p className="text-sm font-medium">
            {startLocal
              ? t("series.preview", { count: occurrences.length })
              : t("series.previewEmpty")}
          </p>
          <code className="text-xs text-muted-foreground">
            {buildRrule(value)}
          </code>
          {occurrences.length > 0 ? (
            <ol className="mt-2 grid gap-x-4 gap-y-0.5 text-sm sm:grid-cols-2">
              {occurrences.slice(0, 10).map((occurrence) => (
                <li key={occurrence.local} className="tabular-nums">
                  {dayFormat.format(
                    new Date(`${occurrence.local.slice(0, 10)}T00:00:00Z`)
                  )}{" "}
                  <span className="text-muted-foreground">
                    {occurrence.local.slice(11)}
                  </span>
                </li>
              ))}
              {occurrences.length > 10 ? (
                <li className="text-muted-foreground">
                  {t("series.more", { count: occurrences.length - 10 })}
                </li>
              ) : null}
            </ol>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
