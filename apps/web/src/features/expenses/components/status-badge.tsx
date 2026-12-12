import { CircleCheck } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { ExpenseClaimStatus } from "@memberadmin/contracts"
import { Badge } from "@/components/ui/badge"

const VARIANT: Record<
  ExpenseClaimStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  SUBMITTED: "secondary",
  // The member has to do something: the one status that should catch the eye.
  RETURNED: "default",
  APPROVED: "secondary",
  PAYING: "secondary",
  PAID: "outline",
  REJECTED: "destructive",
  WITHDRAWN: "outline",
}

export function ClaimStatusBadge({ status }: { status: ExpenseClaimStatus }) {
  const { t } = useTranslation("expenses")
  return (
    <Badge
      variant={VARIANT[status]}
      className={status === "WITHDRAWN" ? "text-muted-foreground" : undefined}
    >
      {status === "PAID" ? <CircleCheck data-icon="inline-start" /> : null}
      {t(`status.${status}`)}
    </Badge>
  )
}
