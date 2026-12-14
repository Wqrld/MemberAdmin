import {
  CreditCard,
  Database,
  Globe,
  KeyRound,
  ListChecks,
  Mail,
  Palette,
  Settings,
  TextCursorInput,
  Webhook,
  ClipboardList,
  Blocks,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { SectionNav, type SectionNavItem } from "@/components/section-nav"

/** Navigation across the association settings pages, grouped by what they are about. */
export function SettingsNav() {
  const { t } = useTranslation("admin-settings")
  const g = (key: string) => t(`nav.groups.${key}`)
  const items: SectionNavItem[] = [
    {
      to: "/admin/settings",
      label: t("nav.general"),
      icon: Settings,
      group: g("association"),
    },
    {
      to: "/admin/settings/modules",
      label: t("nav.modules"),
      icon: Blocks,
      group: g("association"),
    },
    {
      to: "/admin/settings/branding",
      label: t("nav.branding"),
      icon: Palette,
      group: g("association"),
    },
    {
      to: "/admin/settings/domains",
      label: t("nav.domains"),
      icon: Globe,
      group: g("association"),
    },
    {
      to: "/admin/settings/signup-forms",
      label: t("nav.forms"),
      icon: ClipboardList,
      group: g("members"),
    },
    {
      to: "/admin/settings/member-fields",
      label: t("nav.memberFields"),
      icon: ListChecks,
      group: g("members"),
    },
    {
      to: "/admin/custom-fields",
      label: t("nav.fields"),
      icon: TextCursorInput,
      group: g("members"),
    },
    {
      to: "/admin/settings/billing",
      label: t("nav.billing"),
      icon: CreditCard,
      group: g("money"),
    },
    {
      to: "/admin/settings/email-templates",
      label: t("nav.templates"),
      icon: Mail,
      group: g("money"),
    },
    {
      to: "/admin/settings/data",
      label: t("nav.data"),
      icon: Database,
      group: g("developers"),
    },
    {
      to: "/admin/settings/api-keys",
      label: t("nav.apiKeys"),
      icon: KeyRound,
      group: g("developers"),
    },
    {
      to: "/admin/settings/webhooks",
      label: t("nav.webhooks"),
      icon: Webhook,
      group: g("developers"),
    },
  ]
  return <SectionNav label={t("nav.label")} items={items} />
}
