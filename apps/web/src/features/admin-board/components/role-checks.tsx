import { Checkbox } from "@/components/ui/checkbox"
import type { RoleItem } from "../api"

/** A compact checkbox list of roles. */
export function RoleChecks({
  roles,
  value,
  onChange,
  idPrefix,
}: {
  roles: RoleItem[]
  value: string[]
  onChange: (next: string[]) => void
  idPrefix: string
}) {
  return (
    <div className="flex flex-col gap-2">
      {roles.map((role) => {
        const id = `${idPrefix}-${role.id}`
        return (
          <div key={role.id} className="flex items-start gap-3">
            <Checkbox
              id={id}
              className="mt-0.5"
              checked={value.includes(role.id)}
              onCheckedChange={(checked) =>
                onChange(
                  checked === true
                    ? [...value, role.id]
                    : value.filter((item) => item !== role.id)
                )
              }
            />
            <label htmlFor={id} className="flex min-w-0 flex-col">
              <span className="text-sm font-medium">{role.name}</span>
              {role.description ? (
                <span className="text-xs text-muted-foreground">
                  {role.description}
                </span>
              ) : null}
            </label>
          </div>
        )
      })}
    </div>
  )
}
