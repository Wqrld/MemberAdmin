import { useTranslation } from "react-i18next"
import { formatMoney } from "@/lib/format"
import { useMyTab } from "../api"

/**
 * What signing up for a paid activity costs and when it is paid: on the tab
 * (billed afterwards) when the association uses one, else a charge to pay now.
 * Visitors do not have a tab, so they see the pay-now wording.
 */
export function SignupPriceNote({
  priceCents,
  currency,
  signedIn,
}: {
  priceCents: number
  currency: string
  signedIn: boolean
}) {
  const { t } = useTranslation("billing")
  const tab = useMyTab(signedIn)
  const price = formatMoney(priceCents, currency)
  const onTab = signedIn && tab.data !== undefined && tab.data.mode !== "OFF"
  if (signedIn && tab.isPending && !tab.isError) return null
  return (
    <p
      className="text-sm text-muted-foreground"
      data-testid="signup-price-note"
    >
      {onTab ? t("signup.paidTab", { price }) : t("signup.paidNow", { price })}
    </p>
  )
}
