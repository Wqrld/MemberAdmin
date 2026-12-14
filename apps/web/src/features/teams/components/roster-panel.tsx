import * as React from "react"
import {
  Mail,
  MoreHorizontal,
  Phone,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import type { TeamDetail, TeamRosterEntry } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { EmptyState } from "@/components/empty-state"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { useTeamMutations, type TeamStaffRole } from "../api"
import { PersonAvatar } from "./person-avatar"
import { PlayerPickerDialog } from "./player-picker"

function ContactLinks({
  name,
  email,
  phone,
}: {
  name: string
  email: string | null
  phone: string | null
}) {
  const { t } = useTranslation("teams")
  return (
    <>
      {phone ? (
        <a
          href={`tel:${phone}`}
          aria-label={t("roster.call", { name })}
          className={buttonVariants({
            variant: "ghost",
            size: "icon",
            className: "size-10",
          })}
        >
          <Phone />
        </a>
      ) : null}
      {email ? (
        <a
          href={`mailto:${email}`}
          aria-label={t("roster.mail", { name })}
          className={buttonVariants({
            variant: "ghost",
            size: "icon",
            className: "size-10",
          })}
        >
          <Mail />
        </a>
      ) : null}
    </>
  )
}

/** The team: trainers first (always reachable), then the squad. */
export function RosterPanel({ team }: { team: TeamDetail }) {
  const { t } = useTranslation("teams")
  const mutations = useTeamMutations(team.id)
  const [addingPlayer, setAddingPlayer] = React.useState(false)
  const [addingStaff, setAddingStaff] = React.useState<TeamStaffRole | null>(
    null
  )
  const [removing, setRemoving] = React.useState<TeamRosterEntry | null>(null)
  const [removingStaff, setRemovingStaff] = React.useState<
    TeamDetail["contacts"][number] | null
  >(null)

  const players = team.roster.filter((entry) => entry.role === "PLAYER")
  const { canManage, canAdminister, canTakeAttendance } = team.access

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2" aria-labelledby="staff-h">
        <div className="flex items-center justify-between gap-2">
          <h2 id="staff-h" className="font-heading text-base font-semibold">
            {t("roster.staff")}
          </h2>
          {canAdminister ? (
            <div className="flex gap-1">
              <Button
                variant="ghost"
                className="h-10"
                onClick={() => setAddingStaff("TRAINER")}
              >
                <UserPlus aria-hidden /> {t("roster.addTrainer")}
              </Button>
              <Button
                variant="ghost"
                className="h-10"
                onClick={() => setAddingStaff("CAPTAIN")}
              >
                <UserPlus aria-hidden /> {t("roster.addCaptain")}
              </Button>
            </div>
          ) : null}
        </div>
        {team.contacts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
            {t("roster.noStaff")}
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {team.contacts.map((person) => (
              <li
                key={person.memberId}
                className="flex items-center gap-3 rounded-xl border bg-card p-3"
              >
                <PersonAvatar
                  name={person.displayName}
                  photoUrl={person.photoUrl}
                  size="lg"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">
                    {person.displayName}
                  </span>
                  <Badge variant="secondary" className="w-fit">
                    {t(`role.${person.role}`)}
                  </Badge>
                </div>
                <ContactLinks
                  name={person.displayName}
                  email={person.email}
                  phone={person.phone}
                />
                {canAdminister ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-10"
                          aria-label={t("roster.menu", {
                            name: person.displayName,
                          })}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() =>
                          mutations.setStaff.mutate({
                            memberId: person.memberId,
                            role:
                              person.role === "TRAINER" ? "CAPTAIN" : "TRAINER",
                          })
                        }
                      >
                        {person.role === "TRAINER"
                          ? t("roster.makeCaptain")
                          : t("roster.makeTrainer")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => setRemovingStaff(person)}
                      >
                        <UserMinus /> {t("roster.removeStaff")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="players-h">
        <div className="flex items-center justify-between gap-2">
          <h2 id="players-h" className="font-heading text-base font-semibold">
            {t("roster.players", {
              count: team.rosterHidden ? team.rosterCount : players.length,
            })}
          </h2>
          {canManage ? (
            <Button className="h-10" onClick={() => setAddingPlayer(true)}>
              <UserPlus aria-hidden /> {t("roster.addPlayers")}
            </Button>
          ) : null}
        </div>
        {team.rosterHidden ? (
          <p
            className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground"
            data-testid="team-roster-hidden"
          >
            {t("roster.hidden")}
          </p>
        ) : null}
        {players.length === 0 && !team.rosterHidden ? (
          <EmptyState
            icon={Users}
            title={t("roster.emptyTitle")}
            description={
              canManage ? t("roster.emptyBodyManage") : t("roster.emptyBody")
            }
            action={
              canManage ? (
                <Button className="h-11" onClick={() => setAddingPlayer(true)}>
                  <UserPlus aria-hidden /> {t("roster.addPlayers")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
            {players.map((person) => (
              <li
                key={person.memberId}
                className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-muted/50"
              >
                <PersonAvatar
                  name={person.displayName}
                  photoUrl={person.photoUrl}
                />
                <span className="min-w-0 flex-1 truncate">
                  {person.displayName}
                </span>
                {canTakeAttendance ? (
                  <ContactLinks
                    name={person.displayName}
                    email={person.email}
                    phone={person.phone}
                  />
                ) : null}
                {canManage ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10"
                    aria-label={t("roster.remove", {
                      name: person.displayName,
                    })}
                    onClick={() => setRemoving(person)}
                  >
                    <UserMinus />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {addingPlayer ? (
        <PlayerPickerDialog
          teamId={team.id}
          open
          onOpenChange={setAddingPlayer}
        />
      ) : null}
      <MemberPickerDialog
        open={addingStaff !== null}
        onOpenChange={(open) => !open && setAddingStaff(null)}
        title={addingStaff ? t(`roster.pick.${addingStaff}`) : ""}
        existing={new Set(team.contacts.map((c) => c.memberId))}
        pending={mutations.setStaff.isPending}
        onPick={(member) => {
          if (!addingStaff) return
          mutations.setStaff.mutate(
            { memberId: member.id, role: addingStaff },
            { onSuccess: () => setAddingStaff(null) }
          )
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive={false}
        title={t("roster.removeTitle", { name: removing?.displayName })}
        description={t("roster.removeBody")}
        confirmLabel={t("roster.removeConfirm")}
        pending={mutations.removePlayer.isPending}
        onConfirm={() =>
          removing &&
          mutations.removePlayer.mutate(removing.memberId, {
            onSuccess: () => setRemoving(null),
          })
        }
      />
      <ConfirmDialog
        open={removingStaff !== null}
        onOpenChange={(open) => !open && setRemovingStaff(null)}
        destructive={false}
        title={t("roster.removeStaffTitle", {
          name: removingStaff?.displayName,
        })}
        description={t("roster.removeStaffBody")}
        confirmLabel={t("roster.removeStaff")}
        pending={mutations.removeStaff.isPending}
        onConfirm={() =>
          removingStaff &&
          mutations.removeStaff.mutate(removingStaff.memberId, {
            onSuccess: () => setRemovingStaff(null),
          })
        }
      />
    </div>
  )
}
