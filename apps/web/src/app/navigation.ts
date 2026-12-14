/**
 * The navigation tree.
 *
 * Gated on permissions, never on role names: a treasurer and a trainer are the
 * same code path with different `PERMISSIONS`, and a custom role holding an
 * arbitrary subset must produce a sensible sidebar without anyone editing this
 * file. A section with no visible items disappears entirely.
 *
 * Note `ACTIVITIES_READ` is deliberately *not* what gates activity management —
 * the seeded member role holds it. Managing needs `ACTIVITIES_WRITE`.
 */
import {
  Banknote,
  BanknoteArrowUp,
  Blocks,
  Calculator,
  CalendarClock,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Database,
  Download,
  FileSpreadsheet,
  Globe,
  HandCoins,
  Handshake,
  House,
  KeyRound,
  Landmark,
  LayoutDashboard,
  Layers,
  ListPlus,
  Mail,
  Megaphone,
  Palette,
  Receipt,
  ReceiptEuro,
  ReceiptText,
  Rocket,
  ScanLine,
  ScrollText,
  Settings,
  ShieldCheck,
  Signature,
  Tags,
  Ticket,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  UserCog,
  UserRound,
  Users,
  Wallet,
  Webhook,
} from "lucide-react"
import { PERMISSIONS, type Permission } from "@memberadmin/contracts"

/**
 * Every route the shell can link to. Kept as a union rather than `string` so a
 * typo in the navigation tree is a compile error, and so the router and the
 * navigation cannot drift apart.
 */
export type RoutePath =
  | "/"
  | "/agenda"
  | "/payments"
  | "/expenses"
  | "/committees"
  | "/teams"
  | "/tickets"
  | "/scan"
  | "/profile"
  | "/profile/calendar"
  | "/profile/notifications"
  | "/profile/consent"
  | "/profile/mandate"
  | "/profile/resign"
  | "/admin"
  | "/admin/setup"
  | "/admin/members"
  | "/admin/members/approvals"
  | "/admin/members/import"
  | "/admin/members/trash"
  | "/admin/activities"
  | "/admin/finance"
  | "/admin/finance/debtors"
  | "/admin/finance/invoices"
  | "/admin/finance/runs"
  | "/admin/finance/tab"
  | "/admin/finance/dues"
  | "/admin/finance/tiers"
  | "/admin/finance/mandates"
  | "/admin/finance/collections"
  | "/admin/finance/bank"
  | "/admin/finance/expenses"
  | "/admin/finance/expenses/categories"
  | "/admin/finance/payouts"
  | "/admin/campaigns"
  | "/admin/committees"
  | "/admin/teams"
  | "/admin/groups"
  | "/admin/roles"
  | "/admin/sponsors"
  | "/admin/settings"
  | "/admin/settings/modules"
  | "/admin/settings/signup-forms"
  | "/admin/settings/member-fields"
  | "/admin/settings/branding"
  | "/admin/settings/billing"
  | "/admin/custom-fields"
  | "/admin/settings/email-templates"
  | "/admin/settings/board"
  | "/admin/settings/data"
  | "/admin/settings/api-keys"
  | "/admin/settings/webhooks"
  | "/admin/settings/domains"
  | "/admin/exports"
  | "/admin/audit"

export interface NavItem {
  /** Key into the `nav` i18n namespace. */
  labelKey: string
  to: RoutePath
  icon: React.ComponentType<{ className?: string }>
  /** Visible when the member holds at least one of these. Absent = always visible. */
  permission?: Permission | Permission[]
  /** Key into the badge counts the sidebar is given (e.g. open charges). */
  badgeKey?: "openCharges" | "pendingApprovals"
  /** Hidden until the member has at least this many of the thing (e.g. teams). */
  showWhen?: "hasTeams" | "hasTickets" | "canCheckIn"
  /**
   * A one-off task reached from a button on its parent page, not a place to
   * visit: kept here for permissions and search, left out of the sidebar.
   */
  hideInSidebar?: boolean
}

export interface NavSection {
  labelKey: string
  items: NavItem[]
}

export const NAV_SECTIONS: NavSection[] = [
  {
    labelKey: "sections.forYou",
    items: [
      { labelKey: "home", to: "/", icon: House },
      { labelKey: "agenda", to: "/agenda", icon: CalendarDays },
      {
        labelKey: "payments",
        to: "/payments",
        icon: Wallet,
        badgeKey: "openCharges",
      },
      {
        labelKey: "expenses",
        to: "/expenses",
        icon: ReceiptEuro,
        permission: PERMISSIONS.EXPENSES_SUBMIT,
      },
      { labelKey: "teams", to: "/teams", icon: Trophy, showWhen: "hasTeams" },
      {
        labelKey: "tickets",
        to: "/tickets",
        icon: Ticket,
        showWhen: "hasTickets",
      },
      // Shown when the API lists an activity this person may check in for (permissions or a committee seat).
      { labelKey: "scan", to: "/scan", icon: ScanLine, showWhen: "canCheckIn" },
      {
        labelKey: "committees",
        to: "/committees",
        icon: Users,
        permission: PERMISSIONS.COMMITTEES_READ,
      },
      { labelKey: "profile", to: "/profile", icon: UserRound },
    ],
  },
  {
    labelKey: "sections.manage",
    items: [
      {
        labelKey: "admin",
        to: "/admin",
        icon: LayoutDashboard,
        permission: [
          PERMISSIONS.MEMBERS_READ,
          PERMISSIONS.ACTIVITIES_WRITE,
          PERMISSIONS.PAYMENTS_READ,
          PERMISSIONS.SETTINGS_MANAGE,
          PERMISSIONS.EXPENSES_MANAGE,
        ],
      },
      {
        labelKey: "admin-setup",
        to: "/admin/setup",
        icon: Rocket,
        permission: PERMISSIONS.SETTINGS_MANAGE,
      },
      {
        labelKey: "admin-members",
        to: "/admin/members",
        icon: Users,
        permission: PERMISSIONS.MEMBERS_READ,
      },
      {
        labelKey: "admin-members-approvals",
        to: "/admin/members/approvals",
        icon: UserCheck,
        permission: PERMISSIONS.MEMBERS_APPROVE,
        badgeKey: "pendingApprovals",
      },
      {
        labelKey: "admin-members-import",
        to: "/admin/members/import",
        icon: Upload,
        permission: PERMISSIONS.MEMBERS_WRITE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-activities",
        to: "/admin/activities",
        icon: CalendarDays,
        permission: PERMISSIONS.ACTIVITIES_WRITE,
      },
      {
        labelKey: "admin-campaigns",
        to: "/admin/campaigns",
        icon: Megaphone,
        permission: PERMISSIONS.COMMUNICATIONS_SEND,
      },
    ],
  },
  {
    labelKey: "sections.finance",
    items: [
      {
        labelKey: "admin-finance",
        to: "/admin/finance",
        icon: Banknote,
        permission: PERMISSIONS.PAYMENTS_READ,
      },
      {
        labelKey: "admin-finance-debtors",
        to: "/admin/finance/debtors",
        icon: CircleAlert,
        permission: PERMISSIONS.PAYMENTS_READ,
      },
      {
        labelKey: "admin-finance-invoices",
        to: "/admin/finance/invoices",
        icon: Receipt,
        permission: PERMISSIONS.PAYMENTS_READ,
      },
      {
        labelKey: "admin-finance-runs",
        to: "/admin/finance/runs",
        icon: CalendarClock,
        permission: PERMISSIONS.PAYMENTS_MANAGE,
      },
      {
        labelKey: "admin-finance-tab",
        to: "/admin/finance/tab",
        icon: ReceiptText,
        permission: PERMISSIONS.PAYMENTS_READ,
      },
      {
        labelKey: "admin-finance-collections",
        to: "/admin/finance/collections",
        icon: Landmark,
        permission: PERMISSIONS.PAYMENTS_MANAGE,
      },
      {
        labelKey: "admin-finance-bank",
        to: "/admin/finance/bank",
        icon: FileSpreadsheet,
        permission: PERMISSIONS.PAYMENTS_MANAGE,
      },
      {
        labelKey: "admin-finance-expenses",
        to: "/admin/finance/expenses",
        icon: HandCoins,
        permission: PERMISSIONS.EXPENSES_MANAGE,
      },
      {
        labelKey: "admin-finance-payouts",
        to: "/admin/finance/payouts",
        icon: BanknoteArrowUp,
        permission: PERMISSIONS.EXPENSES_MANAGE,
      },
      {
        labelKey: "admin-finance-expense-categories",
        to: "/admin/finance/expenses/categories",
        icon: Tags,
        permission: PERMISSIONS.EXPENSES_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-finance-mandates",
        to: "/admin/finance/mandates",
        icon: Signature,
        permission: PERMISSIONS.PAYMENTS_READ,
      },
      {
        labelKey: "admin-finance-dues",
        to: "/admin/finance/dues",
        icon: Calculator,
        permission: PERMISSIONS.MEMBERSHIPS_MANAGE,
      },
    ],
  },
  {
    labelKey: "sections.association",
    items: [
      {
        labelKey: "admin-committees",
        to: "/admin/committees",
        icon: Users,
        permission: PERMISSIONS.COMMITTEES_WRITE,
      },
      {
        labelKey: "admin-teams",
        to: "/admin/teams",
        icon: Trophy,
        permission: PERMISSIONS.GROUPS_WRITE,
      },
      {
        labelKey: "admin-finance-tiers",
        to: "/admin/finance/tiers",
        icon: Layers,
        permission: PERMISSIONS.MEMBERSHIPS_MANAGE,
      },
      {
        labelKey: "admin-groups",
        to: "/admin/groups",
        icon: Tags,
        permission: PERMISSIONS.GROUPS_WRITE,
      },
      {
        labelKey: "admin-roles",
        to: "/admin/roles",
        icon: ShieldCheck,
        permission: PERMISSIONS.ROLES_MANAGE,
      },
      {
        labelKey: "admin-settings-board",
        to: "/admin/settings/board",
        icon: UserCog,
        permission: PERMISSIONS.ROLES_MANAGE,
      },
      {
        labelKey: "admin-sponsors",
        to: "/admin/sponsors",
        icon: Handshake,
        permission: PERMISSIONS.SETTINGS_MANAGE,
      },
    ],
  },
  {
    labelKey: "sections.platform",
    items: [
      {
        labelKey: "admin-settings",
        to: "/admin/settings",
        icon: Settings,
        permission: PERMISSIONS.SETTINGS_MANAGE,
      },
      {
        labelKey: "admin-settings-modules",
        to: "/admin/settings/modules",
        icon: Blocks,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-branding",
        to: "/admin/settings/branding",
        icon: Palette,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-domains",
        to: "/admin/settings/domains",
        icon: Globe,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-billing",
        to: "/admin/settings/billing",
        icon: Landmark,
        permission: [PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.PAYMENTS_MANAGE],
        hideInSidebar: true,
      },
      {
        labelKey: "admin-custom-fields",
        to: "/admin/custom-fields",
        icon: ListPlus,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-signup-forms",
        to: "/admin/settings/signup-forms",
        icon: ClipboardList,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-email-templates",
        to: "/admin/settings/email-templates",
        icon: Mail,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-api-keys",
        to: "/admin/settings/api-keys",
        icon: KeyRound,
        permission: PERMISSIONS.API_KEYS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-settings-webhooks",
        to: "/admin/settings/webhooks",
        icon: Webhook,
        permission: PERMISSIONS.WEBHOOKS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-exports",
        to: "/admin/exports",
        icon: Download,
        permission: PERMISSIONS.MEMBERS_EXPORT,
      },
      {
        labelKey: "admin-settings-data",
        to: "/admin/settings/data",
        icon: Database,
        permission: PERMISSIONS.SETTINGS_MANAGE,
        hideInSidebar: true,
      },
      {
        labelKey: "admin-members-trash",
        to: "/admin/members/trash",
        icon: Trash2,
        permission: PERMISSIONS.MEMBERS_DELETE,
      },
      {
        labelKey: "admin-audit",
        to: "/admin/audit",
        icon: ScrollText,
        permission: PERMISSIONS.AUDIT_READ,
      },
    ],
  },
]

/** The member-facing bottom bar on mobile: the three things members actually do. */
export const MOBILE_NAV: NavItem[] = [
  { labelKey: "home", to: "/", icon: House },
  { labelKey: "agenda", to: "/agenda", icon: CalendarDays },
  { labelKey: "teams", to: "/teams", icon: Trophy, showWhen: "hasTeams" },
  {
    labelKey: "payments",
    to: "/payments",
    icon: Wallet,
    badgeKey: "openCharges",
  },
  { labelKey: "profile", to: "/profile", icon: UserRound },
]

/** The member area is the first section; everything after it is board tooling. */
export const MEMBER_SECTIONS = NAV_SECTIONS.slice(0, 1)
export const ADMIN_SECTIONS = NAV_SECTIONS.slice(1)

/** Every permission that unlocks at least one admin destination. */
export const ADMIN_PERMISSIONS: Permission[] = [
  ...new Set(
    ADMIN_SECTIONS.flatMap((section) =>
      section.items.flatMap((item) =>
        item.permission
          ? Array.isArray(item.permission)
            ? item.permission
            : [item.permission]
          : []
      )
    )
  ),
]

/** The permission a route needs, read from the navigation so the two cannot drift. */
export function permissionForPath(
  path: RoutePath
): Permission | Permission[] | undefined {
  for (const section of NAV_SECTIONS) {
    const item = section.items.find((candidate) => candidate.to === path)
    if (item) return item.permission
  }
  return undefined
}

/**
 * The nav entry a path belongs to: an exact match, else the longest entry it
 * lives under (`/admin/finance/debtors` is Debiteuren, not Overzicht or Beheer).
 * `/` and `/admin` only match themselves.
 */
export function matchNavItem(
  pathname: string
): { section: NavSection; item: NavItem } | null {
  let best: { section: NavSection; item: NavItem } | null = null
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      const hit =
        pathname === item.to ||
        (item.to !== "/" &&
          item.to !== "/admin" &&
          pathname.startsWith(`${item.to}/`))
      if (hit && (!best || item.to.length > best.item.to.length))
        best = { section, item }
    }
  }
  return best
}
