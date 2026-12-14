import * as React from "react"
import { Link, useNavigate } from "@tanstack/react-router"
import {
  Archive,
  ArchiveRestore,
  CalendarRange,
  CopyPlus,
  MoreHorizontal,
  Plus,
  TriangleAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { PageHeader } from "@/components/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import {
  useSeasons,
  useTeamAdminMutations,
  useTeamList,
  useTeamMutations,
  type TeamSeasonView,
  type TeamSummary,
} from "@/features/teams/api"
import { academicYear } from "@/features/teams/lib"
import { fieldErrors, toastError } from "@/lib/errors"
import { formatDate, formatDayLabel, formatTime } from "@/lib/format"
import { useTenant } from "@/app/tenant"

/** Next academic year after the latest season, or the current one when there is none. */
function suggestSeason(seasons: TeamSeasonView[]) {
  const last = seasons[0]
  if (!last) return academicYear()
  const next = new Date(`${last.endsOn}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return academicYear(next)
}

function SeasonDialog({
  seasons,
  open,
  onOpenChange,
}: {
  seasons: TeamSeasonView[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-teams")
  const { createSeason } = useTeamAdminMutations()
  const suggestion = React.useMemo(() => suggestSeason(seasons), [seasons])
  const [name, setName] = React.useState(suggestion.name)
  const [startsOn, setStartsOn] = React.useState(suggestion.startsOn)
  const [endsOn, setEndsOn] = React.useState(suggestion.endsOn)
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            createSeason.mutate(
              { name: name.trim(), startsOn, endsOn },
              {
                onSuccess: () => {
                  toast.success(t("season.created", { name: name.trim() }))
                  onOpenChange(false)
                },
                onError: (error) => {
                  const server = fieldErrors(error)
                  if (Object.keys(server).length) setErrors(server)
                  else toastError(error)
                },
              }
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("season.newTitle")}</DialogTitle>
            <DialogDescription>{t("season.newHelp")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="season-name">{t("season.name")}</Label>
            <Input
              id="season-name"
              required
              maxLength={40}
              value={name}
              className="h-11 text-base"
              aria-invalid={!!errors.name}
              onChange={(event) => setName(event.target.value)}
            />
            {errors.name ? (
              <p className="text-sm text-destructive">{errors.name}</p>
            ) : null}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="season-start">{t("season.startsOn")}</Label>
              <Input
                id="season-start"
                type="date"
                required
                value={startsOn}
                className="h-11 text-base"
                onChange={(event) => setStartsOn(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="season-end">{t("season.endsOn")}</Label>
              <Input
                id="season-end"
                type="date"
                required
                min={startsOn}
                value={endsOn}
                className="h-11 text-base"
                aria-invalid={!!errors.endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            </div>
          </div>
          {errors.endsOn ? (
            <p className="-mt-2 text-sm text-destructive">{errors.endsOn}</p>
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
            <Button
              type="submit"
              className="h-11 sm:h-8"
              disabled={createSeason.isPending}
            >
              {t("season.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function NewTeamDialog({
  seasons,
  seasonId,
  open,
  onOpenChange,
}: {
  seasons: TeamSeasonView[]
  seasonId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-teams")
  const navigate = useNavigate()
  const { createTeam } = useTeamAdminMutations()
  const [name, setName] = React.useState("")
  const [season, setSeason] = React.useState(seasonId)
  const [trainers, setTrainers] = React.useState<
    Array<{ id: string; name: string }>
  >([])
  const [picking, setPicking] = React.useState(false)
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              createTeam.mutate(
                {
                  seasonId: season,
                  name: name.trim(),
                  trainerIds: trainers.map((x) => x.id),
                },
                {
                  onSuccess: (team) => {
                    toast.success(t("new.created", { name: team.name }))
                    onOpenChange(false)
                    void navigate({ to: "/teams/$id", params: { id: team.id } })
                  },
                  onError: (error) => {
                    const server = fieldErrors(error)
                    if (Object.keys(server).length) setErrors(server)
                    else toastError(error)
                  },
                }
              )
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("new.title")}</DialogTitle>
              <DialogDescription>{t("new.help")}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="team-new-name">{t("new.name")}</Label>
              <Input
                id="team-new-name"
                autoFocus
                required
                maxLength={100}
                value={name}
                placeholder={t("new.namePlaceholder")}
                className="h-11 text-base"
                aria-invalid={!!errors.name}
                onChange={(event) => setName(event.target.value)}
              />
              {errors.name ? (
                <p className="text-sm text-destructive">{errors.name}</p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="team-new-season">{t("new.season")}</Label>
              <NativeSelect
                id="team-new-season"
                value={season}
                className="h-11 text-base"
                onChange={(event) => setSeason(event.target.value)}
              >
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <Label>{t("new.trainers")}</Label>
              {trainers.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {trainers.map((trainer) => (
                    <li key={trainer.id}>
                      <Badge
                        variant="secondary"
                        className="h-8 gap-1 pr-1 pl-2.5 text-sm"
                      >
                        {trainer.name}
                        <button
                          type="button"
                          aria-label={t("new.removeTrainer", {
                            name: trainer.name,
                          })}
                          className="flex size-6 items-center justify-center rounded-full hover:bg-foreground/10"
                          onClick={() =>
                            setTrainers((list) =>
                              list.filter((x) => x.id !== trainer.id)
                            )
                          }
                        >
                          <X aria-hidden className="size-3.5" />
                        </button>
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="h-11 w-fit"
                onClick={() => setPicking(true)}
              >
                <UserPlus aria-hidden /> {t("new.addTrainer")}
              </Button>
              <p className="text-sm text-muted-foreground">
                {t("new.trainersHelp")}
              </p>
            </div>
            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:h-8"
                onClick={() => onOpenChange(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                className="h-11 sm:h-8"
                disabled={createTeam.isPending || !name.trim()}
              >
                {t("new.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <MemberPickerDialog
        open={picking}
        onOpenChange={setPicking}
        title={t("new.addTrainer")}
        existing={new Set(trainers.map((x) => x.id))}
        onPick={(member) => {
          setTrainers((list) => [
            ...list,
            { id: member.id, name: `${member.firstName} ${member.lastName}` },
          ])
          setPicking(false)
        }}
      />
    </>
  )
}

function RolloverDialog({
  team,
  seasons,
  open,
  onOpenChange,
}: {
  team: TeamSummary
  seasons: TeamSeasonView[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("admin-teams")
  const { rollover } = useTeamAdminMutations()
  const targets = seasons.filter((s) => s.id !== team.season.id)
  const [target, setTarget] = React.useState(targets[0]?.id ?? "")
  const [keepRoster, setKeepRoster] = React.useState(true)
  const [keepStaff, setKeepStaff] = React.useState(true)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            rollover.mutate(
              { teamId: team.id, seasonId: target, keepRoster, keepStaff },
              {
                onSuccess: (result) => {
                  toast.success(
                    t("rollover.done", {
                      copied: result.copied,
                      skipped: result.skipped,
                    })
                  )
                  onOpenChange(false)
                },
              }
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("rollover.title", { name: team.name })}
            </DialogTitle>
            <DialogDescription>{t("rollover.help")}</DialogDescription>
          </DialogHeader>
          {targets.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
              {t("rollover.noSeason")}
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="roll-target">{t("rollover.to")}</Label>
                <NativeSelect
                  id="roll-target"
                  value={target}
                  className="h-11 text-base"
                  onChange={(event) => setTarget(event.target.value)}
                >
                  {targets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <Label
                  htmlFor="roll-roster"
                  className="flex flex-col items-start gap-0.5"
                >
                  {t("rollover.roster", { count: team.rosterCount })}
                  <span className="text-sm font-normal text-muted-foreground">
                    {t("rollover.rosterHelp")}
                  </span>
                </Label>
                <Switch
                  id="roll-roster"
                  checked={keepRoster}
                  onCheckedChange={setKeepRoster}
                />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <Label
                  htmlFor="roll-staff"
                  className="flex flex-col items-start gap-0.5"
                >
                  {t("rollover.staff", { count: team.staff.length })}
                </Label>
                <Switch
                  id="roll-staff"
                  checked={keepStaff}
                  onCheckedChange={setKeepStaff}
                />
              </div>
            </>
          )}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 sm:h-8"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              className="h-11 sm:h-8"
              disabled={rollover.isPending || !target || targets.length === 0}
            >
              {t("rollover.confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TeamRow({
  team,
  onRollover,
}: {
  team: TeamSummary
  onRollover: () => void
}) {
  const { t } = useTranslation("admin-teams")
  const mutations = useTeamMutations(team.id)
  const [archiving, setArchiving] = React.useState(false)
  const trainers = team.staff.filter((s) => s.role === "TRAINER")
  const next = team.nextSession

  return (
    <li className="flex items-start gap-3 rounded-xl border bg-card p-3 sm:p-4">
      <span
        aria-hidden
        className="mt-1.5 size-3 shrink-0 rounded-full bg-[var(--brand-ink)]"
        style={team.color ? { backgroundColor: team.color } : undefined}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            to="/teams/$id"
            params={{ id: team.id }}
            className="font-heading text-base font-semibold underline-offset-4 hover:underline focus-visible:underline"
          >
            {team.name}
          </Link>
          {team.archived ? (
            <Badge variant="outline">{t("row.archived")}</Badge>
          ) : null}
          {team.warnings.includes("NO_TRAINER") ? (
            <Badge
              variant="outline"
              className="border-amber-500/50 text-amber-700 dark:text-amber-300"
            >
              <TriangleAlert aria-hidden /> {t("row.noTrainer")}
            </Badge>
          ) : null}
          {team.warnings.includes("EMPTY_ROSTER") ? (
            <Badge
              variant="outline"
              className="border-amber-500/50 text-amber-700 dark:text-amber-300"
            >
              <TriangleAlert aria-hidden /> {t("row.emptyRoster")}
            </Badge>
          ) : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {trainers.length > 0
            ? trainers.map((x) => x.displayName).join(", ")
            : t("row.noTrainerName")}
          {" · "}
          {t("row.players", { count: team.rosterCount })}
        </p>
        <p className="text-sm text-muted-foreground">
          {next
            ? t("row.next", {
                when: `${formatDayLabel(new Date(next.startsAt), next.timezone)} ${formatTime(new Date(next.startsAt), next.timezone)}`,
              })
            : t("row.nothingPlanned")}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-10"
              aria-label={t("row.menu", { name: team.name })}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onRollover}>
            <CopyPlus /> {t("row.rollover")}
          </DropdownMenuItem>
          {team.archived ? (
            <DropdownMenuItem
              onClick={() =>
                mutations.restore.mutate(undefined, {
                  onSuccess: () => toast.success(t("row.restored")),
                })
              }
            >
              <ArchiveRestore /> {t("row.restore")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setArchiving(true)}
            >
              <Archive /> {t("row.archive")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        title={t("row.archiveTitle", { name: team.name })}
        description={t("row.archiveBody")}
        confirmLabel={t("row.archive")}
        pending={mutations.archive.isPending}
        onConfirm={() =>
          mutations.archive.mutate(undefined, {
            onSuccess: () => {
              setArchiving(false)
              toast.success(t("row.archivedToast"))
            },
          })
        }
      />
    </li>
  )
}

export function AdminTeamsPage() {
  const { t } = useTranslation("admin-teams")
  const seasons = useSeasons()
  const [chosen, setChosen] = React.useState<string | undefined>()
  const [newSeason, setNewSeason] = React.useState(false)
  const [newTeam, setNewTeam] = React.useState(false)
  const [rolling, setRolling] = React.useState<TeamSummary | null>(null)
  const { createSeason } = useTeamAdminMutations()
  const { timezone } = useTenant()

  const list = seasons.data ?? []
  const current =
    list.find((s) => s.id === chosen) ??
    list.find((s) => s.isCurrent) ??
    list[0]
  const teams = useTeamList(current?.id, !!current)
  const attention = (teams.data ?? []).filter(
    (x) => !x.archived && x.warnings.length > 0
  )

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          current ? (
            <>
              <Button
                variant="outline"
                className="h-11 sm:h-8"
                onClick={() => setNewSeason(true)}
              >
                <CalendarRange aria-hidden /> {t("season.new")}
              </Button>
              <Button className="h-11 sm:h-8" onClick={() => setNewTeam(true)}>
                <Plus aria-hidden /> {t("new.button")}
              </Button>
            </>
          ) : undefined
        }
      />

      {seasons.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : seasons.isError ? (
        <ErrorState
          error={seasons.error}
          onRetry={() => void seasons.refetch()}
        />
      ) : !current ? (
        <EmptyState
          icon={CalendarRange}
          title={t("start.title")}
          description={t("start.body")}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                className="h-11"
                disabled={createSeason.isPending}
                onClick={() => {
                  const year = academicYear()
                  createSeason.mutate(year, {
                    onSuccess: () =>
                      toast.success(t("season.created", { name: year.name })),
                  })
                }}
              >
                {t("start.create", { name: academicYear().name })}
              </Button>
              <Button
                variant="outline"
                className="h-11"
                onClick={() => setNewSeason(true)}
              >
                {t("start.custom")}
              </Button>
            </div>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <NativeSelect
              aria-label={t("season.pick")}
              value={current.id}
              className="h-11 w-44 text-base md:h-9 md:text-sm"
              onChange={(event) => setChosen(event.target.value)}
            >
              {list.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.isCurrent ? ` · ${t("season.current")}` : ""}
                </option>
              ))}
            </NativeSelect>
            <p className="text-sm text-muted-foreground">
              {formatDate(new Date(`${current.startsOn}T12:00:00Z`), timezone)}{" "}
              – {formatDate(new Date(`${current.endsOn}T12:00:00Z`), timezone)}
            </p>
          </div>

          {attention.length > 0 ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-sm"
            >
              <TriangleAlert
                aria-hidden
                className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
              />
              {t("attention", { count: attention.length })}
            </p>
          ) : null}

          {teams.isPending ? (
            <Skeleton className="h-48 w-full" />
          ) : teams.isError ? (
            <ErrorState
              error={teams.error}
              onRetry={() => void teams.refetch()}
            />
          ) : teams.data.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t("empty.title")}
              description={t("empty.body")}
              action={
                <Button className="h-11" onClick={() => setNewTeam(true)}>
                  <Plus aria-hidden /> {t("new.button")}
                </Button>
              }
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {teams.data.map((team) => (
                <TeamRow
                  key={team.id}
                  team={team}
                  onRollover={() => setRolling(team)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {newSeason ? (
        <SeasonDialog
          seasons={list}
          open
          onOpenChange={(open) => !open && setNewSeason(false)}
        />
      ) : null}
      {newTeam && current ? (
        <NewTeamDialog
          seasons={list}
          seasonId={current.id}
          open
          onOpenChange={(open) => !open && setNewTeam(false)}
        />
      ) : null}
      {rolling ? (
        <RolloverDialog
          key={rolling.id}
          team={rolling}
          seasons={list}
          open
          onOpenChange={(open) => !open && setRolling(null)}
        />
      ) : null}
    </div>
  )
}
