import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarPlus,
  ChevronDown,
  MoreHorizontal,
  Pencil,
  TriangleAlert,
  Users,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  useTeam,
  useTeamMutations,
  useTrainings,
  type TeamDetail,
  type TeamTrainingView,
} from "../api"
import {
  CancelTrainingDialog,
  TrainingDialog,
} from "../components/training-dialogs"
import {
  NextSessionCard,
  SessionRow,
  type SessionPerms,
} from "../components/session-card"
import { RosterPanel } from "../components/roster-panel"
import { SeasonPanel } from "../components/season-panel"

function EditTeamDialog({
  team,
  open,
  onOpenChange,
}: {
  team: TeamDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("teams")
  const { update } = useTeamMutations(team.id)
  const [name, setName] = React.useState(team.name)
  const [description, setDescription] = React.useState(team.description ?? "")
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            update.mutate(
              { name: name.trim(), description: description.trim() || null },
              {
                onSuccess: () => {
                  toast.success(t("edit.saved"))
                  onOpenChange(false)
                },
              }
            )
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("edit.title")}</DialogTitle>
            <DialogDescription>{t("edit.help")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-name">{t("edit.name")}</Label>
            <Input
              id="team-name"
              required
              maxLength={100}
              value={name}
              className="h-11 text-base"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-desc">{t("edit.description")}</Label>
            <Textarea
              id="team-desc"
              rows={3}
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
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
              disabled={update.isPending || !name.trim()}
            >
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function TrainingsPanel({ team }: { team: TeamDetail }) {
  const { t } = useTranslation("teams")
  const upcoming = useTrainings(team.id, "upcoming")
  const [showPast, setShowPast] = React.useState(false)
  const past = useTrainings(team.id, "past", showPast)
  const [showAll, setShowAll] = React.useState(false)
  const [scheduling, setScheduling] = React.useState(false)
  const [editing, setEditing] = React.useState<TeamTrainingView | null>(null)
  const [cancelling, setCancelling] = React.useState<TeamTrainingView | null>(
    null
  )

  const perms: SessionPerms = {
    canManage: team.access.canManage,
    canTakeAttendance: team.access.canTakeAttendance,
    canAnswer: team.myRole !== null,
  }

  if (upcoming.isPending) return <Skeleton className="h-72 w-full" />
  if (upcoming.isError)
    return (
      <ErrorState
        error={upcoming.error}
        onRetry={() => void upcoming.refetch()}
      />
    )

  const all = upcoming.data
  const next = all.find((training) => training.status !== "CANCELLED")
  const later = all.filter((training) => training !== next)
  const visibleLater = showAll ? later : later.slice(0, 5)
  const archived = team.archived

  return (
    <div className="flex flex-col gap-6">
      {all.length === 0 ? (
        <EmptyState
          icon={CalendarPlus}
          title={t("trainings.emptyTitle")}
          description={
            perms.canManage && !archived
              ? t("trainings.emptyBodyManage")
              : t("trainings.emptyBody")
          }
          action={
            perms.canManage && !archived ? (
              <Button className="h-11" onClick={() => setScheduling(true)}>
                <CalendarPlus aria-hidden /> {t("trainings.schedule")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {next ? (
            <NextSessionCard
              teamId={team.id}
              training={next}
              perms={perms}
              onEdit={() => setEditing(next)}
              onCancel={() => setCancelling(next)}
            />
          ) : null}
          {later.length > 0 ? (
            <section className="flex flex-col gap-2" aria-labelledby="later-h">
              <h2 id="later-h" className="font-heading text-base font-semibold">
                {t("trainings.later")}
              </h2>
              <ul className="flex flex-col gap-2">
                {visibleLater.map((training) => (
                  <li key={training.id}>
                    <SessionRow
                      teamId={team.id}
                      training={training}
                      perms={perms}
                      onEdit={() => setEditing(training)}
                      onCancel={() => setCancelling(training)}
                    />
                  </li>
                ))}
              </ul>
              {later.length > 5 && !showAll ? (
                <Button
                  variant="ghost"
                  className="h-11 w-fit"
                  onClick={() => setShowAll(true)}
                >
                  {t("trainings.showAll", { count: later.length })}
                </Button>
              ) : null}
            </section>
          ) : null}
        </>
      )}

      {perms.canManage && !archived && all.length > 0 ? (
        <Button
          variant="outline"
          className="h-11 w-fit"
          onClick={() => setScheduling(true)}
        >
          <CalendarPlus aria-hidden /> {t("trainings.schedule")}
        </Button>
      ) : null}

      <section className="flex flex-col gap-2" aria-labelledby="past-h">
        <h2 id="past-h" className="font-heading text-base font-semibold">
          <button
            type="button"
            aria-expanded={showPast}
            className="inline-flex items-center gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => setShowPast((v) => !v)}
          >
            {t("trainings.past")}
            <ChevronDown
              aria-hidden
              className={cn(
                "size-4 transition-transform motion-reduce:transition-none",
                showPast && "rotate-180"
              )}
            />
          </button>
        </h2>
        {showPast ? (
          past.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : past.isError ? (
            <ErrorState
              error={past.error}
              onRetry={() => void past.refetch()}
            />
          ) : past.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("trainings.noPast")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {past.data.map((training) => (
                <li key={training.id}>
                  <SessionRow
                    teamId={team.id}
                    training={training}
                    perms={perms}
                    past
                    onEdit={() => undefined}
                    onCancel={() => undefined}
                  />
                </li>
              ))}
            </ul>
          )
        ) : null}
      </section>

      {scheduling ? (
        <TrainingDialog
          key="new"
          teamId={team.id}
          open
          onOpenChange={(open) => !open && setScheduling(false)}
        />
      ) : null}
      {editing ? (
        <TrainingDialog
          key={editing.id}
          teamId={team.id}
          training={editing}
          open
          onOpenChange={(open) => !open && setEditing(null)}
        />
      ) : null}
      {cancelling ? (
        <CancelTrainingDialog
          key={cancelling.id}
          teamId={team.id}
          training={cancelling}
          recipients={team.roster.length}
          open
          onOpenChange={(open) => !open && setCancelling(null)}
        />
      ) : null}
    </div>
  )
}

export function TeamPage() {
  const { t } = useTranslation("teams")
  const { id } = useParams({ strict: false }) as { id: string }
  const team = useTeam(id)
  const mutations = useTeamMutations(id)
  const [editing, setEditing] = React.useState(false)
  const [archiving, setArchiving] = React.useState(false)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <Link
        to="/teams"
        className="inline-flex min-h-10 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("back")}
      </Link>

      {team.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : team.isError ? (
        <ErrorState error={team.error} onRetry={() => void team.refetch()} />
      ) : (
        (() => {
          const data = team.data
          const staffView = data.access.canTakeAttendance
          return (
            <>
              <header className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1.5">
                  <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance">
                    {data.name}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{data.season.name}</Badge>
                    {data.myRole ? (
                      <Badge variant="secondary">
                        {t(`role.${data.myRole}`)}
                      </Badge>
                    ) : null}
                    {data.archived ? (
                      <Badge variant="destructive">{t("archived")}</Badge>
                    ) : null}
                  </div>
                  {data.description ? (
                    <p className="text-pretty text-muted-foreground">
                      {data.description}
                    </p>
                  ) : null}
                </div>
                {data.access.canManage ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-10"
                          aria-label={t("menu")}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setEditing(true)}>
                        <Pencil /> {t("edit.title")}
                      </DropdownMenuItem>
                      {data.access.canAdminister ? (
                        data.archived ? (
                          <DropdownMenuItem
                            onClick={() =>
                              mutations.restore.mutate(undefined, {
                                onSuccess: () => toast.success(t("restored")),
                              })
                            }
                          >
                            <ArchiveRestore /> {t("restore")}
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setArchiving(true)}
                          >
                            <Archive /> {t("archive")}
                          </DropdownMenuItem>
                        )
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </header>

              {data.access.canManage &&
              !data.archived &&
              data.warnings.length > 0 ? (
                <Alert>
                  <TriangleAlert />
                  <AlertTitle>{t("warnings.title")}</AlertTitle>
                  <AlertDescription>
                    {data.warnings.map((w) => t(`warnings.${w}`)).join(" ")}
                  </AlertDescription>
                </Alert>
              ) : null}

              <Tabs defaultValue="trainings">
                <TabsList
                  variant="line"
                  className="w-full justify-start overflow-x-auto"
                >
                  <TabsTrigger
                    value="trainings"
                    className="h-10 flex-none px-3"
                  >
                    {t("tabs.trainings")}
                  </TabsTrigger>
                  <TabsTrigger value="team" className="h-10 flex-none px-3">
                    <Users aria-hidden />{" "}
                    {t("tabs.team", { count: data.rosterCount })}
                  </TabsTrigger>
                  {staffView ? (
                    <TabsTrigger value="season" className="h-10 flex-none px-3">
                      {t("tabs.season")}
                    </TabsTrigger>
                  ) : null}
                </TabsList>
                <TabsContent value="trainings" className="pt-4">
                  <TrainingsPanel team={data} />
                </TabsContent>
                <TabsContent value="team" className="pt-4">
                  <RosterPanel team={data} />
                </TabsContent>
                {staffView ? (
                  <TabsContent value="season" className="pt-4">
                    <SeasonPanel team={data} />
                  </TabsContent>
                ) : null}
              </Tabs>

              {editing ? (
                <EditTeamDialog
                  team={data}
                  open
                  onOpenChange={(open) => !open && setEditing(false)}
                />
              ) : null}
              <ConfirmDialog
                open={archiving}
                onOpenChange={setArchiving}
                title={t("archiveDialog.title", { name: data.name })}
                description={t("archiveDialog.body")}
                confirmLabel={t("archive")}
                pending={mutations.archive.isPending}
                onConfirm={() =>
                  mutations.archive.mutate(undefined, {
                    onSuccess: () => {
                      setArchiving(false)
                      toast.success(t("archived"))
                    },
                  })
                }
              />
            </>
          )
        })()
      )}
    </div>
  )
}
