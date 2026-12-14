import { TriangleAlert } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toastError } from "@/lib/errors"
import { useMemberMutations, type MemberDetailDto } from "../api"
import { fmtDate } from "../lib"

/** English on the wire; the history tab maps it to a localised label. */
export const MANUAL_REACTIVATION_REASON = "Reactivated manually by the board"

/**
 * Board controls for "unpaid contribution makes a member inactive".
 *
 * - When the nightly job made the member inactive, a banner says so and offers
 *   a one-click reactivation (the member is also reactivated by paying).
 * - A switch exempts the member from the automatic deactivation, e.g. honorary
 *   members or an arrangement with the treasurer.
 */
export function ExpiryPanel({ member }: { member: MemberDetailDto }) {
  const { t } = useTranslation("admin-members")
  const { update } = useMemberMutations(member.id)
  const deactivated = member.status === "INACTIVE" && member.unpaidExpiredAt

  return (
    <div className="flex flex-col gap-4">
      {deactivated ? (
        <Alert>
          <TriangleAlert />
          <AlertTitle>
            {t("expiry.banner", { date: fmtDate(member.unpaidExpiredAt) })}
          </AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{t("expiry.bannerHint")}</span>
            <Button
              className="shrink-0"
              disabled={update.isPending}
              onClick={() =>
                update.mutate(
                  {
                    status: "ACTIVE",
                    statusReason: MANUAL_REACTIVATION_REASON,
                  },
                  {
                    onSuccess: () => toast.success(t("expiry.reactivated")),
                    onError: toastError,
                  }
                )
              }
            >
              {update.isPending ? <Spinner data-icon="inline-start" /> : null}
              {t("expiry.reactivate")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      <Field orientation="horizontal">
        <Switch
          id="m-expiry-exempt"
          checked={member.expiryExempt}
          disabled={update.isPending}
          onCheckedChange={(expiryExempt) =>
            update.mutate(
              { expiryExempt },
              {
                onSuccess: () => toast.success(t("expiry.exemptSaved")),
                onError: toastError,
              }
            )
          }
        />
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="m-expiry-exempt">
            {t("expiry.exempt")}
          </FieldLabel>
          <FieldDescription>{t("expiry.exemptHint")}</FieldDescription>
        </div>
      </Field>
    </div>
  )
}
