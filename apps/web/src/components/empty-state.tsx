import type { LucideIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"

/**
 * Always carries the action that resolves it. Two cases, kept apart on purpose:
 * `filtered` means "nothing matches these filters" (offer clearing them),
 * otherwise "nothing exists yet" (offer creation via `action`).
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  filtered,
  onClearFilters,
  className,
}: {
  icon?: LucideIcon
  title: string
  description?: string
  action?: React.ReactNode
  filtered?: boolean
  onClearFilters?: () => void
  className?: string
}) {
  const { t } = useTranslation()

  return (
    <Empty className={className}>
      <EmptyHeader>
        {Icon ? (
          <EmptyMedia variant="icon">
            <Icon />
          </EmptyMedia>
        ) : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      {filtered && onClearFilters ? (
        <Button variant="outline" onClick={onClearFilters}>
          {t("actions.clearFilters")}
        </Button>
      ) : (
        action
      )}
    </Empty>
  )
}
