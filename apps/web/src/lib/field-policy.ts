import * as React from "react"
import {
  fieldDef,
  isColumnAsked,
  isFieldAsked,
  policyFieldForColumn,
  resolveFieldPolicy,
  type FieldPolicy,
  type FieldScope,
  type PolicyFieldKey,
} from "@memberadmin/contracts"
import { useTenant } from "@/app/tenant"

/**
 * The association's field policy for rendering forms. Components ask in terms
 * of member columns (`phone`, `postalCode`), the same names the API uses, and
 * get an answer that already respects groups such as the address block.
 */
export interface FieldPolicyHelpers {
  policy: FieldPolicy
  /** Is this policy-governed field part of the form in this scope? */
  asked: (key: PolicyFieldKey, scope: FieldScope) => boolean
  /** Same, by member column. Columns the policy does not govern are always asked. */
  columnAsked: (column: string, scope: FieldScope) => boolean
  /** The association requires this column. */
  required: (column: string) => boolean
}

export function useFieldPolicy(): FieldPolicyHelpers {
  const { memberFields } = useTenant()
  return React.useMemo(() => {
    // A stale cached bootstrap without the field must not break forms.
    const policy = resolveFieldPolicy(memberFields)
    return {
      policy,
      asked: (key, scope) => isFieldAsked(policy, key, scope),
      columnAsked: (column, scope) => isColumnAsked(policy, column, scope),
      required: (column) => {
        const key = policyFieldForColumn(column)
        return (
          key !== null &&
          policy[key] === "REQUIRED" &&
          fieldDef(key).requiredColumns.includes(column)
        )
      },
    }
  }, [memberFields])
}
