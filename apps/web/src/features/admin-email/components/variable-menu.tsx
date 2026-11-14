import { Braces } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/** Inserts `{{name}}` at the caret of whichever field the parent decides. */
export function VariableMenu({
  variables,
  onPick,
  compact,
}: {
  variables: { name: string; description: string }[]
  onPick: (token: string) => void
  /** A small ghost trigger, for use next to a field label. */
  compact?: boolean
}) {
  const { t } = useTranslation("admin-email")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant={compact ? "ghost" : "outline"}
            size={compact ? "xs" : "sm"}
          />
        }
      >
        <Braces data-icon="inline-start" />
        {t("variables.insert")}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-80 w-72 overflow-y-auto"
      >
        {variables.map((variable) => (
          <DropdownMenuItem
            key={variable.name}
            onClick={() => onPick(`{{${variable.name}}}`)}
            className="flex-col items-start gap-0"
          >
            <span className="font-mono text-sm">{`{{${variable.name}}}`}</span>
            <span className="text-xs text-muted-foreground">
              {variable.description}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
