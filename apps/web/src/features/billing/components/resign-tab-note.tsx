import { ReceiptText } from "lucide-react"
import { useTranslation } from "react-i18next"
import { formatMoney } from "@/lib/format"
import { useMyTab } from "../api"

/**
 * On the resign page: what happens to the activity tab when membership ends
 * (one final invoice for activities that have taken place). Hidden when the
 * association has no tab and nothing is on it.
 */
export function ResignTabNote() {
  const { t } = useTranslation("billing")
  const tab = useMyTab()
  const data = tab.data
  if (!data || (data.mode === "OFF" && data.items.length === 0)) return null
  return (
    <div
      className="flex items-start gap-3 rounded-lg border bg-muted/30 p-3 text-sm"
      data-testid="resign-tab-note"
    >
      <ReceiptText
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <div className="flex flex-col gap-1">
        <span className="font-medium">{t("resign.title")}</span>
        <span>{t("resign.body")}</span>
        {data.totalCents !== 0 ? (
          <span className="font-medium tabular-nums">
            {t("resign.current", {
              amount: formatMoney(data.totalCents, data.currency),
            })}
          </span>
        ) : null}
        {data.items.some(
          (item) => !item.billable && item.kind === "ACTIVITY"
        ) ? (
          <span className="text-muted-foreground">{t("resign.future")}</span>
        ) : null}
      </div>
    </div>
  )
}
