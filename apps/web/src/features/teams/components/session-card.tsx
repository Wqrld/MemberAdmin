import * as React from "react"
import { Link } from "@tanstack/react-router"
import {
  ClipboardCheck,
  MapPin,
  MoreHorizontal,
  Pencil,
  Ban,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  useAnswerTraining,
  type Availability,
  type TeamTrainingView,
} from "../api"
import { attendanceOpen, trainingDate, whenText } from "../lib"
import { AnswerButtons } from "./answer-buttons"
import { AvailabilityBar } from "./availability-bar"
import { DateTab } from "./date-tab"

export interface SessionPerms {
  canManage: boolean
  canTakeAttendance: boolean
  /** On the roster or staff: may answer. A board member looking in may not. */
  canAnswer: boolean
}

function KindBadge({ kind }: { kind: TeamTrainingView["kind"] }) {
  const { t } = useTranslation("teams")
  return kind === "TRAINING" ? null : (
    <Badge variant="secondary">{t(`kind.${kind}`)}</Badge>
  )
}

function SessionMenu({
  onEdit,
  onCancel,
}: {
  onEdit: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation("teams")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            aria-label={t("session.menu")}
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil />
          {t("session.edit")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onCancel}>
          <Ban />
          {t("session.cancel")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The answer control plus the optional "why not" note that appears after No / Maybe. */
export function AnswerBlock({
  teamId,
  training,
  size,
}: {
  teamId: string
  training: TeamTrainingView
  size: "lg" | "sm"
}) {
  const { t } = useTranslation("teams")
  const answer = useAnswerTraining(teamId)
  const [note, setNote] = React.useState("")
  const value = training.myAvailability

  const choose = (next: Availability) => {
    setNote("")
    answer.mutate({ trainingId: training.id, response: next })
  }
  const saveNote = () => {
    const comment = note.trim()
    if (comment && value && value !== "YES")
      answer.mutate({ trainingId: training.id, response: value, comment })
  }

  return (
    <div className="flex flex-col gap-2">
      <AnswerButtons
        value={value}
        onChange={choose}
        size={size}
        label={t("answer.prompt")}
      />
      {value && value !== "YES" && size === "lg" ? (
        <Input
          value={note}
          maxLength={300}
          onChange={(event) => setNote(event.target.value)}
          onBlur={saveNote}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              saveNote()
              event.currentTarget.blur()
            }
          }}
          placeholder={t("answer.notePlaceholder")}
          aria-label={t("answer.noteLabel")}
          className="h-11 text-base"
        />
      ) : null}
    </div>
  )
}

/**
 * The next training, made big. It carries what a player does (answer) and what
 * a trainer does (see who is coming, take attendance) without leaving the card.
 */
export function NextSessionCard({
  teamId,
  training,
  perms,
  onEdit,
  onCancel,
  teamName,
}: {
  teamId: string
  training: TeamTrainingView
  perms: SessionPerms
  onEdit: () => void
  onCancel: () => void
  teamName?: string
}) {
  const { t } = useTranslation("teams")
  const start = trainingDate(training)
  const open = attendanceOpen(training)

  return (
    <section
      aria-label={t("next.label")}
      className="flex flex-col gap-4 rounded-2xl border bg-card p-4 shadow-xs sm:p-5"
    >
      <div className="flex items-start gap-3 sm:gap-4">
        <DateTab
          date={start}
          timezone={training.timezone}
          className="h-16 w-14"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="font-heading text-xl font-semibold tracking-tight text-balance">
              {whenText(training)}
            </h2>
            <KindBadge kind={training.kind} />
          </div>
          {teamName ? <p className="text-sm font-medium">{teamName}</p> : null}
          {training.locationName ? (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <MapPin aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 truncate">{training.locationName}</span>
            </p>
          ) : null}
          {training.description ? (
            <p className="text-sm text-pretty text-muted-foreground">
              {training.description}
            </p>
          ) : null}
        </div>
        {perms.canManage ? (
          <SessionMenu onEdit={onEdit} onCancel={onCancel} />
        ) : null}
      </div>

      {perms.canAnswer ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{t("answer.prompt")}</p>
          <AnswerBlock teamId={teamId} training={training} size="lg" />
        </div>
      ) : null}

      {perms.canTakeAttendance ? (
        <div className="flex flex-col gap-3 border-t pt-4">
          <AvailabilityBar availability={training.availability} />
          <Link
            to="/teams/$id/trainings/$trainingId"
            params={{ id: teamId, trainingId: training.id }}
            className={buttonVariants({
              variant: open ? "default" : "outline",
              className: "h-12 w-full text-base sm:w-fit",
            })}
          >
            <ClipboardCheck aria-hidden className="size-5" />
            {t("attendance.take")}
          </Link>
        </div>
      ) : null}
    </section>
  )
}

/** A training in a list. Answerable in place, so the whole season can be answered in one sitting. */
export function SessionRow({
  teamId,
  training,
  perms,
  past,
  onEdit,
  onCancel,
}: {
  teamId: string
  training: TeamTrainingView
  perms: SessionPerms
  past?: boolean
  onEdit: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation("teams")
  const cancelled = training.status === "CANCELLED"
  const start = trainingDate(training)
  const { present, absent, excused } = training.attendance
  const marked = present + absent + excused

  return (
    <article
      className={cn(
        "flex flex-col gap-3 rounded-xl border bg-card p-3 sm:p-4",
        cancelled && "bg-muted/40"
      )}
    >
      <div className="flex items-start gap-3">
        <DateTab
          date={start}
          timezone={training.timezone}
          cancelled={cancelled}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cn("font-medium", cancelled && "line-through")}>
              {whenText(training)}
            </span>
            {cancelled ? (
              <Badge variant="destructive">{t("session.cancelled")}</Badge>
            ) : null}
            <KindBadge kind={training.kind} />
          </div>
          <p className="truncate text-sm text-muted-foreground">
            {cancelled && training.cancellationReason
              ? training.cancellationReason
              : training.locationName}
          </p>
          {perms.canTakeAttendance && !cancelled ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {past
                ? marked > 0
                  ? t("session.attendanceSummary", { present, absent, excused })
                  : t("session.notTaken")
                : t("availability.short", {
                    yes: training.availability.yes,
                    no: training.availability.no,
                    unanswered: training.availability.unanswered,
                  })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {perms.canTakeAttendance &&
          !cancelled &&
          (past || attendanceOpen(training)) ? (
            <Link
              to="/teams/$id/trainings/$trainingId"
              params={{ id: teamId, trainingId: training.id }}
              aria-label={t("attendance.take")}
              className={buttonVariants({
                variant: "outline",
                size: "icon",
                className: "size-10",
              })}
            >
              <ClipboardCheck />
            </Link>
          ) : null}
          {perms.canManage && !cancelled && !past ? (
            <SessionMenu onEdit={onEdit} onCancel={onCancel} />
          ) : null}
        </div>
      </div>
      {perms.canAnswer && !cancelled && !past ? (
        <AnswerBlock teamId={teamId} training={training} size="sm" />
      ) : null}
    </article>
  )
}

export function CancelledNotice({ training }: { training: TeamTrainingView }) {
  const { t } = useTranslation("teams")
  return (
    <Alert variant="destructive">
      <Ban />
      <AlertTitle>{t("session.cancelledTitle")}</AlertTitle>
      {training.cancellationReason ? (
        <AlertDescription>{training.cancellationReason}</AlertDescription>
      ) : null}
    </Alert>
  )
}
