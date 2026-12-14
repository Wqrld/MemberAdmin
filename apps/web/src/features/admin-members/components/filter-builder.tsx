import * as React from "react"
import { Plus, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERMISSIONS } from "@memberadmin/contracts"
import { useSession } from "@/app/session"
import { useTenant } from "@/app/tenant"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { useCommitteeOptions, useGroupOptions, useTierOptions } from "../api"
import {
  BOOLEAN_FIELDS,
  CONSENT_PURPOSES,
  DATE_FIELDS,
  TEXT_FIELDS,
  defaultValue,
  emptyGroup,
  fieldKind,
  newLeaf,
  opNeedsValue,
  opsFor,
  type BGroup,
  type BLeaf,
  type BNode,
} from "../filter"
import { MEMBER_STATUSES } from "../lib"
import { MultiSelect, type Option } from "./multi-select"

const MAX_DEPTH = 4

type Sources = Record<"status" | "tierId" | "groupId" | "committeeId", Option[]>

function useSources(): Sources {
  const { t } = useTranslation("admin-members")
  const { can } = useSession()
  const groups = useGroupOptions()
  const committees = useCommitteeOptions(can(PERMISSIONS.COMMITTEES_READ))
  const tiers = useTierOptions(can(PERMISSIONS.MEMBERSHIPS_MANAGE))
  return React.useMemo(
    () => ({
      status: MEMBER_STATUSES.map((status) => ({
        value: status,
        label: t(`status.${status}`),
      })),
      tierId: (tiers.data ?? []).map((tier) => ({
        value: tier.id,
        label: tier.name,
      })),
      groupId: (groups.data ?? []).map((group) => ({
        value: group.id,
        label: group.name,
      })),
      committeeId: (committees.data ?? []).map((committee) => ({
        value: committee.id,
        label: committee.name,
      })),
    }),
    [t, tiers.data, groups.data, committees.data]
  )
}

function LeafEditor({
  leaf,
  sources,
  onChange,
  onRemove,
}: {
  leaf: BLeaf
  sources: Sources
  onChange: (leaf: BLeaf) => void
  onRemove: () => void
}) {
  const { t } = useTranslation("admin-members")
  const tenant = useTenant()
  const kind = fieldKind(leaf.field)
  const ops = opsFor(kind)
  const custom = tenant.customFields.find(
    (field) => `custom.${field.key}` === leaf.field
  )

  const setField = (field: string) => {
    const next = newLeaf(field)
    onChange({ ...next, id: leaf.id, negate: leaf.negate })
  }
  const setOp = (op: string) =>
    onChange({ ...leaf, op, value: defaultValue(kind, op) })

  let editor: React.ReactNode = null
  if (opNeedsValue(leaf.op)) {
    if (kind === "enum") {
      editor = (
        <MultiSelect
          label={t(`builder.fields.${leaf.field}`)}
          options={sources[leaf.field as keyof Sources] ?? []}
          value={Array.isArray(leaf.value) ? (leaf.value as string[]) : []}
          onChange={(value) => onChange({ ...leaf, value })}
        />
      )
    } else if (kind === "boolean") {
      editor = (
        <NativeSelect
          aria-label={t("builder.value")}
          value={leaf.value === false ? "false" : "true"}
          onChange={(event) =>
            onChange({ ...leaf, value: event.target.value === "true" })
          }
        >
          <option value="true">{t("builder.yes")}</option>
          <option value="false">{t("builder.no")}</option>
        </NativeSelect>
      )
    } else if (kind === "consent") {
      editor = (
        <NativeSelect
          aria-label={t("builder.value")}
          value={String(leaf.value ?? "")}
          onChange={(event) => onChange({ ...leaf, value: event.target.value })}
        >
          {CONSENT_PURPOSES.map((purpose) => (
            <option key={purpose} value={purpose}>
              {t(`builder.consent.${purpose}`)}
            </option>
          ))}
        </NativeSelect>
      )
    } else if (kind === "date" && leaf.op === "between") {
      const pair = Array.isArray(leaf.value)
        ? (leaf.value as string[])
        : ["", ""]
      editor = (
        <div className="flex items-center gap-2">
          <Input
            type="date"
            aria-label={t("builder.from")}
            value={pair[0] ?? ""}
            onChange={(event) =>
              onChange({ ...leaf, value: [event.target.value, pair[1] ?? ""] })
            }
          />
          <span className="text-sm text-muted-foreground">
            {t("builder.and")}
          </span>
          <Input
            type="date"
            aria-label={t("builder.to")}
            value={pair[1] ?? ""}
            onChange={(event) =>
              onChange({ ...leaf, value: [pair[0] ?? "", event.target.value] })
            }
          />
        </div>
      )
    } else if (kind === "date") {
      editor = (
        <Input
          type="date"
          aria-label={t("builder.value")}
          value={String(leaf.value ?? "")}
          onChange={(event) => onChange({ ...leaf, value: event.target.value })}
        />
      )
    } else if (
      kind === "custom" &&
      custom?.type === "SELECT" &&
      custom.options.length > 0
    ) {
      editor = (
        <NativeSelect
          aria-label={t("builder.value")}
          value={String(leaf.value ?? "")}
          onChange={(event) => onChange({ ...leaf, value: event.target.value })}
        >
          <option value="" />
          {custom.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </NativeSelect>
      )
    } else if (kind === "raw") {
      editor = (
        <Input
          aria-label={t("builder.value")}
          value={String(leaf.value ?? "")}
          onChange={(event) => onChange({ ...leaf, value: event.target.value })}
        />
      )
    } else {
      editor = (
        <Input
          aria-label={t("builder.value")}
          placeholder={
            kind === "text" && (leaf.op === "in" || leaf.op === "notIn")
              ? t("builder.listHint")
              : t("builder.value")
          }
          value={String(leaf.value ?? "")}
          onChange={(event) => onChange({ ...leaf, value: event.target.value })}
        />
      )
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-2">
      <div className="flex items-center gap-1.5">
        <Checkbox
          id={`neg-${leaf.id}`}
          checked={leaf.negate}
          onCheckedChange={(checked) =>
            onChange({ ...leaf, negate: !!checked })
          }
        />
        <Label htmlFor={`neg-${leaf.id}`} className="text-xs uppercase">
          {t("builder.not")}
        </Label>
      </div>
      <div className="min-w-40 flex-1 sm:flex-none">
        <NativeSelect
          aria-label={t("builder.field")}
          value={leaf.field}
          onChange={(event) => setField(event.target.value)}
        >
          {kind === "raw" ? (
            <option value={leaf.field}>{leaf.field}</option>
          ) : null}
          <optgroup label={t("builder.groups.membership")}>
            {["status", "tierId", "groupId", "committeeId"].map((field) => (
              <option key={field} value={field}>
                {t(`builder.fields.${field}`)}
              </option>
            ))}
            <option value="consent">{t("builder.fields.consent")}</option>
          </optgroup>
          <optgroup label={t("builder.groups.person")}>
            <option value="q">{t("builder.fields.q")}</option>
            {TEXT_FIELDS.map((field) => (
              <option key={field} value={field}>
                {t(`builder.fields.${field}`)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("builder.groups.dates")}>
            {DATE_FIELDS.map((field) => (
              <option key={field} value={field}>
                {t(`builder.fields.${field}`)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("builder.groups.flags")}>
            {BOOLEAN_FIELDS.map((field) => (
              <option key={field} value={field}>
                {t(`builder.fields.${field}`)}
              </option>
            ))}
          </optgroup>
          {tenant.customFields.length > 0 ? (
            <optgroup label={t("builder.groups.custom")}>
              {tenant.customFields.map((field) => (
                <option key={field.key} value={`custom.${field.key}`}>
                  {field.label}
                </option>
              ))}
            </optgroup>
          ) : null}
        </NativeSelect>
      </div>
      {ops.length > 1 ? (
        <div className="min-w-36 flex-1 sm:flex-none">
          <NativeSelect
            aria-label={t("builder.operator")}
            value={leaf.op}
            onChange={(event) => setOp(event.target.value)}
          >
            {ops.map((op) => (
              <option key={op} value={op}>
                {t(`builder.ops.${op}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      ) : kind !== "boolean" && kind !== "raw" ? (
        <span className="text-sm text-muted-foreground">
          {t(`builder.ops.${leaf.op}`)}
        </span>
      ) : null}
      {editor ? <div className="min-w-40 flex-1">{editor}</div> : null}
      <Button
        variant="ghost"
        size="icon"
        aria-label={t("builder.removeCondition")}
        onClick={onRemove}
        className="ml-auto"
      >
        <Trash2 />
      </Button>
    </div>
  )
}

function GroupEditor({
  group,
  depth,
  sources,
  onChange,
  onRemove,
}: {
  group: BGroup
  depth: number
  sources: Sources
  onChange: (group: BGroup) => void
  onRemove?: () => void
}) {
  const { t } = useTranslation("admin-members")
  const setChild = (index: number, child: BNode | null) =>
    onChange({
      ...group,
      children: group.children.flatMap((existing, i) =>
        i === index ? (child ? [child] : []) : [existing]
      ),
    })

  return (
    <div
      className={
        depth === 0
          ? "flex flex-col gap-2"
          : "flex flex-col gap-2 rounded-lg border border-dashed p-2 pl-3"
      }
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {depth > 0 ? (
          <div className="flex items-center gap-1.5">
            <Checkbox
              id={`neg-${group.id}`}
              checked={group.negate}
              onCheckedChange={(checked) =>
                onChange({ ...group, negate: !!checked })
              }
            />
            <Label htmlFor={`neg-${group.id}`} className="text-xs uppercase">
              {t("builder.not")}
            </Label>
          </div>
        ) : null}
        <span>{t("builder.match")}</span>
        <div className="w-32">
          <NativeSelect
            aria-label={t("builder.match")}
            value={group.mode}
            onChange={(event) =>
              onChange({ ...group, mode: event.target.value as "and" | "or" })
            }
          >
            <option value="and">{t("builder.all")}</option>
            <option value="or">{t("builder.any")}</option>
          </NativeSelect>
        </div>
        <span className="text-muted-foreground">{t("builder.ofThese")}</span>
        {onRemove ? (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={onRemove}
          >
            <Trash2 data-icon="inline-start" />
            {t("builder.removeGroup")}
          </Button>
        ) : null}
      </div>

      {group.children.map((child, index) =>
        child.type === "leaf" ? (
          <LeafEditor
            key={child.id}
            leaf={child}
            sources={sources}
            onChange={(next) => setChild(index, next)}
            onRemove={() => setChild(index, null)}
          />
        ) : (
          <GroupEditor
            key={child.id}
            group={child}
            depth={depth + 1}
            sources={sources}
            onChange={(next) => setChild(index, next)}
            onRemove={() => setChild(index, null)}
          />
        )
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange({ ...group, children: [...group.children, newLeaf()] })
          }
        >
          <Plus data-icon="inline-start" />
          {t("builder.addCondition")}
        </Button>
        {depth < MAX_DEPTH ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              onChange({
                ...group,
                children: [
                  ...group.children,
                  {
                    ...emptyGroup(group.mode === "and" ? "or" : "and"),
                    children: [newLeaf()],
                  },
                ],
              })
            }
          >
            <Plus data-icon="inline-start" />
            {t("builder.addGroup")}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Nested and/or/not conditions, producing the filter-language JSON via `toFilter`. */
export function FilterBuilder({
  root,
  onChange,
}: {
  root: BGroup
  onChange: (root: BGroup) => void
}) {
  const sources = useSources()
  return (
    <GroupEditor group={root} depth={0} sources={sources} onChange={onChange} />
  )
}
