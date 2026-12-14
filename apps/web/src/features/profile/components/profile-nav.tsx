import {
  CalendarDays,
  FileCheck2,
  Landmark,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { SectionNav, type SectionNavItem } from "@/components/section-nav"

/** Navigation across the self-service pages (see SectionNav for the responsive behaviour). */
export function ProfileNav() {
  const { t } = useTranslation("profile")
  const items: SectionNavItem[] = [
    { to: "/profile", label: t("nav.details"), icon: UserRound },
    { to: "/profile/notifications", label: t("nav.notifications"), icon: Mail },
    { to: "/profile/calendar", label: t("nav.calendar"), icon: CalendarDays },
    { to: "/profile/security", label: t("nav.security"), icon: ShieldCheck },
    { to: "/profile/mandate", label: t("nav.mandate"), icon: Landmark },
    { to: "/profile/consent", label: t("nav.consent"), icon: FileCheck2 },
    {
      to: "/profile/resign",
      label: t("nav.resign"),
      icon: LogOut,
      danger: true,
    },
  ]
  return <SectionNav label={t("nav.label")} items={items} />
}
