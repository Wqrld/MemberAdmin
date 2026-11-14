import * as React from "react"
import { Search, UserPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useAddSignup, useMemberSearch } from "../api"

export function AddParticipantDialog({
  activityId,
  open,
  onOpenChange,
  existing,
}: {
  activityId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Member ids already registered or waitlisted. */
  existing: Set<string>
}) {
  const { t } = useTranslation("admin-activities")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const results = useMemberSearch(debounced)
  const add = useAddSignup(activityId)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("add.title")}</DialogTitle>
          <DialogDescription>{t("add.body")}</DialogDescription>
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
            placeholder={t("add.search")}
            aria-label={t("add.search")}
            className="h-11 pl-8"
            onChange={(event) => setQ(event.target.value)}
          />
        </div>
        <div className="flex max-h-72 min-h-24 flex-col gap-1 overflow-y-auto">
          {debounced.length < 2 ? (
            <p className="p-2 text-sm text-muted-foreground">{t("add.hint")}</p>
          ) : results.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : (results.data?.length ?? 0) === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">{t("add.none")}</p>
          ) : (
            results.data?.map((member) => {
              const already = existing.has(member.id)
              return (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-3 rounded-lg border p-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">
                      {member.displayName}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {member.email}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={already || add.isPending}
                    onClick={() =>
                      add.mutate(member.id, {
                        onSuccess: (result) => {
                          toast.success(
                            t(
                              result.status === "WAITLISTED"
                                ? "add.addedWaitlist"
                                : "add.added",
                              { name: member.displayName }
                            )
                          )
                          onOpenChange(false)
                        },
                      })
                    }
                  >
                    <UserPlus data-icon="inline-start" />
                    {already ? t("add.already") : t("add.add")}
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
