import * as React from "react"
import { Minus, Plus, Search, UserPlus, WifiOff } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { useOnlineStatus } from "@/hooks/use-online-status"
import { isApiError } from "@/lib/api-client"
import { errorMessage } from "@/lib/errors"
import { useCheckInSearch, type CheckInSearchHit } from "../api"

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value)
  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return debounced
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .filter((char) => char && char === char.toUpperCase())
    .slice(0, 2)
    .join("")
}

/**
 * No QR (flat battery, no mail, never signed up): find the person by name.
 * Signed-up members are checked in like a scan; anyone else is added as a
 * walk-in, charged like a normal signup when the activity costs money.
 */
export function ManualCheckInSheet({
  activityId,
  open,
  onOpenChange,
  busy,
  onCheckIn,
}: {
  activityId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  onCheckIn: (input: { memberId: string; arrivedCount?: number }) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[88svh] rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        {/* Mounted only while open: every visit starts with an empty search. */}
        <SheetBody activityId={activityId} busy={busy} onCheckIn={onCheckIn} />
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({
  activityId,
  busy,
  onCheckIn,
}: {
  activityId: string
  busy: boolean
  onCheckIn: (input: { memberId: string; arrivedCount?: number }) => void
}) {
  const { t } = useTranslation("checkin")
  const online = useOnlineStatus()
  const [q, setQ] = React.useState("")
  const term = useDebounced(q, 250)
  const search = useCheckInSearch(activityId, term)
  const [walkIn, setWalkIn] = React.useState<string | null>(null)
  const hits = term.trim().length >= 2 ? (search.data ?? []) : []

  return (
    <>
      <SheetHeader className="pb-0">
        <SheetTitle>{t("manual.title")}</SheetTitle>
        <SheetDescription>{t("manual.description")}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-col gap-3 px-4">
        <InputGroup className="h-12">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            autoFocus
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            className="text-base"
            placeholder={t("manual.placeholder")}
            aria-label={t("manual.placeholder")}
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          {search.isFetching ? (
            <InputGroupAddon align="inline-end">
              <Spinner />
            </InputGroupAddon>
          ) : null}
        </InputGroup>

        {!online ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <WifiOff className="size-4" aria-hidden />
            {t("manual.offline")}
          </p>
        ) : null}

        <div className="min-h-0 overflow-y-auto">
          {search.isError && !search.data ? (
            <p
              role="alert"
              className="py-6 text-center text-sm text-muted-foreground"
            >
              {/* Privacy mode: committee door staff may scan but not look people up. */}
              {isApiError(search.error) && search.error.status === 403
                ? t("manual.restricted")
                : errorMessage(search.error)}
            </p>
          ) : term.trim().length < 2 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("manual.hint")}
            </p>
          ) : search.isSuccess && hits.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("manual.none", { q: term.trim() })}
            </p>
          ) : (
            <ItemGroup className="gap-2">
              {hits.map((hit) => (
                <HitRow
                  key={hit.member.id}
                  hit={hit}
                  busy={busy}
                  walkInOpen={walkIn === hit.member.id}
                  onWalkIn={() => setWalkIn(hit.member.id)}
                  onCheckIn={onCheckIn}
                />
              ))}
            </ItemGroup>
          )}
        </div>
      </div>
    </>
  )
}

function HitRow({
  hit,
  busy,
  walkInOpen,
  onWalkIn,
  onCheckIn,
}: {
  hit: CheckInSearchHit
  busy: boolean
  walkInOpen: boolean
  onWalkIn: () => void
  onCheckIn: (input: { memberId: string; arrivedCount?: number }) => void
}) {
  const { t } = useTranslation("checkin")
  const [people, setPeople] = React.useState(1)
  const name = hit.member.displayName

  return (
    <Item variant="outline" className="flex-wrap" data-testid="manual-hit">
      <ItemMedia>
        <Avatar className="size-10">
          {hit.member.photoUrl ? (
            <AvatarImage src={hit.member.photoUrl} alt="" />
          ) : null}
          <AvatarFallback>{initialsOf(name)}</AvatarFallback>
        </Avatar>
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="truncate">{name}</ItemTitle>
        <ItemDescription>
          <Badge variant={hit.state === "CHECKED_IN" ? "secondary" : "outline"}>
            {t(`manual.state.${hit.state}`)}
          </Badge>
          {hit.state === "REGISTERED" && hit.expectedCount > 1 ? (
            <span className="ml-2">
              {t("ticket.party", { count: hit.expectedCount })}
            </span>
          ) : null}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {hit.state === "REGISTERED" ? (
          <Button
            className="min-h-11"
            disabled={busy}
            onClick={() => onCheckIn({ memberId: hit.member.id })}
          >
            {t("manual.checkIn")}
          </Button>
        ) : hit.state === "NOT_SIGNED_UP" && !walkInOpen ? (
          <Button variant="outline" className="min-h-11" onClick={onWalkIn}>
            <UserPlus data-icon="inline-start" />
            {t("manual.walkIn")}
          </Button>
        ) : null}
      </ItemActions>
      {hit.state === "NOT_SIGNED_UP" && walkInOpen ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon-lg"
              className="size-11"
              disabled={people <= 1}
              onClick={() => setPeople((value) => Math.max(1, value - 1))}
              aria-label={t("result.fewer")}
            >
              <Minus />
            </Button>
            <span className="min-w-20 text-center text-sm tabular-nums">
              {t("manual.people", { count: people })}
            </span>
            <Button
              variant="outline"
              size="icon-lg"
              className="size-11"
              disabled={people >= 10}
              onClick={() => setPeople((value) => Math.min(10, value + 1))}
              aria-label={t("result.more")}
            >
              <Plus />
            </Button>
          </div>
          <Button
            className="min-h-11"
            disabled={busy}
            onClick={() =>
              onCheckIn({ memberId: hit.member.id, arrivedCount: people })
            }
          >
            {t("manual.addWalkIn")}
          </Button>
          <p className="w-full text-xs text-muted-foreground">
            {t("manual.walkInNote")}
          </p>
        </div>
      ) : null}
    </Item>
  )
}
