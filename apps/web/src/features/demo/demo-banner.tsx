import * as React from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { ChevronDown, Inbox, RotateCcw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { useTenant } from "@/app/tenant"
import { platformUrl } from "@/lib/platform"
import { fetchMail, fetchMailbox, resetDemo, type DemoRole } from "./api"

function useMinutesLeft(expiresAt: string | null | undefined): number | null {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  if (!expiresAt) return null
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 60_000))
}

function formatTime(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours > 0 ? `${hours} u ${rest} min` : `${rest} min`
}

function Mailbox({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t, i18n } = useTranslation("demo")
  const [selected, setSelected] = React.useState<string | null>(null)
  const list = useQuery({
    queryKey: ["demo", "mailbox"],
    queryFn: fetchMailbox,
    enabled: open,
    refetchInterval: open ? 4000 : false,
  })
  const mail = useQuery({
    queryKey: ["demo", "mail", selected],
    queryFn: () => fetchMail(selected!),
    enabled: open && !!selected,
  })
  const items = list.data?.items ?? []
  const fmt = new Intl.DateTimeFormat(i18n.language, {
    hour: "2-digit",
    minute: "2-digit",
  })

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{t("mailbox.title")}</SheetTitle>
          <SheetDescription>{t("mailbox.body")}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
          {selected ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() => setSelected(null)}
              >
                {t("mailbox.back")}
              </Button>
              {mail.data ? (
                <>
                  <div className="text-sm">
                    <p className="font-medium">{mail.data.subject}</p>
                    <p className="text-muted-foreground">
                      {t("mailbox.to", { to: mail.data.toEmail })}
                    </p>
                    {mail.data.attachments.length > 0 ? (
                      <p className="text-muted-foreground">
                        {t("mailbox.attachments", {
                          names: mail.data.attachments.join(", "),
                        })}
                      </p>
                    ) : null}
                  </div>
                  <iframe
                    title={mail.data.subject}
                    className="min-h-0 w-full flex-1 rounded-lg border bg-white"
                    sandbox="allow-popups allow-top-navigation-by-user-activation"
                    srcDoc={`<base target="_top">${mail.data.html}`}
                  />
                </>
              ) : (
                <Spinner className="size-5" />
              )}
            </>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {list.isPending ? (
                <Spinner className="mx-auto size-5" />
              ) : (
                t("mailbox.empty")
              )}
            </p>
          ) : (
            <ul className="flex flex-col divide-y overflow-y-auto rounded-lg border">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col gap-0.5 px-3 py-2.5 text-left hover:bg-muted"
                    onClick={() => setSelected(item.id)}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {item.subject || t("mailbox.noSubject")}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {fmt.format(new Date(item.createdAt))}
                      </span>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {t("mailbox.to", { to: item.toEmail })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** Persistent strip on every page of a sandbox: time left, mailbox, restart, real-start CTA. */
export default function DemoBanner() {
  const { t, i18n } = useTranslation("demo")
  const tenant = useTenant()
  const left = useMinutesLeft(tenant.demo?.expiresAt)
  const [mailboxOpen, setMailboxOpen] = React.useState(false)
  const count = useQuery({
    queryKey: ["demo", "mailbox", "count"],
    queryFn: fetchMailbox,
    refetchInterval: 10_000,
    select: (data) => data.items.length,
  })
  const reset = useMutation({
    mutationFn: (role: DemoRole) =>
      resetDemo({
        role,
        locale: i18n.language.startsWith("nl") ? "nl-NL" : "en-GB",
      }),
    onSuccess: ({ url }) => window.location.assign(url),
  })
  const expired = left === 0

  // Publish our height so the app shell (sidebar, sticky header) can sit below us.
  const bannerRef = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = bannerRef.current
    if (!el) return
    const root = document.documentElement
    const publish = () =>
      root.style.setProperty("--app-top-offset", `${el.offsetHeight}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.style.removeProperty("--app-top-offset")
    }
  }, [])

  return (
    <div
      role="region"
      aria-label={t("banner.label")}
      ref={bannerRef}
      className="sticky top-0 z-50 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-amber-300 bg-amber-100 px-3 py-1.5 text-sm text-amber-950"
    >
      <p className="min-w-0 flex-1 basis-60 font-medium">
        {expired
          ? t("banner.expired")
          : t("banner.text", {
              hours: Math.round((tenant.demo?.ttlMinutes ?? 240) / 60),
            })}
        {left !== null && !expired ? (
          <span className="ml-2 font-normal">
            {t("banner.left", { time: formatTime(left) })}
          </span>
        ) : null}
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="outline"
          size="sm"
          className="border-amber-400 bg-amber-50 hover:bg-amber-200"
          onClick={() => setMailboxOpen(true)}
        >
          <Inbox data-icon="inline-start" />
          <span className="hidden sm:inline">{t("banner.mailbox")}</span>
          <span className="sr-only sm:hidden">{t("banner.mailbox")}</span>
          {count.data ? (
            <Badge variant="secondary" className="ml-1">
              {count.data}
            </Badge>
          ) : null}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="border-amber-400 bg-amber-50 hover:bg-amber-200"
                disabled={reset.isPending}
              >
                {reset.isPending ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <RotateCcw data-icon="inline-start" />
                )}
                <span className="hidden sm:inline">{t("banner.reset")}</span>
                <span className="sr-only sm:hidden">{t("banner.reset")}</span>
                <ChevronDown data-icon="inline-end" />
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            {(["board", "treasurer", "member"] as const).map((role) => (
              <DropdownMenuItem key={role} onClick={() => reset.mutate(role)}>
                {t("banner.resetAs", { role: t(`roles.${role}.title`) })}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <a
          href={platformUrl("/start")}
          className={buttonVariants({ size: "sm" })}
        >
          <span className="hidden sm:inline">{t("cta")}</span>
          <span className="sm:hidden">{t("ctaShort")}</span>
        </a>
      </div>
      <Mailbox open={mailboxOpen} onOpenChange={setMailboxOpen} />
    </div>
  )
}
