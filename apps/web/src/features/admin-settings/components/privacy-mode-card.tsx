import * as React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { ShieldCheck } from "lucide-react"
import type { PrivacyModeView } from "@memberadmin/contracts"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { ErrorState } from "@/components/error-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { usePrivacyMode, useUpdatePrivacyMode } from "../api"

const EFFECTS = [
  "directory",
  "committees",
  "teams",
  "activities",
  "mail",
  "notifications",
  "public",
  "consent",
] as const

/**
 * Privacy mode (docs/privacy-mode.md). Saved on its own, outside the settings
 * form: switching it is a decision with a confirmation, not a field among others.
 */
export function PrivacyModeCard() {
  const { t } = useTranslation("admin-settings")
  const privacy = usePrivacyMode()
  return (
    <Card id="privacy" data-testid="privacy-mode-card">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-5" aria-hidden />
          {t("privacy.title")}
          {privacy.data ? (
            <Badge variant={privacy.data.enabled ? "default" : "secondary"}>
              {privacy.data.enabled ? t("privacy.on") : t("privacy.off")}
            </Badge>
          ) : null}
        </CardTitle>
        <CardDescription>{t("privacy.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {privacy.isError ? (
          <ErrorState
            error={privacy.error}
            onRetry={() => void privacy.refetch()}
          />
        ) : privacy.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <PrivacyModeBody view={privacy.data} />
        )}
      </CardContent>
    </Card>
  )
}

function PrivacyModeBody({ view }: { view: PrivacyModeView }) {
  const { t, i18n } = useTranslation("admin-settings")
  const update = useUpdatePrivacyMode()
  const [confirming, setConfirming] = React.useState(false)
  const next = !view.enabled

  const toggle = () =>
    update.mutate(
      { enabled: next, confirm: true },
      {
        onSuccess: () => {
          setConfirming(false)
          toast.success(next ? t("privacy.turnedOn") : t("privacy.turnedOff"))
        },
      }
    )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">{t("privacy.whatChanges")}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          {EFFECTS.map((key) => (
            <li key={key}>{t(`privacy.effects.${key}`)}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          {t("privacy.boardStill")}
        </p>
      </div>

      <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="st-strict-consent" className="font-medium">
            {t("privacy.strictConsent")}
          </label>
          <p className="text-sm text-muted-foreground">
            {t("privacy.strictConsentBody")}
          </p>
        </div>
        <Switch
          id="st-strict-consent"
          checked={view.strictConsent}
          disabled={update.isPending}
          onCheckedChange={(checked) =>
            update.mutate(
              { enabled: view.enabled, strictConsent: checked },
              { onSuccess: () => toast.success(t("settings.saved")) }
            )
          }
        />
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {view.changedAt
            ? t("privacy.changed", {
                date: new Date(view.changedAt).toLocaleDateString(
                  i18n.language
                ),
                name: view.changedByName ?? t("privacy.someone"),
              })
            : t("privacy.neverChanged")}
        </p>
        <Button
          type="button"
          className="w-full sm:w-auto"
          variant={view.enabled ? "outline" : "default"}
          onClick={() => setConfirming(true)}
          disabled={update.isPending}
        >
          {update.isPending ? <Spinner data-icon="inline-start" /> : null}
          {view.enabled ? t("privacy.turnOff") : t("privacy.turnOn")}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={
          next ? t("privacy.confirmOnTitle") : t("privacy.confirmOffTitle")
        }
        description={
          next ? t("privacy.confirmOnBody") : t("privacy.confirmOffBody")
        }
        confirmLabel={next ? t("privacy.turnOn") : t("privacy.turnOff")}
        destructive={!next}
        pending={update.isPending}
        onConfirm={toggle}
      />
    </div>
  )
}
