import type { ModuleSet, Permission } from "@memberadmin/contracts"
import { isRouteEnabled } from "@/app/modules"
import type { NavItem } from "@/app/navigation"
import type { NavBadgeCounts } from "@/components/app-sidebar"

export function isVisible(
  item: NavItem,
  canAny: (...permissions: Permission[]) => boolean,
  modules: ModuleSet,
  flags: NavBadgeCounts = {}
): boolean {
  if (!isRouteEnabled(modules, item.to)) return false
  if (item.showWhen && !flags[item.showWhen]) return false
  if (!item.permission) return true
  return canAny(
    ...(Array.isArray(item.permission) ? item.permission : [item.permission])
  )
}
