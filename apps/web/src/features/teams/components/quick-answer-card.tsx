import { Link } from "@tanstack/react-router"
import { MapPin } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TeamSummary } from "@memberadmin/contracts"
import { formatDayLabel, formatTime } from "@/lib/format"
import { useAnswerTraining } from "../api"
import { AnswerButtons } from "./answer-buttons"

/**
 * "Will you be there?" for a team's next training, small enough for the home
 * page: the question people open the app to answer, without opening a team.
 */
export function QuickAnswerCard({ team }: { team: TeamSummary }) {
  const { t } = useTranslation("teams")
  const answer = useAnswerTraining(team.id)
  const session = team.nextSession
  if (!session) return null
  const start = new Date(session.startsAt)

  return (
    <section
      aria-label={team.name}
      className="flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-col gap-0.5">
        <Link
          to="/teams/$id"
          params={{ id: team.id }}
          className="font-medium underline-offset-4 hover:underline focus-visible:underline"
        >
          {team.name}
        </Link>
        <p className="text-lg font-semibold tracking-tight">
          {formatDayLabel(start, session.timezone)},{" "}
          {formatTime(start, session.timezone)}–
          {formatTime(new Date(session.endsAt), session.timezone)}
        </p>
        {session.locationName ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <MapPin aria-hidden className="size-4 shrink-0" />
            {session.locationName}
          </p>
        ) : null}
      </div>
      <AnswerButtons
        size="sm"
        value={session.myAvailability}
        label={t("answer.prompt")}
        onChange={(response) =>
          answer.mutate({ trainingId: session.id, response })
        }
      />
    </section>
  )
}

/** The same question inside another card (the team list): when, where, and the three buttons. */
export function NextAnswer({ team }: { team: TeamSummary }) {
  const { t } = useTranslation("teams")
  const answer = useAnswerTraining(team.id)
  const session = team.nextSession
  if (!session) return null
  const start = new Date(session.startsAt)
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <p className="text-sm">
        <span className="font-medium">
          {formatDayLabel(start, session.timezone)},{" "}
          {formatTime(start, session.timezone)}
        </span>
        {session.locationName ? (
          <span className="text-muted-foreground">
            {" "}
            · {session.locationName}
          </span>
        ) : null}
      </p>
      <AnswerButtons
        size="sm"
        value={session.myAvailability}
        label={t("answer.prompt")}
        onChange={(response) =>
          answer.mutate({ trainingId: session.id, response })
        }
      />
    </div>
  )
}
