import * as React from "react"
import { Check, Copy } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"

/** Read-only text with a copy button; the clipboard can be blocked, so failure says so. */
export function CopyField({
  label,
  value,
  multiline,
}: {
  label: string
  value: string
  multiline?: boolean
}) {
  const { t } = useTranslation("admin-settings")
  const [copied, setCopied] = React.useState(false)
  const id = React.useId()

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t("copy.failed"))
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-start gap-2">
        {multiline ? (
          <textarea
            id={id}
            readOnly
            rows={3}
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            className="min-w-0 flex-1 resize-none rounded-lg border bg-muted/50 p-2 font-mono text-xs"
          />
        ) : (
          <input
            id={id}
            readOnly
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            className="h-11 min-w-0 flex-1 rounded-lg border bg-muted/50 px-2 font-mono text-xs"
          />
        )}
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0"
          onClick={() => void copy()}
        >
          {copied ? (
            <Check data-icon="inline-start" />
          ) : (
            <Copy data-icon="inline-start" />
          )}
          {copied ? t("copy.copied") : t("copy.copy")}
        </Button>
      </div>
    </div>
  )
}
