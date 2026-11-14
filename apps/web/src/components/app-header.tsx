import { Link, useRouterState } from "@tanstack/react-router"
import { Search } from "lucide-react"
import { useTranslation } from "react-i18next"
import { matchNavItem } from "@/app/navigation"
import { Button } from "@/components/ui/button"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
// Dark mode is disabled for now — see theme-provider.tsx.
// import { ThemeToggle } from "@/components/theme-toggle"
import { LanguageSwitch } from "@/components/language-switch"

/** Where am I? Derived from the nav tree, so it can never drift from the sidebar. */
function useTrail(rawPathname: string) {
  // An activity's detail page lives under the agenda in the member's mind.
  const pathname = rawPathname.startsWith("/activities")
    ? rawPathname.replace("/activities", "/agenda")
    : rawPathname
  const match = matchNavItem(pathname)
  if (match)
    return {
      section: match.section.labelKey,
      page: match.item.labelKey,
      nested: match.item.to !== pathname,
    }
  return { section: null, page: null }
}

export function AppHeader({
  onOpenCommandPalette,
}: {
  onOpenCommandPalette: () => void
}) {
  const { t } = useTranslation()
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const trail = useTrail(pathname)

  return (
    <header className="sticky top-(--app-top-offset) z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur-sm md:px-4">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 h-4 max-md:hidden" />

      <Breadcrumb className="min-w-0">
        <BreadcrumbList>
          {trail.section ? (
            <>
              <BreadcrumbItem className="max-sm:hidden">
                <BreadcrumbLink render={<Link to="/" />}>
                  {t(trail.section, { ns: "nav" })}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="max-sm:hidden" />
            </>
          ) : null}
          <BreadcrumbItem>
            <BreadcrumbPage className="truncate">
              {trail.page ? t(trail.page, { ns: "nav" }) : t("shell.notFound")}
            </BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenCommandPalette}
          className="gap-2 text-muted-foreground max-sm:size-8 max-sm:px-0"
        >
          <Search />
          <span className="max-sm:hidden">{t("shell.jumpTo")}</span>
          <KbdGroup className="max-sm:hidden">
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        </Button>
        <LanguageSwitch />
        {/* <ThemeToggle /> */}
      </div>
    </header>
  )
}
