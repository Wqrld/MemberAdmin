import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { ANSWERS } from "../lib"
import type { Availability } from "../api"

/**
 * "Will you be there?" in one tap. Three equal buttons, always visible, so
 * nobody has to open a menu to say no. The selected one fills with its colour;
 * colour is never the only signal (icon + label + aria-pressed).
 */
export function AnswerButtons({
  value,
  onChange,
  size = "lg",
  disabled,
  label,
  className,
}: {
  value: Availability | null
  onChange: (value: Availability) => void
  size?: "lg" | "sm"
  disabled?: boolean
  label: string
  className?: string
}) {
  const { t } = useTranslation("teams")
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("grid grid-cols-3 gap-2", className)}
    >
      {ANSWERS.map((answer) => {
        const selected = value === answer.value
        return (
          <button
            key={answer.value}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(answer.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-xl border font-medium transition-colors outline-none select-none",
              "focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
              "active:scale-[0.98] motion-reduce:active:scale-100",
              size === "lg"
                ? "min-h-12 px-2 text-base"
                : "min-h-10 px-1.5 text-sm",
              selected
                ? answer.active
                : "border-border bg-background text-foreground hover:bg-muted"
            )}
          >
            <answer.icon
              aria-hidden
              className={size === "lg" ? "size-5" : "size-4"}
            />
            <span className="truncate">
              {t(
                size === "lg"
                  ? `answer.${answer.key}`
                  : `answer.${answer.key}Short`
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
