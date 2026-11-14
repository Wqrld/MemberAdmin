import { useTranslation } from "react-i18next"
import type { TeamTrainingView } from "../api"
import { ANSWERS } from "../lib"

/**
 * Who is coming, as a proportional bar plus words. The words carry the
 * meaning; the bar is for a glance from across the pitch.
 */
export function AvailabilityBar({
  availability,
}: {
  availability: TeamTrainingView["availability"]
}) {
  const { t } = useTranslation("teams")
  const { yes, maybe, no, unanswered } = availability
  const total = yes + maybe + no + unanswered
  const parts = [
    { n: yes, dot: ANSWERS[0]!.dot },
    { n: maybe, dot: ANSWERS[1]!.dot },
    { n: no, dot: ANSWERS[2]!.dot },
    { n: unanswered, dot: "bg-muted-foreground/25" },
  ]
  return (
    <div className="flex flex-col gap-1.5">
      {total > 0 ? (
        <div
          aria-hidden
          className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          {parts.map((part, index) =>
            part.n > 0 ? (
              <span
                key={index}
                className={part.dot}
                style={{ width: `${(part.n / total) * 100}%` }}
              />
            ) : null
          )}
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground tabular-nums">
        {t("availability.summary", { yes, maybe, no, unanswered })}
      </p>
    </div>
  )
}
