import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import type { Permission } from "@memberadmin/contracts"
import { useTranslation } from "react-i18next"
import { isRouteEnabled, useModules } from "@/app/modules"
import { ADMIN_SECTIONS, MEMBER_SECTIONS } from "@/app/navigation"
import { useSession } from "@/app/session"
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"

/**
 * ⌘K navigation.
 *
 * Board members repeat the same handful of navigations all day, and the same
 * permission filter that builds the sidebar builds this list — a member never
 * sees an admin destination they would only be bounced from.
 *
 * Later this also searches members and activities server-side; for now it is
 * the navigation tree, which is already the majority of its value.
 */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { canAny } = useSession()
  const modules = useModules()

  const visible = (permission?: Permission | Permission[]) => {
    if (!permission) return true
    return canAny(...(Array.isArray(permission) ? permission : [permission]))
  }

  const go = React.useCallback(
    (to: string) => {
      onOpenChange(false)
      void navigate({ to })
    },
    [navigate, onOpenChange]
  )

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("shell.commandTitle")}
      description={t("shell.commandDescription")}
    >
      <CommandInput placeholder={t("shell.jumpTo")} />
      <CommandList>
        <CommandEmpty>{t("shell.nothingMatches")}</CommandEmpty>
        {[...MEMBER_SECTIONS, ...ADMIN_SECTIONS].map((section) => {
          const items = section.items.filter(
            (item) =>
              visible(item.permission) && isRouteEnabled(modules, item.to)
          )
          if (items.length === 0) return null
          return (
            <CommandGroup
              key={section.labelKey}
              heading={t(section.labelKey, { ns: "nav" })}
            >
              {items.map((item) => (
                <CommandItem
                  key={`${section.labelKey}-${item.to}`}
                  value={`${t(section.labelKey, { ns: "nav" })} ${t(item.labelKey, { ns: "nav" })}`}
                  onSelect={() => go(item.to)}
                >
                  <item.icon />
                  {t(item.labelKey, { ns: "nav" })}
                </CommandItem>
              ))}
            </CommandGroup>
          )
        })}
      </CommandList>
    </CommandDialog>
  )
}
