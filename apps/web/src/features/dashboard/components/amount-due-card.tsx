import { CircleCheck, TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ButtonLink } from "@/components/button-link"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMoney, formatRelativeDays } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Charge } from "@/features/billing/api"

export function AmountDueSkeleton() {
  const { t } = useTranslation("dashboard")
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("payments.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </CardContent>
    </Card>
  )
}

export function AmountDueCard({ charges }: { charges: Charge[] }) {
  const { t } = useTranslation("dashboard")
  const total = charges.reduce(
    (sum, charge) => sum + charge.amountCents - charge.paidCents,
    0
  )
  const currency = charges.at(0)?.currency ?? "EUR"
  const overdue = charges.filter((charge) => charge.isOverdue)

  if (charges.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("payments.title")}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <CircleCheck className="size-5 shrink-0 text-muted-foreground" />
          <div className="flex flex-col">
            <span className="font-medium">{t("payments.clear")}</span>
            <span className="text-sm text-muted-foreground">
              {t("payments.clearBody")}
            </span>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("payments.due")}</CardTitle>
        <CardDescription>
          {t("payments.open", { count: charges.length })}
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <p className="font-heading text-3xl font-semibold tracking-tight tabular-nums">
          {formatMoney(total, currency)}
        </p>

        <ul className="flex flex-col gap-2 text-sm">
          {charges.map((charge) => {
            const isOverdue = charge.isOverdue
            return (
              <li
                key={charge.id}
                className="flex items-baseline justify-between gap-3"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{charge.description}</span>
                  <span
                    className={cn(
                      "text-xs",
                      isOverdue ? "text-destructive" : "text-muted-foreground"
                    )}
                  >
                    {isOverdue ? t("payments.overdue") : t("payments.dueIn")}
                    {charge.dueAt ? ` ${formatRelativeDays(charge.dueAt)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {formatMoney(
                    charge.amountCents - charge.paidCents,
                    charge.currency
                  )}
                </span>
              </li>
            )
          })}
        </ul>

        {overdue.length > 0 ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2.5 text-xs text-destructive">
            <TriangleAlert className="mt-px size-4 shrink-0" />
            <span>{t("payments.pastDue", { count: overdue.length })}</span>
          </p>
        ) : null}
      </CardContent>

      <CardFooter>
        <ButtonLink to="/payments" className="w-full" size="lg">
          {t("payments.pay", { amount: formatMoney(total, currency) })}
        </ButtonLink>
      </CardFooter>
    </Card>
  )
}
