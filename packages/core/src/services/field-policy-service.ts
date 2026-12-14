import {
  PERMISSIONS,
  POLICY_FIELDS,
  applyFieldPolicy,
  clearedRequiredColumns,
  compactFieldPolicy,
  missingRequiredColumns,
  resolveFieldPolicy,
  type FieldPolicy,
  type FieldPolicyView,
  type FieldScope,
  type PolicyFieldKey,
  type UpdateFieldPolicyInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, systemClient, withSystemTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ValidationError } from '../errors';
import { recordAudit } from './audit-service';

/**
 * The association's field policy. `tenants` is the tenant boundary itself (no
 * RLS), so this reads through the system client; it is one indexed row.
 */
export async function loadFieldPolicy(tenantId: string): Promise<FieldPolicy> {
  const tenant = await systemClient().tenant.findUnique({
    where: { id: tenantId },
    select: { memberFieldPolicy: true },
  });
  return resolveFieldPolicy(tenant?.memberFieldPolicy);
}

/**
 * Applies the policy to incoming member details: drops what the association
 * does not collect, and rejects what it requires but is missing.
 *
 * `edit` never demands fields (an old profile must stay saveable) but refuses
 * to empty a required field that has a value; pass the stored member for that.
 */
export function enforceFieldPolicy<T extends object>(
  policy: FieldPolicy,
  scope: FieldScope,
  input: T,
  existing?: object,
): T {
  const { value } = applyFieldPolicy(policy, scope, input);
  const problems =
    scope === 'edit'
      ? existing
        ? clearedRequiredColumns(policy, value, existing)
        : []
      : missingRequiredColumns(policy, scope, value);
  if (problems.length > 0) {
    throw new ValidationError(
      'Some required details are missing',
      problems.map((path) => ({ path, message: 'This field is required' })),
    );
  }
  return value;
}

const DATE_COLUMNS = new Set(['dateOfBirth']);

/** Members that hold a value in any column of the field. Existing data survives policy changes. */
async function countFilled(tenantId: string, key: PolicyFieldKey): Promise<number> {
  const def = POLICY_FIELDS.find((f) => f.key === key)!;
  const filled = (column: string) => ({
    AND: [
      { [column]: { not: null } },
      ...(DATE_COLUMNS.has(column) ? [] : [{ [column]: { not: '' } }]),
    ],
  });
  return forTenant(tenantId).member.count({
    where: {
      deletedAt: null,
      anonymizedAt: null,
      OR: def.columns.map(filled),
    } as Prisma.MemberWhereInput,
  });
}

export async function getFieldPolicyView(ctx: ServiceContext): Promise<FieldPolicyView> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const [fields, totalMembers, counts] = await Promise.all([
    loadFieldPolicy(ctx.tenant.id),
    forTenant(ctx.tenant.id).member.count({ where: { deletedAt: null, anonymizedAt: null } }),
    Promise.all(
      POLICY_FIELDS.map(async (f) => [f.key, await countFilled(ctx.tenant.id, f.key)] as const),
    ),
  ]);
  return {
    fields,
    filledCounts: Object.fromEntries(counts) as Record<PolicyFieldKey, number>,
    totalMembers,
  };
}

export async function updateFieldPolicy(
  ctx: ServiceContext,
  input: UpdateFieldPolicyInput,
): Promise<FieldPolicy> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const next = resolveFieldPolicy(input.fields);

  await withSystemTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.tenant.findUnique({
      where: { id: ctx.tenant.id },
      select: { memberFieldPolicy: true },
    });
    const before = resolveFieldPolicy(row?.memberFieldPolicy);

    const changed = (Object.keys(next) as PolicyFieldKey[]).filter((k) => next[k] !== before[k]);
    if (changed.length === 0) return;

    const stored = compactFieldPolicy(next);
    await uow.tx.tenant.update({
      where: { id: ctx.tenant.id },
      data: {
        memberFieldPolicy:
          Object.keys(stored).length > 0 ? (stored as Prisma.InputJsonValue) : Prisma.JsonNull,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'tenant.member_fields_updated',
      entityType: 'Tenant',
      entityId: ctx.tenant.id,
      before: Object.fromEntries(changed.map((k) => [k, before[k]])),
      after: Object.fromEntries(changed.map((k) => [k, next[k]])),
    });
  });

  return next;
}
