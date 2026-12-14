import { z } from 'zod';

/**
 * Which personal details an association asks for.
 *
 * One pure module shared by the API (enforcement), the importer and the SPA
 * (rendering), so a field the board switched off is gone everywhere, not just
 * hidden on one form. Fields not listed in `POLICY_FIELDS` are not
 * configurable: first name, last name and email are always required, the IBAN
 * follows the sign-up form's mandate setting, and consent/photo settings are
 * consents, not details.
 *
 * Existing values are never touched by a policy change. A policy only decides
 * what is asked, accepted and shown from now on.
 */

export const FIELD_STATES = ['REQUIRED', 'OPTIONAL', 'HIDDEN_AT_SIGNUP', 'OFF'] as const;
export const fieldStateSchema = z.enum(FIELD_STATES);
/**
 * - REQUIRED: asked everywhere and must be filled in.
 * - OPTIONAL: asked everywhere, may be left empty.
 * - HIDDEN_AT_SIGNUP: not asked on the public sign-up form; members and the board can add it later.
 * - OFF: never collected. Not shown, not editable, ignored on import and in the API.
 */
export type FieldState = z.infer<typeof fieldStateSchema>;

export const POLICY_FIELD_KEYS = [
  'namePrefix',
  'preferredName',
  'pronouns',
  'phone',
  'dateOfBirth',
  'address',
  'studentNumber',
  'institution',
  'emergencyContact',
] as const;
export type PolicyFieldKey = (typeof POLICY_FIELD_KEYS)[number];
export const policyFieldKeySchema = z.enum(POLICY_FIELD_KEYS);

export type PolicyFieldGroup = 'name' | 'contact' | 'student' | 'safety';

export interface PolicyFieldDef {
  key: PolicyFieldKey;
  group: PolicyFieldGroup;
  /** Member columns this entry governs (an address is one decision, not five). */
  columns: readonly string[];
  /** Columns that must be filled when the state is REQUIRED. */
  requiredColumns: readonly string[];
  /** What the product did before policies existed, so existing associations see no change. */
  defaultState: FieldState;
}

export const POLICY_FIELDS: readonly PolicyFieldDef[] = [
  {
    key: 'namePrefix',
    group: 'name',
    columns: ['namePrefix'],
    requiredColumns: ['namePrefix'],
    defaultState: 'OPTIONAL',
  },
  {
    key: 'preferredName',
    group: 'name',
    columns: ['preferredName'],
    requiredColumns: ['preferredName'],
    defaultState: 'HIDDEN_AT_SIGNUP',
  },
  {
    key: 'pronouns',
    group: 'name',
    columns: ['pronouns'],
    requiredColumns: ['pronouns'],
    defaultState: 'HIDDEN_AT_SIGNUP',
  },
  {
    key: 'phone',
    group: 'contact',
    columns: ['phone'],
    requiredColumns: ['phone'],
    defaultState: 'OPTIONAL',
  },
  {
    key: 'dateOfBirth',
    group: 'contact',
    columns: ['dateOfBirth'],
    requiredColumns: ['dateOfBirth'],
    defaultState: 'OPTIONAL',
  },
  {
    key: 'address',
    group: 'contact',
    columns: ['addressLine1', 'addressLine2', 'postalCode', 'city', 'country'],
    requiredColumns: ['addressLine1', 'postalCode', 'city'],
    defaultState: 'HIDDEN_AT_SIGNUP',
  },
  {
    key: 'studentNumber',
    group: 'student',
    columns: ['studentNumber'],
    requiredColumns: ['studentNumber'],
    defaultState: 'OPTIONAL',
  },
  {
    key: 'institution',
    group: 'student',
    columns: ['institution'],
    requiredColumns: ['institution'],
    defaultState: 'OPTIONAL',
  },
  {
    key: 'emergencyContact',
    group: 'safety',
    columns: ['emergencyContactName', 'emergencyContactPhone'],
    requiredColumns: ['emergencyContactName', 'emergencyContactPhone'],
    defaultState: 'HIDDEN_AT_SIGNUP',
  },
];

const BY_KEY = new Map<PolicyFieldKey, PolicyFieldDef>(POLICY_FIELDS.map((f) => [f.key, f]));
const BY_COLUMN = new Map<string, PolicyFieldDef>(
  POLICY_FIELDS.flatMap((f) => f.columns.map((c) => [c, f] as const)),
);

export type FieldPolicy = Record<PolicyFieldKey, FieldState>;

export const DEFAULT_FIELD_POLICY: Readonly<FieldPolicy> = Object.freeze(
  Object.fromEntries(POLICY_FIELDS.map((f) => [f.key, f.defaultState])) as FieldPolicy,
);

/** Body of `PUT /settings/member-fields`: a state for every configurable field. */
export const updateFieldPolicySchema = z.object({
  fields: z.object(
    Object.fromEntries(POLICY_FIELD_KEYS.map((k) => [k, fieldStateSchema])) as Record<
      PolicyFieldKey,
      typeof fieldStateSchema
    >,
  ),
});
export type UpdateFieldPolicyInput = z.infer<typeof updateFieldPolicySchema>;

/** `GET /settings/member-fields`: the policy plus how many members hold a value per field. */
export interface FieldPolicyView {
  fields: FieldPolicy;
  /** Members with at least one value in the field's columns. Existing values survive a policy change. */
  filledCounts: Record<PolicyFieldKey, number>;
  totalMembers: number;
}

/**
 * Defaults filled in for anything missing or unreadable. A garbage value in the
 * database must never lock people out of a form, so it falls back per field.
 */
export function resolveFieldPolicy(raw: unknown): FieldPolicy {
  const policy: FieldPolicy = { ...DEFAULT_FIELD_POLICY };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const key of POLICY_FIELD_KEYS) {
      const parsed = fieldStateSchema.safeParse((raw as Record<string, unknown>)[key]);
      if (parsed.success) policy[key] = parsed.data;
    }
  }
  return policy;
}

/** Only the states that differ from the defaults, to keep the stored JSON small and diffable. */
export function compactFieldPolicy(policy: FieldPolicy): Partial<FieldPolicy> {
  const out: Partial<FieldPolicy> = {};
  for (const key of POLICY_FIELD_KEYS) {
    if (policy[key] !== DEFAULT_FIELD_POLICY[key]) out[key] = policy[key];
  }
  return out;
}

/**
 * Where a form or API call comes from.
 * - `signup`: the public sign-up form (only REQUIRED and OPTIONAL fields are asked).
 * - `create`: the board or an integration creating a member, and the importer.
 * - `edit`: a member editing their profile, or the board editing a member.
 */
export type FieldScope = 'signup' | 'create' | 'edit';

export function isStateAsked(state: FieldState, scope: FieldScope): boolean {
  return scope === 'signup' ? state === 'REQUIRED' || state === 'OPTIONAL' : state !== 'OFF';
}

export function isFieldAsked(policy: FieldPolicy, key: PolicyFieldKey, scope: FieldScope): boolean {
  return isStateAsked(policy[key], scope);
}

/** Policy-governed fields shown in a form, in registry order. */
export function askedFields(policy: FieldPolicy, scope: FieldScope): PolicyFieldDef[] {
  return POLICY_FIELDS.filter((f) => isFieldAsked(policy, f.key, scope));
}

/** True for columns the policy does not govern (always asked). */
export function isColumnAsked(policy: FieldPolicy, column: string, scope: FieldScope): boolean {
  const def = BY_COLUMN.get(column);
  return def ? isFieldAsked(policy, def.key, scope) : true;
}

export function policyFieldForColumn(column: string): PolicyFieldKey | null {
  return BY_COLUMN.get(column)?.key ?? null;
}

export function fieldDef(key: PolicyFieldKey): PolicyFieldDef {
  return BY_KEY.get(key)!;
}

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/**
 * Drops every key the policy does not accept in this scope (`signup` also drops
 * HIDDEN_AT_SIGNUP). Returns a copy plus the policy fields that had a value
 * removed, so callers can tell the user what was ignored.
 */
export function applyFieldPolicy<T extends object>(
  policy: FieldPolicy,
  scope: FieldScope,
  input: T,
): { value: T; ignored: PolicyFieldKey[] } {
  const value = { ...input } as Record<string, unknown>;
  const ignored = new Set<PolicyFieldKey>();
  for (const column of Object.keys(value)) {
    const def = BY_COLUMN.get(column);
    if (!def || isFieldAsked(policy, def.key, scope)) continue;
    if (!isEmpty(value[column])) ignored.add(def.key);
    delete value[column];
  }
  return { value: value as T, ignored: [...ignored] };
}

/** Columns of REQUIRED fields that are empty. Only meaningful for `signup` and `create`. */
export function missingRequiredColumns(
  policy: FieldPolicy,
  scope: Exclude<FieldScope, 'edit'>,
  input: object,
): string[] {
  const values = input as Record<string, unknown>;
  const missing: string[] = [];
  for (const def of askedFields(policy, scope)) {
    if (policy[def.key] !== 'REQUIRED') continue;
    for (const column of def.requiredColumns) {
      if (isEmpty(values[column])) missing.push(column);
    }
  }
  return missing;
}

/**
 * Edits may not empty a REQUIRED field that currently has a value. Fields the
 * member never filled in are left alone: a new rule must not block saving
 * unrelated changes on an old profile.
 */
export function clearedRequiredColumns(
  policy: FieldPolicy,
  patch: object,
  existing: object,
): string[] {
  const next = patch as Record<string, unknown>;
  const current = existing as Record<string, unknown>;
  const cleared: string[] = [];
  for (const def of POLICY_FIELDS) {
    if (policy[def.key] !== 'REQUIRED') continue;
    for (const column of def.requiredColumns) {
      if (column in next && isEmpty(next[column]) && !isEmpty(current[column]))
        cleared.push(column);
    }
  }
  return cleared;
}
