import {
  PERMISSIONS,
  type MemberFilter,
  type Permission,
} from "@memberadmin/contracts"

/** Display order and grouping of the permission vocabulary. */
export const PERMISSION_GROUPS: { key: string; permissions: Permission[] }[] = [
  {
    key: "members",
    permissions: [
      PERMISSIONS.MEMBERS_READ,
      PERMISSIONS.MEMBERS_WRITE,
      PERMISSIONS.MEMBERS_APPROVE,
      PERMISSIONS.MEMBERS_DELETE,
      PERMISSIONS.MEMBERS_EXPORT,
    ],
  },
  {
    key: "structure",
    permissions: [
      PERMISSIONS.ROLES_MANAGE,
      PERMISSIONS.COMMITTEES_READ,
      PERMISSIONS.COMMITTEES_WRITE,
      PERMISSIONS.GROUPS_WRITE,
    ],
  },
  {
    key: "activities",
    permissions: [
      PERMISSIONS.ACTIVITIES_READ,
      PERMISSIONS.ACTIVITIES_WRITE,
      PERMISSIONS.ACTIVITIES_PUBLISH,
      PERMISSIONS.SIGNUPS_READ,
      PERMISSIONS.SIGNUPS_MANAGE,
    ],
  },
  {
    key: "finance",
    permissions: [
      PERMISSIONS.PAYMENTS_READ,
      PERMISSIONS.PAYMENTS_MANAGE,
      PERMISSIONS.MEMBERSHIPS_MANAGE,
    ],
  },
  { key: "communication", permissions: [PERMISSIONS.COMMUNICATIONS_SEND] },
  {
    key: "platform",
    permissions: [
      PERMISSIONS.SETTINGS_MANAGE,
      PERMISSIONS.API_KEYS_MANAGE,
      PERMISSIONS.WEBHOOKS_MANAGE,
      PERMISSIONS.AUDIT_READ,
    ],
  },
]

/** i18next treats `:` as a namespace separator, so keys use `_`. */
export const permKey = (permission: string) => permission.replace(":", "_")

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}

export interface DiffRow {
  field: string
  before?: string
  after?: string
}

const show = (value: unknown): string =>
  value === null
    ? "—"
    : typeof value === "string"
      ? value
      : JSON.stringify(value)

/** Field-by-field before/after from the raw JSON blobs; unchanged fields are dropped. */
export function diffRows(before: unknown, after: unknown): DiffRow[] {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value)
  const left = isObject(before) ? before : undefined
  const right = isObject(after) ? after : undefined
  if (!left && !right) {
    return (before !== undefined && before !== null) ||
      (after !== undefined && after !== null)
      ? [
          {
            field: "value",
            ...(before !== undefined && before !== null
              ? { before: show(before) }
              : {}),
            ...(after !== undefined && after !== null
              ? { after: show(after) }
              : {}),
          },
        ]
      : []
  }
  const fields = [
    ...new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]),
  ]
  const rows: DiffRow[] = []
  for (const field of fields) {
    const b = left?.[field]
    const a = right?.[field]
    if (JSON.stringify(b) === JSON.stringify(a)) continue
    rows.push({
      field,
      ...(left && field in left ? { before: show(b) } : {}),
      ...(right && field in right ? { after: show(a) } : {}),
    })
  }
  return rows
}

export const roleFilter = (roleId: string): MemberFilter => ({
  and: [{ field: "roleId", op: "in", value: [roleId] }],
})

export function statusVariant(
  status: string
): "default" | "secondary" | "destructive" | "outline" {
  if (status === "COMPLETED") return "default"
  if (status === "FAILED") return "destructive"
  return "secondary"
}

/** System-written audit actor labels are stored in English; localise the known ones. */
export function auditActorLabel(
  t: (key: string, opts?: Record<string, unknown>) => string,
  label: string
): string {
  const opts = { ns: "admin-board" }
  if (label === "system" || label === "anonymous" || label === "platform") {
    return t(`audit.actorLabels.${label}`, opts)
  }
  const imp = /^Import (.+)$/.exec(label)
  if (imp) return t("audit.actorLabels.import", { ...opts, file: imp[1] })
  return label
}
