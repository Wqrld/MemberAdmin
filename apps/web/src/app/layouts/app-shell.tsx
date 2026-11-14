import { Outlet } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { AppHeader } from "@/components/app-header"
import { AppSidebar } from "@/components/app-sidebar"
import { CommandPalette } from "@/components/command-palette"
import { InactiveNotice } from "@/components/inactive-notice"
import { MobileNav } from "@/components/mobile-nav"
import { OfflineBanner } from "@/components/offline-banner"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { useMyCharges } from "@/features/billing/api"
import { useMyTeams } from "@/features/teams/api"
import { useCheckInNavFlags } from "@/features/checkin/api"
import { useCommandPalette } from "@/hooks/use-command-palette"

/**
 * The signed-in frame: sidebar + header on desktop, sheet on mobile. Members
 * additionally get the bottom bar; the board's navigation stays in the sheet,
 * because it is not a thumb-reach task. Badge counts are read once here and
 * handed down, so the sidebar stays a pure function of navigation and
 * permissions.
 */
function AppShell({
  area,
  children,
}: {
  area: "member" | "admin"
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { open, setOpen } = useCommandPalette()
  const { data: charges } = useMyCharges(area === "member")
  const { data: teams } = useMyTeams(area === "member")
  const checkIn = useCheckInNavFlags()

  const badges = {
    openCharges: charges?.length || undefined,
    hasTeams: (teams?.length ?? 0) > 0,
    hasTickets: checkIn.hasTickets,
    canCheckIn: checkIn.canCheckIn,
  }

  return (
    <SidebarProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t("shell.skipToContent")}
      </a>
      <AppSidebar area={area} badges={badges} />
      <SidebarInset className="min-w-0">
        <AppHeader onOpenCommandPalette={() => setOpen(true)} />
        {/* Bottom padding clears the mobile nav bar. */}
        <main
          id="main"
          className={area === "member" ? "flex-1 pb-20 md:pb-0" : "flex-1"}
        >
          <OfflineBanner />
          {area === "member" ? <InactiveNotice /> : null}
          {children ?? <Outlet />}
        </main>
        {area === "member" ? <MobileNav badges={badges} /> : null}
      </SidebarInset>
      <CommandPalette open={open} onOpenChange={setOpen} />
    </SidebarProvider>
  )
}

export function MemberLayout({ children }: { children?: React.ReactNode }) {
  return <AppShell area="member">{children}</AppShell>
}

export function AdminLayout() {
  return <AppShell area="admin" />
}
