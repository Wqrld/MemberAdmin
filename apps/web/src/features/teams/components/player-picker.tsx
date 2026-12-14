import * as React from "react"
import { Check, Search, UserPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useCandidates, useTeamMutations } from "../api"
import { PersonAvatar } from "./person-avatar"

/**
 * Add players by name. Works for a trainer who cannot browse the member
 * register: the search returns names only. The dialog stays open so a trainer
 * can add the whole squad in one go.
 */
export function PlayerPickerDialog({
  teamId,
  open,
  onOpenChange,
}: {
  teamId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("teams")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  const [added, setAdded] = React.useState<Set<string>>(new Set())
  const { addPlayer } = useTeamMutations(teamId)
  const results = useCandidates(teamId, debounced)

  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("roster.addTitle")}</DialogTitle>
          <DialogDescription>{t("roster.addHelp")}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            autoFocus
            type="search"
            value={q}
            placeholder={t("roster.search")}
            aria-label={t("roster.search")}
            className="h-11 pl-8 text-base"
            onChange={(event) => setQ(event.target.value)}
          />
        </div>
        <div
          className="flex max-h-72 min-h-24 flex-col gap-1 overflow-y-auto"
          aria-live="polite"
        >
          {debounced.length < 2 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {t("roster.searchHint")}
            </p>
          ) : results.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : (results.data?.length ?? 0) === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {t("roster.none")}
            </p>
          ) : (
            results.data?.map((person) => {
              const done = added.has(person.memberId)
              return (
                <div
                  key={person.memberId}
                  className="flex items-center gap-3 rounded-lg p-2 hover:bg-muted/60"
                >
                  <PersonAvatar name={person.displayName} photoUrl={null} />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {person.displayName}
                  </span>
                  <Button
                    variant={done ? "ghost" : "outline"}
                    className="h-10"
                    disabled={done || addPlayer.isPending}
                    onClick={() =>
                      addPlayer.mutate(person.memberId, {
                        onSuccess: () =>
                          setAdded((prev) =>
                            new Set(prev).add(person.memberId)
                          ),
                      })
                    }
                  >
                    {done ? (
                      <>
                        <Check aria-hidden /> {t("roster.added")}
                      </>
                    ) : (
                      <>
                        <UserPlus aria-hidden /> {t("roster.add")}
                      </>
                    )}
                  </Button>
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
