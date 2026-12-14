import * as React from "react"
import { Link, useParams } from "@tanstack/react-router"
import {
  ArrowLeft,
  CalendarClock,
  CircleAlert,
  Clock,
  FileQuestion,
  MapPin,
  Settings2,
  Tag,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Can, useOptionalSession } from "@/app/session"
import { ButtonLink } from "@/components/button-link"
import { EmptyState } from "@/components/empty-state"
import { ErrorState } from "@/components/error-state"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { buttonVariants } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { isApiError } from "@/lib/api-client"
import { formatMoney } from "@/lib/format"
import { PERMISSIONS } from "@memberadmin/contracts"
import {
  useActivity,
  useAudience,
  useSetAvailability,
  signupState,
} from "../api"
import { CapacityMeter } from "../components/capacity-meter"
import { AddToCalendarMenu, ShareButton } from "../components/share-actions"
import { StateBadges } from "../components/activity-card"
import { SignupActions } from "../components/signup-actions"
import { TicketCheckoutCard } from "@/features/tickets/components/ticket-checkout-card"
import { TicketButton } from "@/features/checkin/components/ticket-button"
import { SignupPriceNote } from "@/features/billing/components/signup-price-note"
import { formatDateTime, formatFullWhen, signupAvailability } from "../lib"

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  )
}

function Fact({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <li className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">{children}</span>
    </li>
  )
}

function Availability({
  activityId,
  initial,
}: {
  activityId: string
  initial: string | undefined
}) {
  const { t } = useTranslation("activities")
  const set = useSetAvailability()
  const [value, setValue] = React.useState<string | undefined>(initial)
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <Label>{t("availability.title")}</Label>
      <p className="text-sm text-muted-foreground">{t("availability.body")}</p>
      <ToggleGroup
        variant="outline"
        spacing={0}
        value={value ? [value] : []}
        onValueChange={(next) => {
          const response = next[0]
          if (response === "YES" || response === "NO" || response === "MAYBE") {
            setValue(response)
            set.mutate({ activityId, response })
          }
        }}
      >
        {(["YES", "MAYBE", "NO"] as const).map((response) => (
          <ToggleGroupItem
            key={response}
            value={response}
            className="min-h-11 px-4"
          >
            {t(`availability.${response}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}

export function ActivityDetailPage() {
  const { t } = useTranslation("activities")
  const { id = "" } = useParams({ strict: false }) as { id?: string }
  const session = useOptionalSession()
  const signedIn = useAudience() === "member"
  const query = useActivity(id)
  const activity = query.data
  const [guests, setGuests] = React.useState(0)
  const [comment, setComment] = React.useState("")
  // Frozen at mount: whether the activity is over only needs to be right when the page opens.
  const [now] = React.useState(() => Date.now())

  if (query.isPending) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
        <DetailSkeleton />
      </div>
    )
  }

  if (query.isError || !activity) {
    const notFound = isApiError(query.error) && query.error.status === 404
    return (
      <div className="mx-auto w-full max-w-lg p-6">
        {notFound ? (
          <EmptyState
            icon={FileQuestion}
            title={t("notFound.title")}
            description={t("notFound.body")}
            action={
              <ButtonLink to={signedIn ? "/agenda" : "/activities"}>
                {t("notFound.back")}
              </ButtonLink>
            }
          />
        ) : (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        )}
      </div>
    )
  }

  const availability = signupAvailability(activity)
  const result = signupState(activity)
  const signedUp = !!result
  const cancelled = activity.status === "CANCELLED"
  const showSignupForm =
    signedIn && !signedUp && ["open", "waitlist"].includes(availability.kind)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <Link
          to={signedIn ? "/agenda" : "/activities"}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft data-icon="inline-start" />
          {t(signedIn ? "back.agenda" : "back.activities")}
        </Link>
        {session ? (
          <Can
            permission={[
              PERMISSIONS.SIGNUPS_READ,
              PERMISSIONS.ACTIVITIES_WRITE,
            ]}
          >
            <ButtonLink
              to="/admin/activities/$id"
              {...({ params: { id: activity.id } } as object)}
              variant="outline"
              size="sm"
            >
              <Settings2 data-icon="inline-start" />
              {t("manage")}
            </ButtonLink>
          </Can>
        ) : null}
      </div>

      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StateBadges
            activity={activity}
            signedUp={signedUp}
            result={result}
          />
          {activity.category ? (
            <Badge variant="outline">{activity.category}</Badge>
          ) : null}
        </div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-balance md:text-3xl">
          {activity.title}
        </h1>
        {cancelled ? null : (
          <div className="flex flex-wrap gap-2 pt-1">
            <ShareButton activity={activity} />
            {activity.endsAt.getTime() > now ? (
              <AddToCalendarMenu activity={activity} />
            ) : null}
          </div>
        )}
      </header>

      {cancelled ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{t("cancelledNotice.title")}</AlertTitle>
          {activity.cancellationReason ? (
            <AlertDescription>{activity.cancellationReason}</AlertDescription>
          ) : null}
        </Alert>
      ) : null}

      {/* Public ticket sales (non-members); renders nothing without ticket types. */}
      {cancelled ? null : <TicketCheckoutCard activityId={activity.id} />}

      <div className="grid gap-5 md:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-5 md:order-1">
          <ul className="flex flex-col gap-2.5 text-sm">
            <Fact icon={Clock}>
              <span className="font-medium capitalize">
                {formatFullWhen(activity)}
              </span>
            </Fact>
            {activity.locationName || activity.locationAddress ? (
              <Fact icon={MapPin}>
                <span className="font-medium">{activity.locationName}</span>
                {activity.locationAddress ? (
                  <>
                    <br />
                    <a
                      className="text-muted-foreground underline-offset-2 hover:underline"
                      target="_blank"
                      rel="noreferrer noopener"
                      href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(activity.locationAddress)}`}
                    >
                      {activity.locationAddress}
                    </a>
                  </>
                ) : null}
              </Fact>
            ) : null}
            {activity.requiresPayment && activity.priceCents ? (
              <Fact icon={Tag}>
                {formatMoney(activity.priceCents, activity.currency)}
              </Fact>
            ) : null}
            {activity.signupClosesAt && !cancelled ? (
              <Fact icon={CalendarClock}>
                {t("facts.closes", {
                  when: formatDateTime(
                    activity.signupClosesAt,
                    activity.timezone
                  ),
                })}
              </Fact>
            ) : null}
          </ul>

          {activity.description ? (
            <section className="flex flex-col gap-2">
              <h2 className="font-heading text-lg font-semibold">
                {t("about")}
              </h2>
              <p className="max-w-prose text-pretty whitespace-pre-line">
                {activity.description}
              </p>
            </section>
          ) : null}
        </div>

        <Card className="h-fit md:sticky md:top-20 md:order-2">
          <CardHeader>
            <CardTitle>
              {signedUp
                ? result?.status === "WAITLISTED"
                  ? t("card.waitlisted", {
                      position: result.waitlistPosition ?? "",
                    })
                  : t("card.in")
                : t("card.places")}
            </CardTitle>
            <CardDescription>
              {availabilityMessage(t, availability, activity.timezone)}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <CapacityMeter activity={activity} />

            {showSignupForm ? (
              <details className="rounded-lg border p-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  {t("form.more")}
                </summary>
                <div className="mt-3 flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="guests">{t("form.guests")}</Label>
                    <Input
                      id="guests"
                      type="number"
                      min={0}
                      max={10}
                      inputMode="numeric"
                      value={guests}
                      onChange={(event) =>
                        setGuests(
                          Math.min(
                            10,
                            Math.max(0, Number(event.target.value) || 0)
                          )
                        )
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="comment">{t("form.comment")}</Label>
                    <Textarea
                      id="comment"
                      maxLength={500}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                    />
                  </div>
                </div>
              </details>
            ) : null}

            {activity.requiresPayment && activity.priceCents && !signedUp ? (
              <SignupPriceNote
                priceCents={activity.priceCents}
                currency={activity.currency}
                signedIn={signedIn}
              />
            ) : null}

            <SignupActions
              activity={activity}
              signedIn={signedIn}
              signedUp={signedUp}
              result={result}
              size="lg"
              className="w-full"
              guestCount={guests}
              comment={comment.trim()}
            />

            {signedIn &&
            !cancelled &&
            !activity.teamId &&
            (result?.status === "REGISTERED" ||
              result?.status === "ATTENDED") &&
            activity.endsAt.getTime() > now - 12 * 3_600_000 ? (
              <TicketButton
                activityId={activity.id}
                title={activity.title}
                className="w-full"
              />
            ) : null}

            {signedIn &&
            signedUp &&
            !cancelled &&
            activity.collectAvailability ? (
              <Availability
                key={activity.myAvailability?.response ?? "none"}
                activityId={activity.id}
                initial={activity.myAvailability?.response}
              />
            ) : null}
            {signedUp && activity.cancellationDeadline && !cancelled ? (
              <p className="text-xs text-muted-foreground">
                {t("card.cancelUntil", {
                  when: formatDateTime(
                    activity.cancellationDeadline,
                    activity.timezone
                  ),
                })}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function availabilityMessage(
  t: (key: string, options?: Record<string, unknown>) => string,
  availability: ReturnType<typeof signupAvailability>,
  timezone: string
): string {
  switch (availability.kind) {
    case "open":
      return availability.spotsLeft === null
        ? t("availability_msg.unlimited")
        : t("availability_msg.left", { count: availability.spotsLeft })
    case "waitlist":
      return t("availability_msg.waitlist")
    case "full":
      return t("availability_msg.full")
    case "notOpen":
      return t("availability_msg.notOpen", {
        when: formatDateTime(availability.opensAt, timezone),
      })
    case "closed":
      return t("availability_msg.closed")
    case "past":
      return t("availability_msg.past")
    case "cancelled":
      return t("availability_msg.cancelled")
    default:
      return ""
  }
}
