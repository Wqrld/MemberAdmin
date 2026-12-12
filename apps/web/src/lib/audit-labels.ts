import type { TFunction } from "i18next"

/**
 * Readable audit actions, shared by the admin overview and the audit log. The labels live in the
 * `admin-settings` namespace (`overview.audit.*`); callers must load it, e.g.
 * `useTranslation(["admin-board", "admin-settings"])`.
 *
 * "member.created_by_import" -> "Lid aangemaakt via import"; unknown actions stay as written.
 */
export function auditActionLabel(t: TFunction, action: string): string {
  const ns = "admin-settings"
  const [entity, ...rest] = action.split(".")
  const verb = rest.join(".")
  // Whole-action labels first, for verbs that read differently per entity.
  const full = verb
    ? t(`overview.audit.action.${entity}.${verb}`, { ns, defaultValue: "" })
    : ""
  if (full) return full
  const entityLabel = t(`overview.audit.entity.${entity}`, {
    ns,
    defaultValue: "",
  })
  if (!verb) return entityLabel || action
  const verbLabel = t(`overview.audit.verb.${verb}`, { ns, defaultValue: "" })
  return entityLabel && verbLabel ? `${entityLabel} ${verbLabel}` : action
}
