import { Link, useRouterState } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"
import { useModules } from "@/app/modules"
import { MOBILE_NAV } from "@/app/navigation"
import type { NavBadgeCounts } from "@/components/app-sidebar"
import { isVisible } from "@/components/nav-visibility"
import { cn } from "@/lib/utils"

/**
 * Bottom bar, mobile only.
 *
 * Members do three or four things; a hamburger hides all of them behind a tap.
 * Board navigation stays in the sidebar sheet — it is not a thumb-reach task.
 */
export function MobileNav({ badges }: { badges: NavBadgeCounts }) {
  const { t } = useTranslation("nav")
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const modules = useModules()
  const items = MOBILE_NAV.filter((item) =>
    isVisible(item, () => true, modules, badges)
  )

  return (
    <nav
      aria-label={t("primary")}
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm md:hidden"
    >
      <ul
        className="grid"
        style={{
          gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`,
        }}
      >
        {items.map((item) => {
          const active =
            item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)
          const badge = item.badgeKey ? badges[item.badgeKey] : undefined
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                className={cn(
                  "relative flex min-h-14 flex-col items-center justify-center gap-1 text-xs",
                  active ? "text-[var(--brand-ink)]" : "text-muted-foreground"
                )}
              >
                <item.icon className="size-5" />
                {t(item.labelKey)}
                {badge ? (
                  <span className="absolute top-2 right-[calc(50%-1.25rem)] flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-medium text-primary-foreground">
                    {badge}
                  </span>
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
