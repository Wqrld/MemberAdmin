import { Link } from "@tanstack/react-router"
import { Bell, CalendarDays, ChevronRight, UserRound } from "lucide-react"
import { useTranslation } from "react-i18next"
import { isRouteEnabled, useModules } from "@/app/modules"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"

const LINKS = [
  { to: "/profile", icon: UserRound, key: "details" },
  { to: "/profile/calendar", icon: CalendarDays, key: "calendar" },
  { to: "/profile/notifications", icon: Bell, key: "notifications" },
] as const

export function QuickLinksCard() {
  const { t } = useTranslation("dashboard")
  const modules = useModules()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("membership.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ItemGroup className="gap-1">
          {LINKS.filter((link) => isRouteEnabled(modules, link.to)).map(
            (link) => (
              <Item
                key={link.to}
                className="px-0"
                render={<Link to={link.to} />}
              >
                <ItemMedia variant="icon">
                  <link.icon />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle>{t(`membership.${link.key}`)}</ItemTitle>
                  <ItemDescription className="truncate">
                    {t(`membership.${link.key}Body`)}
                  </ItemDescription>
                </ItemContent>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Item>
            )
          )}
        </ItemGroup>
      </CardContent>
    </Card>
  )
}
