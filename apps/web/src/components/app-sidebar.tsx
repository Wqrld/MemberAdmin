import * as React from "react"
import { Link, useRouterState } from "@tanstack/react-router"
import { ChevronDown, House, LogOut, Settings2, UserRound } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useSession } from "@/app/session"
import {
  ADMIN_PERMISSIONS,
  ADMIN_SECTIONS,
  MEMBER_SECTIONS,
  NAV_SECTIONS,
  matchNavItem,
} from "@/app/navigation"
import { useModules } from "@/app/modules"
import { SETTINGS_NAV_PATHS } from "@/features/admin-settings/settings-nav-paths"
import { isVisible } from "@/components/nav-visibility"
import { BrandMark } from "@/components/brand-mark"
import { Feature } from "@/components/feature"
import { InstallAppMenuItem, InstallHelpDialog } from "@/components/install-app"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useLogout } from "@/features/auth/api"
import { initials } from "@/lib/format"
import { cn } from "@/lib/utils"

export interface NavBadgeCounts {
  openCharges?: number
  pendingApprovals?: number
  /** The member plays or trains in a team: unlocks the Team entries. */
  hasTeams?: boolean
  /** The member holds an entry ticket: unlocks "Tickets". */
  hasTickets?: boolean
  /** The API lists an activity this person may check in for: unlocks "Scan tickets". */
  canCheckIn?: boolean
}

/** Only the most specific entry lights up (see `matchNavItem`). */
/**
 * The sidebar entry to highlight. A page whose own entry is hidden (e.g. the
 * member import) lights up its closest visible parent ("Leden").
 */
function activeSidebarPath(pathname: string): string | undefined {
  const hit = matchNavItem(pathname)?.item
  if (!hit) return undefined
  if (!hit.hideInSidebar) return hit.to
  // Every page in the settings nav lives under the one "Instellingen" entry.
  if (SETTINGS_NAV_PATHS.has(hit.to)) return "/admin/settings"
  return NAV_SECTIONS.flatMap((section) => section.items)
    .filter((item) => !item.hideInSidebar && hit.to.startsWith(`${item.to}/`))
    .sort((a, b) => b.to.length - a.to.length)[0]?.to
}

export function AppSidebar({
  area,
  badges,
}: {
  area: "member" | "admin"
  badges: NavBadgeCounts
}) {
  const { t } = useTranslation()
  const { user, canAny, tenant } = useSession()
  const logout = useLogout()
  const [installHelpOpen, setInstallHelpOpen] = React.useState(false)
  const { setOpenMobile } = useSidebar()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  const activePath = activeSidebarPath(pathname)
  const modules = useModules()
  const showAreaSwitch = area === "admin" || canAny(...ADMIN_PERMISSIONS)

  const sections = (area === "admin" ? ADMIN_SECTIONS : MEMBER_SECTIONS)
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (item) =>
          !item.hideInSidebar && isVisible(item, canAny, modules, badges)
      ),
    }))
    .filter((section) => section.items.length > 0)

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip={tenant.name}
              render={<Link to="/" onClick={() => setOpenMobile(false)} />}
            >
              <BrandMark name={tenant.name} logoUrl={tenant.branding.logoUrl} />
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate font-medium">{tenant.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {window.location.host}
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {showAreaSwitch ? (
            <SidebarMenuItem className="hidden group-data-[collapsible=icon]:block">
              <SidebarMenuButton
                tooltip={t(area === "admin" ? "memberArea" : "adminArea", {
                  ns: "nav",
                })}
                render={
                  <Link
                    to={area === "admin" ? "/" : "/admin"}
                    onClick={() => setOpenMobile(false)}
                  />
                }
              >
                {area === "admin" ? <House /> : <Settings2 />}
                <span>
                  {t(area === "admin" ? "memberArea" : "adminArea", {
                    ns: "nav",
                  })}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
        {showAreaSwitch ? (
          <nav
            aria-label={t("areaSwitch", { ns: "nav" })}
            className="grid grid-cols-2 gap-0.5 rounded-lg bg-foreground/[0.05] p-0.5 ring-1 ring-sidebar-border ring-inset group-data-[collapsible=icon]:hidden"
          >
            {(
              [
                { key: "member", to: "/", icon: House, label: "memberArea" },
                {
                  key: "admin",
                  to: "/admin",
                  icon: Settings2,
                  label: "adminArea",
                },
              ] as const
            ).map((option) => {
              const active = area === option.key
              return (
                <Link
                  key={option.key}
                  to={option.to}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setOpenMobile(false)}
                  className={cn(
                    "flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring [&>svg]:size-3.5",
                    active
                      ? "bg-background text-foreground shadow-sm ring-1 ring-foreground/[0.06]"
                      : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
                  )}
                >
                  <option.icon />
                  {t(option.label, { ns: "nav" })}
                </Link>
              )
            })}
          </nav>
        ) : null}
      </SidebarHeader>

      <SidebarContent>
        {sections.map((section) => (
          <SidebarGroup key={section.labelKey}>
            <SidebarGroupLabel>
              {t(section.labelKey, { ns: "nav" })}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {section.items.map((item) => {
                  const badge = item.badgeKey
                    ? badges[item.badgeKey]
                    : undefined
                  return (
                    <SidebarMenuItem key={`${section.labelKey}-${item.to}`}>
                      <SidebarMenuButton
                        isActive={activePath === item.to}
                        tooltip={t(item.labelKey, { ns: "nav" })}
                        render={
                          <Link
                            to={item.to}
                            onClick={() => setOpenMobile(false)}
                          />
                        }
                      >
                        <item.icon />
                        <span>{t(item.labelKey, { ns: "nav" })}</span>
                      </SidebarMenuButton>
                      {badge ? (
                        <SidebarMenuBadge>{badge}</SidebarMenuBadge>
                      ) : null}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <SidebarMenuButton size="lg" tooltip={user.displayName}>
                    <Avatar className="size-8 rounded-lg">
                      <AvatarFallback className="rounded-lg bg-primary text-primary-foreground">
                        {initials(user.firstName, user.lastName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 text-left leading-tight">
                      <span className="truncate font-medium">
                        {user.displayName}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">
                        {user.roles.join(" · ")}
                      </span>
                    </div>
                    <ChevronDown className="ml-auto opacity-60" />
                  </SidebarMenuButton>
                }
              />
              <DropdownMenuContent side="top" align="end" className="w-56">
                <DropdownMenuGroup>
                  <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                    {user.email}
                  </DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem render={<Link to="/profile" />}>
                    <UserRound />
                    {t("shell.profile")}
                  </DropdownMenuItem>
                  <Feature name="pwaInstall">
                    <InstallAppMenuItem
                      onShowIosHelp={() => setInstallHelpOpen(true)}
                    />
                  </Feature>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={logout.isPending}
                  onClick={() => logout.mutate()}
                >
                  <LogOut />
                  {t("actions.signOut")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <InstallHelpDialog
        open={installHelpOpen}
        onOpenChange={setInstallHelpOpen}
      />
    </Sidebar>
  )
}
