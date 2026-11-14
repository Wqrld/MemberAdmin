import * as React from "react"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  useCancelSignup,
  useSignup,
  type Activity,
  type SignupResult,
} from "../api"
import { canCancelSignup, signupAvailability } from "../lib"

/**
 * The one place that decides which signup button a person sees. Used inline in
 * the agenda and on the detail page, so both stay consistent.
 *
 * Anonymous visitors get a sign-in link that returns here afterwards.
 */
export function SignupActions({
  activity,
  signedIn,
  signedUp,
  result,
  size = "sm",
  guestCount,
  comment,
  className,
  onSignedUp,
}: {
  activity: Activity
  signedIn: boolean
  signedUp: boolean
  result?: SignupResult | undefined
  size?: "sm" | "default" | "lg"
  guestCount?: number
  comment?: string
  className?: string
  onSignedUp?: (result: SignupResult) => void
}) {
  const { t } = useTranslation("activities")
  const { t: tb } = useTranslation("billing")
  const signup = useSignup()
  const cancel = useCancelSignup()
  const [confirming, setConfirming] = React.useState(false)
  const availability = signupAvailability(activity)

  // Team trainings have no signup: the roster answers on the team page.
  if (activity.teamId && signedIn) {
    return (
      <Button
        nativeButton={false}
        size={size}
        variant="outline"
        className={className}
        render={<Link to="/teams/$id" params={{ id: activity.teamId }} />}
      >
        {t("actions.openTeam")}
      </Button>
    )
  }

  if (!signedIn) {
    if (availability.kind === "cancelled" || availability.kind === "past")
      return null
    return (
      <Button
        nativeButton={false}
        size={size}
        variant="outline"
        className={className}
        render={
          <Link
            to="/login"
            search={{ redirectTo: `/activities/${activity.id}` }}
          />
        }
      >
        {t("actions.signInToJoin")}
      </Button>
    )
  }

  if (signedUp) {
    const cancellable = canCancelSignup(activity)
    return (
      <>
        <Button
          size={size}
          variant="outline"
          className={className}
          disabled={!cancellable || cancel.isPending}
          title={cancellable ? undefined : t("actions.cannotCancel")}
          onClick={() => setConfirming(true)}
        >
          {cancel.isPending ? <Spinner data-icon="inline-start" /> : null}
          {result?.status === "WAITLISTED"
            ? t("actions.leaveWaitlist")
            : t("actions.cancelSignup")}
        </Button>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t("cancelDialog.title", { title: activity.title })}
          description={
            result?.status === "WAITLISTED"
              ? t("cancelDialog.waitlist")
              : t("cancelDialog.body")
          }
          confirmLabel={t("actions.cancelSignup")}
          pending={cancel.isPending}
          onConfirm={() =>
            cancel.mutate(
              { activityId: activity.id },
              {
                onSuccess: () => {
                  setConfirming(false)
                  toast.success(t("toast.cancelled"))
                },
              }
            )
          }
        />
      </>
    )
  }

  if (availability.kind === "open" || availability.kind === "waitlist") {
    const waitlist = availability.kind === "waitlist"
    return (
      <Button
        size={size}
        variant={waitlist ? "outline" : "default"}
        className={className}
        disabled={signup.isPending}
        onClick={() =>
          signup.mutate(
            {
              activityId: activity.id,
              ...(guestCount ? { guestCount } : {}),
              ...(comment ? { comment } : {}),
            },
            {
              onSuccess: (outcome) => {
                toast.success(
                  outcome.status === "WAITLISTED"
                    ? t("toast.waitlisted", {
                        position: outcome.waitlistPosition ?? "",
                      })
                    : outcome.onTab
                      ? tb("signup.onTab")
                      : outcome.chargeId
                        ? tb("signup.charged")
                        : t("toast.registered")
                )
                onSignedUp?.(outcome)
              },
            }
          )
        }
      >
        {signup.isPending ? <Spinner data-icon="inline-start" /> : null}
        {waitlist ? t("actions.joinWaitlist") : t("actions.signUp")}
      </Button>
    )
  }

  return null
}
