import * as React from "react"
import { Link, useLocation, useNavigate } from "@tanstack/react-router"
import type { LucideIcon } from "lucide-react"
import { isRouteEnabled, useModules } from "@/app/modules"
import { NativeSelect } from "@/components/ui/native-select"
import { cn } from "@/lib/utils"

export type SectionNavItem = {
  to: string
  label: string
  icon?: LucideIcon
  /** Heading shown above the first item of each run of items with the same group. */
  group?: string
  /** Rarely used or irreversible: shown last, set apart, in the destructive colour. */
  danger?: boolean
}

/** Consecutive items sharing a group, in order. */
function grouped(items: readonly SectionNavItem[]) {
  const runs: { group?: string; items: SectionNavItem[] }[] = []
  for (const item of items) {
    const last = runs[runs.length - 1]
    if (last && last.group === item.group) last.items.push(item)
    else runs.push({ group: item.group, items: [item] })
  }
  return runs
}

function isActive(pathname: string, to: string) {
  return pathname.replace(/\/$/, "") === to
}

/**
 * Navigation between the sibling pages of one section (profile, settings).
 *
 * - From `lg`: a vertical list that is always fully visible, so the current page
 *   is never off-screen. Active = filled background + semibold + aria-current.
 * - Below `lg`: one native select that names the current page, so there is
 *   nothing to scroll and the OS picker does the work on a phone.
 */
export function SectionNav({
  label,
  items: allItems,
}: {
  label: string
  items: readonly SectionNavItem[]
}) {
  // Pages of a module the association switched off are not offered.
  const modules = useModules()
  const items = allItems.filter((item) => isRouteEnabled(modules, item.to))
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const id = React.useId()
  const current = items.find((item) => isActive(pathname, item.to))
  const regular = items.filter((item) => !item.danger)
  const danger = items.filter((item) => item.danger)

  return (
    <div className="lg:sticky lg:top-6 lg:self-start">
      <div className="lg:hidden">
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
        <NativeSelect
          id={id}
          value={current?.to ?? ""}
          onChange={(event) => void navigate({ to: event.target.value })}
          className="h-11 text-base font-medium"
        >
          {current ? null : <option value="" disabled />}
          {grouped(items).map((run) =>
            run.group ? (
              <optgroup key={run.group} label={run.group}>
                {run.items.map((item) => (
                  <option key={item.to} value={item.to}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ) : (
              run.items.map((item) => (
                <option key={item.to} value={item.to}>
                  {item.label}
                </option>
              ))
            )
          )}
        </NativeSelect>
      </div>

      <nav aria-label={label} className="hidden lg:block">
        {grouped(regular).map((run, index) => (
          <div
            key={run.group ?? index}
            className={index > 0 ? "mt-4" : undefined}
          >
            {run.group ? (
              <p className="px-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {run.group}
              </p>
            ) : null}
            <NavList items={run.items} pathname={pathname} />
          </div>
        ))}
        {danger.length ? (
          <div className="mt-3 border-t pt-3">
            <NavList items={danger} pathname={pathname} />
          </div>
        ) : null}
      </nav>
    </div>
  )
}

function NavList({
  items,
  pathname,
}: {
  items: readonly SectionNavItem[]
  pathname: string
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => {
        const Icon = item.icon
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              activeOptions={{ exact: true }}
              aria-current={isActive(pathname, item.to) ? "page" : undefined}
              className={cn(
                "flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-sm font-medium transition-colors",
                "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                item.danger && "hover:text-destructive",
                // Attribute variants outrank the base classes regardless of CSS order.
                "aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
                item.danger && "aria-[current=page]:text-destructive"
              )}
            >
              {Icon ? <Icon aria-hidden className="size-4 shrink-0" /> : null}
              <span className="truncate">{item.label}</span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
