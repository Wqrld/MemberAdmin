import * as React from "react"
import { useQueries } from "@tanstack/react-query"
import { UserPlus, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import type { CampaignAudienceInput } from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { NativeSelect } from "@/components/ui/native-select"
import { api } from "@/lib/api-client"
import { MemberPickerDialog } from "@/features/admin-members/components/member-picker"
import { MultiSelect } from "@/features/admin-members/components/multi-select"
import {
  useCommitteeOptions,
  useGroupOptions,
  useSavedFilters,
  type MemberDetailDto,
} from "@/features/admin-members/api"
import { MEMBER_STATUSES, memberFullName } from "@/features/admin-members/lib"

type Audience = Partial<CampaignAudienceInput>

/**
 * Who gets the mail. Two modes because the API treats them differently:
 * `memberIds` overrides every other selector, so mixing them would lie.
 */
export function AudiencePicker({
  value,
  onChange,
  disabled,
}: {
  value: Audience
  onChange: (next: Audience) => void
  disabled?: boolean
}) {
  const { t } = useTranslation(["admin-email", "admin-members"])
  const { tenantId } = useTenant()
  const groups = useGroupOptions()
  const committees = useCommitteeOptions()
  const saved = useSavedFilters()
  const [picking, setPicking] = React.useState(false)
  const [names, setNames] = React.useState<Record<string, string>>({})
  const mode = value.memberIds ? "members" : "filter"
  const ids = value.memberIds ?? []

  // Names of members chosen in an earlier session (a reopened draft only has ids).
  const unknown = ids.filter((id) => !names[id])
  const lookups = useQueries({
    queries: unknown.map((id) => ({
      queryKey: ["t", tenantId, "email", "member-name", id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<MemberDetailDto>(`/members/${id}`, { signal }),
      staleTime: 300_000,
      retry: false,
    })),
  })
  const resolved = (id: string) => {
    if (names[id]) return names[id]
    const index = unknown.indexOf(id)
    const data = lookups[index]?.data
    return data ? memberFullName(data) : t("audience.member")
  }

  const set = (patch: Audience) => onChange({ ...value, ...patch })

  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="audience-mode">{t("audience.mode")}</FieldLabel>
        <NativeSelect
          id="audience-mode"
          disabled={disabled}
          value={mode}
          onChange={(event) =>
            event.target.value === "members"
              ? onChange({ memberIds: [] })
              : onChange({})
          }
        >
          <option value="filter">{t("audience.modeFilter")}</option>
          <option value="members">{t("audience.modeMembers")}</option>
        </NativeSelect>
        <FieldDescription>
          {t(
            mode === "members" ? "audience.membersHint" : "audience.filterHint"
          )}
        </FieldDescription>
      </Field>

      {mode === "filter" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <MultiSelect
              label={t("audience.status")}
              options={MEMBER_STATUSES.map((status) => ({
                value: status,
                label: t(`admin-members:status.${status}`),
              }))}
              value={value.statuses ?? []}
              onChange={(next) =>
                set({ statuses: next as NonNullable<Audience["statuses"]> })
              }
            />
            <MultiSelect
              label={t("audience.groups")}
              options={(groups.data ?? []).map((group) => ({
                value: group.id,
                label: group.name,
              }))}
              value={value.groupIds ?? []}
              onChange={(next) => set({ groupIds: next })}
            />
            <MultiSelect
              label={t("audience.committees")}
              options={(committees.data ?? []).map((committee) => ({
                value: committee.id,
                label: committee.name,
              }))}
              value={value.committeeIds ?? []}
              onChange={(next) => set({ committeeIds: next })}
            />
          </div>
          <Field>
            <FieldLabel htmlFor="audience-saved">
              {t("audience.saved")}
            </FieldLabel>
            <NativeSelect
              id="audience-saved"
              disabled={disabled}
              value={value.savedFilterId ?? ""}
              onChange={(event) => {
                const next: Audience = { ...value }
                if (event.target.value) next.savedFilterId = event.target.value
                else delete next.savedFilterId
                onChange(next)
              }}
            >
              <option value="">{t("audience.noSaved")}</option>
              {(saved.data ?? []).map((filter) => (
                <option key={filter.id} value={filter.id}>
                  {filter.name}
                </option>
              ))}
            </NativeSelect>
            <FieldDescription>{t("audience.savedHint")}</FieldDescription>
          </Field>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {ids.map((id) => (
              <Badge key={id} variant="secondary" className="h-7 gap-1 pr-1">
                {resolved(id)}
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("audience.remove", { name: resolved(id) })}
                  className="grid size-5 place-content-center rounded-full hover:bg-foreground/10"
                  onClick={() =>
                    set({ memberIds: ids.filter((x) => x !== id) })
                  }
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() => setPicking(true)}
            >
              <UserPlus data-icon="inline-start" />
              {t("audience.addMember")}
            </Button>
          </div>
          <MemberPickerDialog
            open={picking}
            onOpenChange={setPicking}
            title={t("audience.addMember")}
            existing={new Set(ids)}
            onPick={(member) => {
              setNames((previous) => ({
                ...previous,
                [member.id]: member.displayName,
              }))
              set({ memberIds: [...ids, member.id] })
            }}
          />
        </div>
      )}
    </div>
  )
}
