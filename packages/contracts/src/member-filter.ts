import { z } from 'zod';
import { uuidSchema } from './common';
import { memberStatusSchema } from './member-status';

/**
 * The member filter language.
 *
 * This JSON is stored as a saved filter, accepted as `filter=` (url-encoded) on
 * list endpoints, used as a bulk-action selection and as an email audience, and
 * is part of the public API. Additions are safe; renaming or removing a field
 * or operator is a breaking change. See `docs/filter-language.md`.
 *
 *   { "and": [
 *       { "field": "status", "op": "in", "value": ["ACTIVE", "INACTIVE"] },
 *       { "field": "groupId", "op": "in", "value": ["<uuid>"] },
 *       { "not": { "field": "city", "op": "eq", "value": "Utrecht" } }
 *   ] }
 */

export const FILTER_MAX_DEPTH = 6;
export const FILTER_MAX_NODES = 60;

const isoDate = z.coerce.date();

// --- Leaves ----------------------------------------------------------------

const enumSetLeaf = <F extends string, V extends z.ZodTypeAny>(field: F, value: V) =>
  z.object({
    field: z.literal(field),
    op: z.enum(['in', 'notIn']),
    value: z.array(value).min(1).max(100),
  });

/** Single-valued operators on text columns. */
const textOps = z.enum([
  'eq',
  'ne',
  'contains',
  'startsWith',
  'in',
  'notIn',
  'isNull',
  'isNotNull',
]);

const dateOps = z.enum([
  'eq',
  'before',
  'onOrBefore',
  'after',
  'onOrAfter',
  'between',
  'isNull',
  'isNotNull',
]);

export const TEXT_FIELDS = [
  'email',
  'firstName',
  'lastName',
  'phone',
  'city',
  'postalCode',
  'country',
  'studentNumber',
  'institution',
] as const;
export const DATE_FIELDS = ['joinedAt', 'leftAt', 'createdAt', 'dateOfBirth'] as const;
export const BOOLEAN_FIELDS = [
  'overdue',
  'hasIban',
  'photoConsent',
  'hasMembership',
  'autoDeactivated',
] as const;

const textLeaf = z.object({
  field: z.enum(TEXT_FIELDS),
  op: textOps,
  value: z.union([z.string().max(200), z.array(z.string().max(200)).max(100)]).optional(),
});

const dateLeaf = z.object({
  field: z.enum(DATE_FIELDS),
  op: dateOps,
  /** A date (`2026-01-31`), or `[from, to]` (both inclusive) for `between`. */
  value: z.union([isoDate, z.array(isoDate).length(2)]).optional(),
});

const booleanLeaf = z.object({
  field: z.enum(BOOLEAN_FIELDS),
  op: z.literal('eq').default('eq'),
  value: z.boolean().default(true),
});

const customFieldLeaf = z.object({
  /** `custom.<key>` where key is the custom field key. */
  field: z.string().regex(/^custom\.[a-z0-9_]{1,60}$/i),
  op: z.enum(['eq', 'ne', 'contains', 'in', 'isNull', 'isNotNull']),
  value: z
    .union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(100)])
    .optional(),
});

const textSearchLeaf = z.object({
  /** Free-text search over name, email and student number. */
  field: z.literal('q'),
  op: z.literal('contains').default('contains'),
  value: z.string().trim().min(1).max(120),
});

const consentLeaf = z.object({
  field: z.literal('consent'),
  /** `given`: has an active consent for the purpose; `notGiven`: has none. */
  op: z.enum(['given', 'notGiven']),
  value: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/),
});

export const filterLeafSchema = z.union([
  enumSetLeaf('status', memberStatusSchema),
  /** Current membership on one of these tiers (active or pending membership). */
  enumSetLeaf('tierId', uuidSchema),
  enumSetLeaf('groupId', uuidSchema),
  enumSetLeaf('committeeId', uuidSchema),
  enumSetLeaf('roleId', uuidSchema),
  textSearchLeaf,
  textLeaf,
  dateLeaf,
  booleanLeaf,
  consentLeaf,
  customFieldLeaf,
]);
export type FilterLeaf = z.infer<typeof filterLeafSchema>;

// --- Tree ------------------------------------------------------------------

export type MemberFilter =
  { and: MemberFilter[] } | { or: MemberFilter[] } | { not: MemberFilter } | FilterLeaf;

const filterNodeSchema: z.ZodType<MemberFilter, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.union([
    z.object({ and: z.array(filterNodeSchema).max(FILTER_MAX_NODES) }).strict(),
    z.object({ or: z.array(filterNodeSchema).max(FILTER_MAX_NODES) }).strict(),
    z.object({ not: filterNodeSchema }).strict(),
    filterLeafSchema,
  ]),
);

function measure(node: MemberFilter, depth = 1): { depth: number; nodes: number } {
  if ('and' in node || 'or' in node) {
    const children = 'and' in node ? node.and : node.or;
    return children.reduce(
      (acc, child) => {
        const m = measure(child, depth + 1);
        return { depth: Math.max(acc.depth, m.depth), nodes: acc.nodes + m.nodes };
      },
      { depth, nodes: 1 },
    );
  }
  if ('not' in node) {
    const m = measure(node.not, depth + 1);
    return { depth: m.depth, nodes: m.nodes + 1 };
  }
  return { depth, nodes: 1 };
}

/** A complete filter definition: a node tree with sane size limits. */
export const memberFilterSchema = filterNodeSchema.superRefine((node, ctx) => {
  const { depth, nodes } = measure(node);
  if (depth > FILTER_MAX_DEPTH) {
    ctx.addIssue({ code: 'custom', message: `Filter is nested deeper than ${FILTER_MAX_DEPTH}` });
  }
  if (nodes > FILTER_MAX_NODES) {
    ctx.addIssue({
      code: 'custom',
      message: `Filter has more than ${FILTER_MAX_NODES} conditions`,
    });
  }
  validateLeaves(node, ctx);
});

/** Operator/value pairing that the union alone cannot express. */
function validateLeaves(node: MemberFilter, ctx: z.RefinementCtx): void {
  if ('and' in node) return void node.and.forEach((n) => validateLeaves(n, ctx));
  if ('or' in node) return void node.or.forEach((n) => validateLeaves(n, ctx));
  if ('not' in node) return validateLeaves(node.not, ctx);
  const leaf = node as { field: string; op?: string; value?: unknown };
  const bad = (message: string) =>
    ctx.addIssue({ code: 'custom', message: `${leaf.field}: ${message}` });
  const isNullOp = leaf.op === 'isNull' || leaf.op === 'isNotNull';
  if (isNullOp) return;
  if (leaf.value === undefined) return bad(`operator "${leaf.op}" needs a value`);
  const isDateField = (DATE_FIELDS as readonly string[]).includes(leaf.field);
  if (isDateField) {
    if (leaf.op === 'between' && !Array.isArray(leaf.value)) bad('"between" needs [from, to]');
    if (leaf.op !== 'between' && Array.isArray(leaf.value)) bad('needs a single date');
    return;
  }
  const isTextField = (TEXT_FIELDS as readonly string[]).includes(leaf.field);
  if (isTextField || leaf.field.startsWith('custom.')) {
    const wantsList = leaf.op === 'in' || leaf.op === 'notIn';
    if (wantsList !== Array.isArray(leaf.value)) {
      bad(wantsList ? 'needs a list of values' : 'needs a single value');
    }
  }
}

/** Filter transported as a url-encoded JSON string in a query parameter. */
export const filterQueryParamSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return '__invalid_json__';
  }
}, memberFilterSchema);

export const asOfQuerySchema = z.coerce.date();

// --- Saved filters -----------------------------------------------------------

export const savedFilterNameSchema = z.string().trim().min(1).max(100);

export const createSavedFilterSchema = z.object({
  name: savedFilterNameSchema,
  description: z.string().trim().max(500).nullish(),
  definition: memberFilterSchema,
  /** Visible to everyone with `members:read`. Personal (false) is visible to the owner only. */
  shared: z.boolean().default(false),
});
export type CreateSavedFilterInput = z.infer<typeof createSavedFilterSchema>;

export const updateSavedFilterSchema = z.object({
  name: savedFilterNameSchema.optional(),
  description: z.string().trim().max(500).nullish(),
  definition: memberFilterSchema.optional(),
  shared: z.boolean().optional(),
});
export type UpdateSavedFilterInput = z.infer<typeof updateSavedFilterSchema>;

export interface SavedFilterView {
  id: string;
  name: string;
  description: string | null;
  definition: MemberFilter;
  shared: boolean;
  ownerId: string | null;
  /** True when the caller may edit or delete it. */
  editable: boolean;
  createdAt: string;
  updatedAt: string;
}

export const previewFilterSchema = z.object({
  definition: memberFilterSchema.optional(),
  savedFilterId: uuidSchema.optional(),
  asOf: asOfQuerySchema.optional(),
});
export type PreviewFilterInput = z.infer<typeof previewFilterSchema>;

/** Selection shared by bulk actions and exports: explicit ids or a filter. */
export const memberSelectionShape = {
  ids: z.array(uuidSchema).min(1).max(5000).optional(),
  filter: memberFilterSchema.optional(),
  savedFilterId: uuidSchema.optional(),
  asOf: asOfQuerySchema.optional(),
};

export const exactlyOneSelector = (v: {
  ids?: unknown;
  filter?: unknown;
  savedFilterId?: unknown;
}): boolean => [v.ids, v.filter, v.savedFilterId].filter((x) => x !== undefined).length === 1;

export const memberSelectionSchema = z
  .object(memberSelectionShape)
  .refine(exactlyOneSelector, { message: 'Provide exactly one of ids, filter or savedFilterId' });
export type MemberSelection = z.infer<typeof memberSelectionSchema>;
