import type { FilterLeaf, MemberFilter } from '@memberadmin/contracts';
import { Prisma, withTenantTransaction } from '@memberadmin/database';
import { currentGroupMembership } from './group-membership';

/**
 * The one compiler from the member filter language (`docs/filter-language.md`)
 * to a Prisma `where`. Member lists, bulk actions, exports, saved-filter
 * previews, and later campaigns and the public API all go through here, so a
 * filter means the same thing everywhere.
 *
 * `asOf` evaluates the filter as the register stood on that date: `status` is
 * read from the status history, group/committee/tier membership by their
 * start and end dates. Attributes without history (name, city, custom fields,
 * …) always reflect today's value.
 */

const NONE: Prisma.MemberWhereInput = { id: { in: [] } };
const ALL: Prisma.MemberWhereInput = {};
const LIVE_MEMBERSHIP = ['ACTIVE', 'PENDING', 'PAST_DUE'] as const;
const NON_NULLABLE = new Set(['email', 'firstName', 'lastName', 'createdAt']);

interface Env {
  now: Date;
  /** Present only in as-of mode: member id -> status on that date. */
  statusAt?: Map<string, string> | undefined;
  /** The evaluation instant (as-of date, or now). */
  at: Date;
}

/** `2026-03-31` means the end of that day (UTC); an explicit time is kept. */
export function normaliseAsOf(asOf: Date): Date {
  const isMidnight =
    asOf.getUTCHours() + asOf.getUTCMinutes() + asOf.getUTCSeconds() + asOf.getUTCMilliseconds() ===
    0;
  return isMidnight ? new Date(asOf.getTime() + 86_400_000 - 1) : asOf;
}

const startOfDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const nextDay = (d: Date) => new Date(startOfDay(d).getTime() + 86_400_000);

export interface CompileInput {
  /** Always applied (e.g. `deletedAt: null`). */
  base?: Prisma.MemberWhereInput;
  /** Filters AND-ed together. */
  filters?: Array<MemberFilter | null | undefined>;
  asOf?: Date | undefined;
}

export async function compileMemberWhere(
  tenantId: string,
  input: CompileInput,
): Promise<Prisma.MemberWhereInput> {
  const now = new Date();
  const asOf = input.asOf ? normaliseAsOf(input.asOf) : undefined;
  const statusAt = asOf ? await loadStatusAt(tenantId, asOf) : undefined;
  const env: Env = { now, at: asOf ?? now, statusAt };

  const parts: Prisma.MemberWhereInput[] = [];
  if (input.base) parts.push(input.base);
  // In as-of mode only members that already existed on that date are candidates.
  if (statusAt) parts.push({ id: { in: [...statusAt.keys()] } });
  for (const filter of input.filters ?? []) if (filter) parts.push(compileNode(filter, env));
  return parts.length === 0 ? ALL : { AND: parts };
}

async function loadStatusAt(tenantId: string, asOf: Date): Promise<Map<string, string>> {
  const rows = await withTenantTransaction(
    tenantId,
    (uow) =>
      uow.tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT DISTINCT ON (member_id) member_id::text AS id, to_status::text AS status
      FROM member_status_changes
      WHERE tenant_id = ${tenantId}::uuid AND effective_at <= ${asOf}
      ORDER BY member_id, effective_at DESC, created_at DESC, id DESC`,
  );
  return new Map(rows.map((r) => [r.id, r.status]));
}

/**
 * `negated` pushes `not` down to the leaves (De Morgan). A bare SQL `NOT` would
 * drop rows whose column is NULL (three-valued logic), so "not in Utrecht" would
 * silently exclude members without a city.
 */
export function compileNode(
  node: MemberFilter,
  env: Env,
  negated = false,
): Prisma.MemberWhereInput {
  if ('and' in node) {
    const children = node.and.map((n) => compileNode(n, env, negated));
    return negated ? (children.length === 0 ? NONE : { OR: children }) : { AND: children };
  }
  if ('or' in node) {
    const children = node.or.map((n) => compileNode(n, env, negated));
    return negated ? { AND: children } : children.length === 0 ? NONE : { OR: children };
  }
  if ('not' in node) return compileNode(node.not, env, !negated);
  return negated ? negateLeaf(node, env) : compileLeaf(node, env);
}

/** Operators whose positive SQL never evaluates to NULL; a plain NOT is correct for them. */
const DEFINITE_OPS = new Set(['isNull', 'isNotNull', 'ne', 'notIn']);

function negateLeaf(leaf: FilterLeaf, env: Env): Prisma.MemberWhereInput {
  const l = leaf as { field: string; op: string; value?: unknown };
  const positive = compileLeaf(leaf, env);
  if (l.field === 'q') {
    const q = l.value as string;
    return {
      AND: [
        { NOT: { firstName: { contains: q, mode: 'insensitive' } } },
        { NOT: { lastName: { contains: q, mode: 'insensitive' } } },
        { NOT: { email: { contains: q, mode: 'insensitive' } } },
        {
          OR: [
            { studentNumber: null },
            { NOT: { studentNumber: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ],
    };
  }
  const nullable =
    (TEXT_COLUMNS.has(l.field) || DATE_COLUMNS.has(l.field)) && !NON_NULLABLE.has(l.field);
  if (nullable && !DEFINITE_OPS.has(l.op)) {
    return { OR: [{ [l.field]: null } as Prisma.MemberWhereInput, { NOT: positive }] };
  }
  return { NOT: positive };
}

const TEXT_COLUMNS = new Set([
  'email',
  'firstName',
  'lastName',
  'phone',
  'city',
  'postalCode',
  'country',
  'studentNumber',
  'institution',
]);
const DATE_COLUMNS = new Set(['joinedAt', 'leftAt', 'createdAt', 'dateOfBirth']);

function compileLeaf(leaf: FilterLeaf, env: Env): Prisma.MemberWhereInput {
  const l = leaf as { field: string; op: string; value?: unknown };
  switch (l.field) {
    case 'status': {
      const values = l.value as string[];
      if (env.statusAt) {
        const wanted = new Set(values);
        const ids = [...env.statusAt]
          .filter(([, s]) => (l.op === 'in') === wanted.has(s))
          .map(([id]) => id);
        return { id: { in: ids } };
      }
      return { status: l.op === 'in' ? { in: values as never[] } : { notIn: values as never[] } };
    }
    case 'tierId': {
      const some = {
        tierId: { in: l.value as string[] },
        ...(env.statusAt
          ? { startsAt: { lte: env.at }, OR: [{ endsAt: null }, { endsAt: { gt: env.at } }] }
          : { status: { in: [...LIVE_MEMBERSHIP] } }),
      };
      return l.op === 'in' ? { memberships: { some } } : { NOT: { memberships: { some } } };
    }
    case 'hasMembership': {
      const some = env.statusAt
        ? { startsAt: { lte: env.at }, OR: [{ endsAt: null }, { endsAt: { gt: env.at } }] }
        : { status: { in: [...LIVE_MEMBERSHIP] } };
      return l.value === false ? { NOT: { memberships: { some } } } : { memberships: { some } };
    }
    case 'groupId': {
      const some = { groupId: { in: l.value as string[] }, ...currentGroupMembership(env.at) };
      return l.op === 'in'
        ? { groupMemberships: { some } }
        : { NOT: { groupMemberships: { some } } };
    }
    case 'committeeId': {
      const some = {
        committeeId: { in: l.value as string[] },
        startedAt: { lte: env.at },
        OR: [{ endedAt: null }, { endedAt: { gt: env.at } }],
      };
      return l.op === 'in'
        ? { committeeMemberships: { some } }
        : { NOT: { committeeMemberships: { some } } };
    }
    case 'roleId': {
      const some = {
        roleId: { in: l.value as string[] },
        OR: [{ expiresAt: null }, { expiresAt: { gt: env.now } }],
      };
      return l.op === 'in' ? { roles: { some } } : { NOT: { roles: { some } } };
    }
    case 'q': {
      const q = l.value as string;
      return {
        OR: [
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
          { studentNumber: { contains: q, mode: 'insensitive' } },
        ],
      };
    }
    case 'overdue': {
      const some = {
        status: { in: ['OPEN', 'PARTIALLY_PAID'] as never[] },
        dueAt: { lt: env.now },
      };
      return l.value === false ? { NOT: { charges: { some } } } : { charges: { some } };
    }
    case 'hasIban':
      return { ibanEncrypted: l.value === false ? null : { not: null } };
    case 'photoConsent':
      return { photoConsent: l.value !== false };
    case 'autoDeactivated':
      return { unpaidExpiredAt: l.value === false ? null : { not: null } };
    case 'consent': {
      const some = {
        purpose: l.value as string,
        givenAt: { lte: env.at },
        OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: env.at } }],
      };
      return l.op === 'given' ? { consents: { some } } : { NOT: { consents: { some } } };
    }
  }
  if (l.field.startsWith('custom.')) return compileCustom(l.field.slice(7), l.op, l.value);
  if (['joinedAt', 'leftAt', 'createdAt', 'dateOfBirth'].includes(l.field)) {
    return compileDate(l.field, l.op, l.value);
  }
  return compileText(l.field, l.op, l.value);
}

function compileText(field: string, op: string, value: unknown): Prisma.MemberWhereInput {
  const nullable = !NON_NULLABLE.has(field);
  const col = (cond: unknown) => ({ [field]: cond }) as Prisma.MemberWhereInput;
  const text = typeof value === 'string' ? (field === 'country' ? value.toUpperCase() : value) : '';
  switch (op) {
    case 'eq':
      return col({ equals: text, mode: 'insensitive' });
    case 'ne': {
      const not = { NOT: col({ equals: text, mode: 'insensitive' }) };
      return nullable ? { OR: [col(null), not] } : not;
    }
    case 'contains':
      return col({ contains: text, mode: 'insensitive' });
    case 'startsWith':
      return col({ startsWith: text, mode: 'insensitive' });
    case 'in':
      return col({ in: value as string[] });
    case 'notIn':
      return nullable
        ? { OR: [col(null), { NOT: col({ in: value as string[] }) }] }
        : col({ notIn: value as string[] });
    case 'isNull':
      return nullable ? col(null) : NONE;
    case 'isNotNull':
      return nullable ? col({ not: null }) : ALL;
  }
  return NONE;
}

function compileDate(field: string, op: string, value: unknown): Prisma.MemberWhereInput {
  const col = (cond: unknown) => ({ [field]: cond }) as Prisma.MemberWhereInput;
  const nullable = !NON_NULLABLE.has(field);
  if (op === 'isNull') return nullable ? col(null) : NONE;
  if (op === 'isNotNull') return nullable ? col({ not: null }) : ALL;
  const [from, to] = Array.isArray(value) ? (value as Date[]) : [value as Date, value as Date];
  switch (op) {
    case 'eq':
      return col({ gte: startOfDay(from!), lt: nextDay(from!) });
    case 'before':
      return col({ lt: startOfDay(from!) });
    case 'onOrBefore':
      return col({ lt: nextDay(from!) });
    case 'after':
      return col({ gte: nextDay(from!) });
    case 'onOrAfter':
      return col({ gte: startOfDay(from!) });
    case 'between':
      return col({ gte: startOfDay(from!), lt: nextDay(to!) });
  }
  return NONE;
}

function compileCustom(key: string, op: string, value: unknown): Prisma.MemberWhereInput {
  const has = (valueFilter?: Prisma.JsonNullableFilter): Prisma.MemberWhereInput => ({
    customFieldValues: { some: { field: { key }, ...(valueFilter ? { value: valueFilter } : {}) } },
  });
  const equals = (v: unknown) => has({ equals: v as Prisma.InputJsonValue });
  switch (op) {
    case 'eq':
      return equals(value);
    case 'ne':
      return { NOT: equals(value) };
    case 'in':
      return { OR: (value as string[]).map(equals) };
    case 'contains': {
      const needle = String(value);
      return {
        customFieldValues: {
          some: {
            field: { key },
            OR: [{ value: { string_contains: needle } }, { value: { array_contains: [needle] } }],
          },
        },
      };
    }
    case 'isNull':
      return { NOT: has() };
    case 'isNotNull':
      return has();
  }
  return NONE;
}

/** The pre-B2 simple list params, expressed in the filter language. */
export function simpleParamsToFilter(params: {
  q?: string | undefined;
  status?: string | string[] | undefined;
  groupId?: string | undefined;
  committeeId?: string | undefined;
  overdue?: boolean | undefined;
}): MemberFilter | null {
  const nodes: MemberFilter[] = [];
  if (params.status) {
    const status = Array.isArray(params.status) ? params.status : [params.status];
    nodes.push({ field: 'status', op: 'in', value: status as never });
  }
  if (params.q) nodes.push({ field: 'q', op: 'contains', value: params.q });
  if (params.groupId) nodes.push({ field: 'groupId', op: 'in', value: [params.groupId] });
  if (params.committeeId)
    nodes.push({ field: 'committeeId', op: 'in', value: [params.committeeId] });
  if (params.overdue) nodes.push({ field: 'overdue', op: 'eq', value: true });
  return nodes.length ? { and: nodes } : null;
}
