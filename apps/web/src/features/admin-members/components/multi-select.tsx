import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useTranslation } from "react-i18next"

export interface Option {
  value: string
  label: string
}

/** A compact multi-select: a button summarising the choice, checkboxes in a menu. */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string
  options: Option[]
  value: string[]
  onChange: (next: string[]) => void
  className?: string
}) {
  const { t } = useTranslation("admin-members")
  const selected = options.filter((option) => value.includes(option.value))
  const summary =
    selected.length === 0
      ? label
      : selected.length === 1
        ? `${label}: ${selected[0]!.label}`
        : `${label}: ${t("filters.selected", { count: selected.length })}`

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={selected.length > 0 ? "secondary" : "outline"}
            aria-label={label}
            className={className}
          />
        }
      >
        <span className="max-w-48 truncate">{summary}</span>
        <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-72 min-w-48 overflow-y-auto"
      >
        {options.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">
            {t("filters.noOptions")}
          </p>
        ) : null}
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={value.includes(option.value)}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? [...value, option.value]
                  : value.filter((item) => item !== option.value)
              )
            }
          >
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
