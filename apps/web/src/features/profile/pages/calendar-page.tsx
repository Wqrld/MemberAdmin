import * as React from "react"
import { Check, Copy, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import type {
  CalendarLinkScope,
  CalendarLinkView,
} from "@memberadmin/contracts"
import { PageHeader } from "@/components/page-header"
import { ConfirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { fmtDateTime } from "@/features/admin-members/lib"
import { useCalendarLinks, useResetCalendarLink } from "../api"

const SCOPES: CalendarLinkScope[] = ["mine", "all"]

/**
 * Every member has two fixed links, always visible: their own signups and every
 * published activity. A link that leaked is replaced, not revoked: resetting
 * issues a new URL and the old one stops working.
 */
export function CalendarPage() {
  const { t } = useTranslation("profile")
  const links = useCalendarLinks()
  const reset = useResetCalendarLink()
  const [resetting, setResetting] = React.useState<CalendarLinkScope | null>(
    null
  )

  return (
    <div className="flex w-full max-w-2xl min-w-0 flex-col gap-5">
      <PageHeader
        title={t("calendar.title")}
        description={t("calendar.description")}
      />

      {SCOPES.map((scope) => (
        <LinkCard
          key={scope}
          scope={scope}
          link={links.data?.[scope]}
          onReset={() => setResetting(scope)}
        />
      ))}

      <Card>
        <CardHeader>
          <CardTitle>{t("calendar.howTitle")}</CardTitle>
          <CardDescription>{t("calendar.howBody")}</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="flex flex-col gap-2 text-sm">
            {(["google", "apple", "outlook"] as const).map((client) => (
              <div key={client}>
                <dt className="font-medium">
                  {t(`calendar.clients.${client}.name`)}
                </dt>
                <dd className="text-muted-foreground">
                  {t(`calendar.clients.${client}.steps`)}
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <ConfirmDialog
        open={resetting !== null}
        onOpenChange={(open) => !open && setResetting(null)}
        title={t("calendar.resetTitle")}
        description={t("calendar.resetBody")}
        confirmLabel={t("calendar.reset")}
        pending={reset.isPending}
        onConfirm={() =>
          resetting &&
          reset.mutate(resetting, {
            onSuccess: () => {
              toast.success(t("calendar.resetDone"))
              setResetting(null)
            },
          })
        }
      />
    </div>
  )
}

function LinkCard({
  scope,
  link,
  onReset,
}: {
  scope: CalendarLinkScope
  link: CalendarLinkView | undefined
  onReset: () => void
}) {
  const { t } = useTranslation("profile")
  const [copied, setCopied] = React.useState(false)

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error(t("calendar.copyFailed"))
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t(`calendar.${scope}.title`)}</CardTitle>
        <CardDescription>{t(`calendar.${scope}.body`)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {link ? (
          <>
            <div className="flex gap-2">
              <Input
                readOnly
                value={link.url}
                aria-label={t(`calendar.${scope}.title`)}
                onFocus={(event) => event.currentTarget.select()}
                className="font-mono"
              />
              <Button variant="outline" onClick={() => void copy()}>
                {copied ? (
                  <Check data-icon="inline-start" />
                ) : (
                  <Copy data-icon="inline-start" />
                )}
                {copied ? t("calendar.copied") : t("calendar.copy")}
              </Button>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span>
                {link.lastAccessedAt
                  ? t("calendar.lastUsed", {
                      when: fmtDateTime(link.lastAccessedAt),
                    })
                  : t("calendar.neverUsed")}
              </span>
              <Button size="sm" variant="ghost" onClick={onReset}>
                <RefreshCw data-icon="inline-start" />
                {t("calendar.reset")}
              </Button>
            </div>
          </>
        ) : (
          <Skeleton className="h-9 w-full" aria-busy />
        )}
      </CardContent>
    </Card>
  )
}
