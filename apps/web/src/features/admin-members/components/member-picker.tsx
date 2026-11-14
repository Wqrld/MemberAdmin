import * as React from "react"
import { Search, UserPlus } from "lucide-react"
import { useTranslation } from "react-i18next"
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
import { useMemberPicker, type MemberRow } from "../api"

/** Search the register and pick one member. `existing` ids are shown as already added. */
export function MemberPickerDialog({
  open,
  onOpenChange,
  title,
  description,
  existing,
  pending,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  existing?: Set<string>
  pending?: boolean
  onPick: (member: MemberRow) => void
}) {
  const { t } = useTranslation("admin-members")
  const [q, setQ] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  React.useEffect(() => {
    const handle = setTimeout(() => setDebounced(q.trim()), 250)
    return () => clearTimeout(handle)
  }, [q])
  const results = useMemberPicker(debounced)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription>{description}</DialogDescription>
          ) : null}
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
            placeholder={t("picker.search")}
            aria-label={t("picker.search")}
            className="h-11 pl-8"
            onChange={(event) => setQ(event.target.value)}
          />
        </div>
        <div className="flex max-h-72 min-h-24 flex-col gap-1 overflow-y-auto">
          {debounced.length < 2 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {t("picker.hint")}
            </p>
          ) : results.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : (results.data?.length ?? 0) === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {t("picker.none")}
            </p>
          ) : (
            results.data?.map((member) => {
              const already = existing?.has(member.id) ?? false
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
                    disabled={already || pending}
                    onClick={() => onPick(member)}
                  >
                    <UserPlus data-icon="inline-start" />
                    {already ? t("picker.already") : t("picker.add")}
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
