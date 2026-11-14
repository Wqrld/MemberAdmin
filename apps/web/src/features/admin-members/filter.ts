/**
 * The advanced-filter builder model and its mapping to the filter-language JSON
 * (`docs/filter-language.md`). The builder is a tree of groups (and/or, optionally
 * negated) and leaves (field, operator, value); `toFilter` drops incomplete leaves
 * so a half-filled row never reaches the API.
 */
import type { MemberFilter } from "@memberadmin/contracts"

export type FieldKind =
  | "enum"
  | "q"
  | "text"
  | "date"
  | "boolean"
  | "consent"
  | "custom"
  | "raw"

export type EnumSource = "status" | "tierId" | "groupId" | "committeeId"

export const ENUM_FIELDS: EnumSource[] = [
  "status",
  "tierId",
  "groupId",
  "committeeId",
]
export const TEXT_FIELDS = [
  "email",
  "firstName",
  "lastName",
  "phone",
  "city",
  "postalCode",
  "country",
  "studentNumber",
  "institution",
] as const
export const DATE_FIELDS = [
  "joinedAt",
  "leftAt",
  "createdAt",
  "dateOfBirth",
] as const
export const BOOLEAN_FIELDS = [
  "overdue",
  "hasIban",
  "photoConsent",
  "hasMembership",
  "autoDeactivated",
] as const
export const CONSENT_PURPOSES = [
  "NEWSLETTER",
  "PHOTO",
  "PARTNER_MAILINGS",
  "DATA_SHARING",
] as const

export const TEXT_OPS = [
  "eq",
  "ne",
  "contains",
  "startsWith",
  "in",
  "notIn",
  "isNull",
  "isNotNull",
] as const
export const DATE_OPS = [
  "eq",
  "before",
  "onOrBefore",
  "after",
  "onOrAfter",
  "between",
  "isNull",
  "isNotNull",
] as const
export const CUSTOM_OPS = [
  "eq",
  "ne",
  "contains",
  "isNull",
  "isNotNull",
] as const

export function fieldKind(field: string): FieldKind {
  if ((ENUM_FIELDS as string[]).includes(field)) return "enum"
  if (field === "q") return "q"
  if ((TEXT_FIELDS as readonly string[]).includes(field)) return "text"
  if ((DATE_FIELDS as readonly string[]).includes(field)) return "date"
  if ((BOOLEAN_FIELDS as readonly string[]).includes(field)) return "boolean"
  if (field === "consent") return "consent"
  if (field.startsWith("custom.")) return "custom"
  return "raw"
}

export function opsFor(kind: FieldKind): readonly string[] {
  switch (kind) {
    case "enum":
      return ["in", "notIn"]
    case "q":
      return ["contains"]
    case "text":
      return TEXT_OPS
    case "date":
      return DATE_OPS
    case "boolean":
      return ["eq"]
    case "consent":
      return ["given", "notGiven"]
    case "custom":
      return CUSTOM_OPS
    default:
      return []
  }
}

export function opNeedsValue(op: string): boolean {
  return op !== "isNull" && op !== "isNotNull"
}

export interface BLeaf {
  type: "leaf"
  id: string
  negate: boolean
  field: string
  op: string
  value: unknown
}
export interface BGroup {
  type: "group"
  id: string
  negate: boolean
  mode: "and" | "or"
  children: BNode[]
}
export type BNode = BLeaf | BGroup

let counter = 0
export function nextId(): string {
  counter += 1
  return `n${counter}`
}

export function emptyGroup(mode: "and" | "or" = "and"): BGroup {
  return { type: "group", id: nextId(), negate: false, mode, children: [] }
}

/** A fresh leaf with sensible defaults for the field. */
export function newLeaf(field = "status"): BLeaf {
  const kind = fieldKind(field)
  return {
    type: "leaf",
    id: nextId(),
    negate: false,
    field,
    op: opsFor(kind)[0] ?? "eq",
    value: defaultValue(kind, opsFor(kind)[0] ?? "eq"),
  }
}

export function defaultValue(kind: FieldKind, op: string): unknown {
  if (!opNeedsValue(op)) return undefined
  if (kind === "enum") return []
  if (kind === "boolean") return true
  if (kind === "date") return op === "between" ? ["", ""] : ""
  if (kind === "consent") return "NEWSLETTER"
  if (kind === "text" && (op === "in" || op === "notIn")) return ""
  return ""
}

function leafToJson(leaf: BLeaf): MemberFilter | null {
  const kind = fieldKind(leaf.field)
  const { field, op, value } = leaf
  if (kind === "raw") {
    try {
      return { field, ...JSON.parse(String(value)) } as MemberFilter
    } catch {
      return null
    }
  }
  if (kind === "boolean") {
    return { field, op: "eq", value: value !== false } as MemberFilter
  }
  if (!opNeedsValue(op)) return { field, op } as MemberFilter
  if (kind === "enum") {
    const list = Array.isArray(value) ? value : []
    return list.length > 0 ? ({ field, op, value: list } as MemberFilter) : null
  }
  if (kind === "date") {
    if (op === "between") {
      const pair = Array.isArray(value) ? (value as string[]) : []
      return pair[0] && pair[1]
        ? ({ field, op, value: [pair[0], pair[1]] } as unknown as MemberFilter)
        : null
    }
    return typeof value === "string" && value
      ? ({ field, op, value } as MemberFilter)
      : null
  }
  if (kind === "text" && (op === "in" || op === "notIn")) {
    const list = (Array.isArray(value) ? value : String(value ?? "").split(","))
      .map((item) => String(item).trim())
      .filter(Boolean)
    return list.length > 0 ? ({ field, op, value: list } as MemberFilter) : null
  }
  if (kind === "consent")
    return { field, op, value: String(value) } as MemberFilter
  const text = String(value ?? "").trim()
  return text ? ({ field, op, value: text } as MemberFilter) : null
}

function nodeToJson(node: BNode): MemberFilter | null {
  if (node.type === "leaf") {
    const json = leafToJson(node)
    if (!json) return null
    return node.negate ? { not: json } : json
  }
  const children = node.children
    .map(nodeToJson)
    .filter((child): child is MemberFilter => child !== null)
  if (children.length === 0) return null
  const body: MemberFilter =
    node.mode === "and" ? { and: children } : { or: children }
  return node.negate ? { not: body } : body
}

/** The complete conditions of the builder, or null when there are none. */
export function toFilter(root: BGroup): MemberFilter | null {
  return nodeToJson(root)
}

export function countLeaves(node: BNode): number {
  return node.type === "leaf"
    ? 1
    : node.children.reduce((sum, child) => sum + countLeaves(child), 0)
}

function leafFromJson(json: Record<string, unknown>, negate: boolean): BLeaf {
  const field = String(json.field)
  const op = String(json.op ?? "eq")
  const kind = fieldKind(field)
  let value: unknown = json.value
  if (kind === "text" && Array.isArray(value)) value = value.join(", ")
  if (kind === "boolean") value = json.value !== false
  if (kind === "raw") value = JSON.stringify({ op, value: json.value })
  return { type: "leaf", id: nextId(), negate, field, op, value }
}

function nodeFromJson(json: unknown, negate = false): BNode {
  const record = (json ?? {}) as Record<string, unknown>
  if ("not" in record) {
    const inner = nodeFromJson(record.not, !negate)
    return inner
  }
  for (const mode of ["and", "or"] as const) {
    if (Array.isArray(record[mode])) {
      return {
        type: "group",
        id: nextId(),
        negate,
        mode,
        children: (record[mode] as unknown[]).map((child) =>
          nodeFromJson(child)
        ),
      }
    }
  }
  return leafFromJson(record, negate)
}

/** Parse stored JSON back into builder state; always yields a root group. */
export function fromFilter(json: unknown): BGroup {
  const node = nodeFromJson(json)
  if (node.type === "group" && !node.negate) return node
  return { ...emptyGroup(), children: [node] }
}

export function parseFilterParam(raw: string | undefined): BGroup {
  if (!raw) return emptyGroup()
  try {
    return fromFilter(JSON.parse(raw))
  } catch {
    return emptyGroup()
  }
}

export interface QuickFilters {
  q?: string | undefined
  status: string[]
  tier: string[]
  group: string[]
  committee: string[]
  overdue: boolean
}

/** Quick filters and the advanced builder, combined into the one filter every endpoint takes. */
export function effectiveFilter(
  quick: QuickFilters,
  advanced: MemberFilter | null
): MemberFilter | undefined {
  const nodes: MemberFilter[] = []
  if (quick.q?.trim())
    nodes.push({ field: "q", op: "contains", value: quick.q.trim() })
  if (quick.status.length)
    nodes.push({
      field: "status",
      op: "in",
      value: quick.status,
    } as MemberFilter)
  if (quick.tier.length)
    nodes.push({ field: "tierId", op: "in", value: quick.tier } as MemberFilter)
  if (quick.group.length)
    nodes.push({
      field: "groupId",
      op: "in",
      value: quick.group,
    } as MemberFilter)
  if (quick.committee.length)
    nodes.push({
      field: "committeeId",
      op: "in",
      value: quick.committee,
    } as MemberFilter)
  if (quick.overdue)
    nodes.push({ field: "overdue", op: "eq", value: true } as MemberFilter)
  if (advanced) nodes.push(advanced)
  if (nodes.length === 0) return undefined
  return nodes.length === 1 ? nodes[0]! : { and: nodes }
}
