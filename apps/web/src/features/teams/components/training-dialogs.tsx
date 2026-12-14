import * as React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type { TeamEventKind } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { dateToZoned, zonedToDate } from "@/features/admin-activities/lib"
import { fieldErrors, toastError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { whenText } from "../lib"
import { useTeamMutations, type TeamTrainingView } from "../api"

const KINDS: TeamEventKind[] = ["TRAINING", "MATCH", "OTHER"]
const DURATIONS = [45, 60, 75, 90, 105, 120, 150, 180]
const WEEK = 7 * 24 * 3_600_000

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Schedule one training or match, or a weekly series; or change a single one. */
export function TrainingDialog({
  teamId,
  training,
  seasonEnd,
  open,
  onOpenChange,
}: {
  teamId: string
  /** Set to edit that training; omit to schedule new ones. */
  training?: TeamTrainingView | null
  seasonEnd?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("teams")
  const tenant = useTenant()
  const timezone = training?.timezone ?? tenant.timezone ?? "Europe/Amsterdam"
  const { createTraining, updateTraining } = useTeamMutations(teamId)
  const editing = !!training

  const [initial] = React.useState(() => {
    if (training) {
      const local = dateToZoned(new Date(training.startsAt), timezone)
      return {
        kind: training.kind,
        date: local.slice(0, 10),
        time: local.slice(11, 16),
        duration: Math.round(
          (new Date(training.endsAt).getTime() -
            new Date(training.startsAt).getTime()) /
            60_000
        ),
        location: training.locationName ?? "",
        notes: training.description ?? "",
      }
    }
    const tomorrow = dateToZoned(
      new Date(Date.now() + 24 * 3_600_000),
      timezone
    )
    return {
      kind: "TRAINING" as TeamEventKind,
      date: tomorrow.slice(0, 10),
      time: "20:00",
      duration: 90,
      location: "",
      notes: "",
    }
  })

  const [kind, setKind] = React.useState<TeamEventKind>(initial.kind)
  const [date, setDate] = React.useState(initial.date)
  const [time, setTime] = React.useState(initial.time)
  const [duration, setDuration] = React.useState(initial.duration)
  const [location, setLocation] = React.useState(initial.location)
  const [notes, setNotes] = React.useState(initial.notes)
  const [repeat, setRepeat] = React.useState(false)
  const [until, setUntil] = React.useState(
    seasonEnd && seasonEnd > initial.date
      ? seasonEnd
      : addDays(initial.date, 7 * 12)
  )
  const [notify, setNotify] = React.useState(true)
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  const durations = DURATIONS.includes(duration)
    ? DURATIONS
    : [...DURATIONS, duration].sort((a, b) => a - b)
  const startsAt = zonedToDate(`${date}T${time}`, timezone)
  const weeks =
    repeat && date && until >= date
      ? Math.floor(
          ((zonedToDate(`${until}T23:59`, timezone)?.getTime() ?? 0) -
            (startsAt?.getTime() ?? 0)) /
            WEEK
        ) + 1
      : 1
  const changedWhenOrWhere =
    editing &&
    (date !== initial.date ||
      time !== initial.time ||
      duration !== initial.duration ||
      location.trim() !== initial.location)
  const pending = createTraining.isPending || updateTraining.isPending

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!startsAt) return setErrors({ startsAt: t("training.errors.when") })
    const onError = (error: unknown) => {
      const server = fieldErrors(error)
      if (Object.keys(server).length) setErrors(server)
      else toastError(error)
    }
    if (training) {
      updateTraining.mutate(
        {
          trainingId: training.id,
          body: {
            startsAt: startsAt.toISOString(),
            durationMinutes: duration,
            locationName: location.trim() || null,
            description: notes.trim() || null,
            notify: changedWhenOrWhere ? notify : false,
          },
        },
        {
          onSuccess: () => {
            toast.success(t("training.saved"))
            onOpenChange(false)
          },
          onError,
        }
      )
      return
    }
    createTraining.mutate(
      {
        kind,
        startsAt: startsAt.toISOString(),
        durationMinutes: duration,
        locationName: location.trim() || null,
        description: notes.trim() || null,
        timezone,
        repeatWeekly: repeat,
        until: repeat
          ? (zonedToDate(`${until}T23:59`, timezone)?.toISOString() ?? null)
          : null,
      },
      {
        onSuccess: (result) => {
          toast.success(t("training.created", { count: result.created }))
          onOpenChange(false)
        },
        onError,
      }
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {editing ? t("training.editTitle") : t("training.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {editing && training ? whenText(training) : t("training.newHelp")}
            </DialogDescription>
          </DialogHeader>

          {!editing ? (
            <div
              role="group"
              aria-label={t("training.kind")}
              className="grid grid-cols-3 gap-2"
            >
              {KINDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  onClick={() => setKind(value)}
                  className={cn(
                    "min-h-11 rounded-lg border text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    kind === value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background hover:bg-muted"
                  )}
                >
                  {t(`kind.${value}`)}
                </button>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-date">{t("training.date")}</Label>
              <Input
                id="tr-date"
                type="date"
                required
                value={date}
                className="h-11 text-base"
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-time">{t("training.time")}</Label>
              <Input
                id="tr-time"
                type="time"
                required
                step={300}
                value={time}
                className="h-11 text-base"
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
          </div>
          {errors.startsAt ? (
            <p className="-mt-2 text-sm text-destructive">{errors.startsAt}</p>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-duration">{t("training.duration")}</Label>
              <NativeSelect
                id="tr-duration"
                value={duration}
                className="h-11 text-base"
                onChange={(event) => setDuration(Number(event.target.value))}
              >
                {durations.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {t("training.minutes", { count: minutes })}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tr-location">{t("training.location")}</Label>
              <Input
                id="tr-location"
                maxLength={200}
                value={location}
                className="h-11 text-base"
                placeholder={t("training.locationPlaceholder")}
                onChange={(event) => setLocation(event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tr-notes">{t("training.notes")}</Label>
            <Textarea
              id="tr-notes"
              rows={2}
              maxLength={2000}
              value={notes}
              placeholder={t("training.notesPlaceholder")}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>

          {!editing ? (
            <div className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="tr-repeat" className="text-base">
                  {t("training.repeat")}
                </Label>
                <Switch
                  id="tr-repeat"
                  checked={repeat}
                  onCheckedChange={setRepeat}
                />
              </div>
              {repeat ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="tr-until">{t("training.until")}</Label>
                  <Input
                    id="tr-until"
                    type="date"
                    required
                    min={date}
                    value={until}
                    className="h-11 text-base"
                    onChange={(event) => setUntil(event.target.value)}
                  />
                  {errors.until ? (
                    <p className="text-sm text-destructive">{errors.until}</p>
                  ) : null}
                  <p className="text-sm text-muted-foreground">
                    {t("training.repeatSummary", { count: Math.max(1, weeks) })}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {changedWhenOrWhere ? (
            <label className="flex items-start gap-2.5 text-sm">
              <Checkbox
                checked={notify}
                onCheckedChange={(value) => setNotify(value === true)}
                className="mt-0.5"
              />
              <span>{t("training.notify")}</span>
            </label>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-8"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" className="h-11 sm:h-8" disabled={pending}>
              {editing
                ? t("common.save")
                : repeat
                  ? t("training.scheduleMany", { count: Math.max(1, weeks) })
                  : t("training.schedule")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Cancel one training; says out loud who gets an email. */
export function CancelTrainingDialog({
  teamId,
  training,
  recipients,
  open,
  onOpenChange,
}: {
  teamId: string
  training: TeamTrainingView
  recipients: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("teams")
  const { cancelTraining } = useTeamMutations(teamId)
  const [reason, setReason] = React.useState("")
  const [notify, setNotify] = React.useState(true)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            cancelTraining.mutate(
              {
                trainingId: training.id,
                notify,
                ...(reason.trim() ? { reason: reason.trim() } : {}),
              },
              {
                onSuccess: () => {
                  toast.success(t("cancelDialog.done"))
                  onOpenChange(false)
                },
              }
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("cancelDialog.title")}</DialogTitle>
            <DialogDescription>{whenText(training)}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="cancel-reason">{t("cancelDialog.reason")}</Label>
            <Input
              id="cancel-reason"
              autoFocus
              maxLength={500}
              value={reason}
              className="h-11 text-base"
              placeholder={t("cancelDialog.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <label className="flex items-start gap-2.5 text-sm">
            <Checkbox
              checked={notify}
              onCheckedChange={(value) => setNotify(value === true)}
              className="mt-0.5"
            />
            <span>{t("cancelDialog.notify", { count: recipients })}</span>
          </label>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-8"
              onClick={() => onOpenChange(false)}
            >
              {t("cancelDialog.keep")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="h-11 sm:h-8"
              disabled={cancelTraining.isPending}
            >
              {t("cancelDialog.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
