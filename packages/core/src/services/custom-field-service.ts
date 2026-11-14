import {
  PERMISSIONS,
  type CreateCustomFieldInput,
  type CustomFieldListQuery,
  type Page,
  type UpdateCustomFieldInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { diffFields, recordAudit } from './audit-service';

const fieldSelect = {
  id: true,
  key: true,
  label: true,
  type: true,
  options: true,
  required: true,
  onSignupForm: true,
  memberEditable: true,
  position: true,
  archivedAt: true,
} satisfies Prisma.CustomFieldDefinitionSelect;

export type CustomFieldRecord = Prisma.CustomFieldDefinitionGetPayload<{
  select: typeof fieldSelect;
}>;

export async function listCustomFields(
  ctx: ServiceContext,
  query: CustomFieldListQuery,
): Promise<Page<CustomFieldRecord>> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const db = forTenant(ctx.tenant.id);

  const items = await db.customFieldDefinition.findMany({
    where: query.includeArchived ? {} : { archivedAt: null },
    select: fieldSelect,
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function createCustomField(
  ctx: ServiceContext,
  input: CreateCustomFieldInput,
): Promise<CustomFieldRecord> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const taken = await uow.tx.customFieldDefinition.findUnique({
      where: { tenantId_key: { tenantId: ctx.tenant.id, key: input.key } },
      select: { id: true },
    });
    if (taken) throw new ConflictError('custom_field.key_taken', 'That key is already in use');

    const field = await uow.tx.customFieldDefinition.create({
      data: { ...input, tenantId: ctx.tenant.id },
      select: fieldSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'custom_field.created',
      entityType: 'CustomFieldDefinition',
      entityId: field.id,
      after: { key: field.key, type: field.type },
    });
    return field;
  });
}

export async function updateCustomField(
  ctx: ServiceContext,
  fieldId: string,
  input: UpdateCustomFieldInput,
): Promise<CustomFieldRecord> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.customFieldDefinition.findUnique({
      where: { id: fieldId },
      select: fieldSelect,
    });
    if (!before) throw new NotFoundError('Custom field');

    if (input.key && input.key !== before.key) {
      const taken = await uow.tx.customFieldDefinition.findUnique({
        where: { tenantId_key: { tenantId: ctx.tenant.id, key: input.key } },
        select: { id: true },
      });
      if (taken) throw new ConflictError('custom_field.key_taken', 'That key is already in use');
    }

    const field = await uow.tx.customFieldDefinition.update({
      where: { id: fieldId },
      data: input,
      select: fieldSelect,
    });
    const changes = diffFields(before, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'custom_field.updated',
        entityType: 'CustomFieldDefinition',
        entityId: fieldId,
        before: changes.before,
        after: changes.after,
      });
    }
    return field;
  });
}

/** Archived, not deleted: existing member values must keep their definition to render against. */
export async function archiveCustomField(ctx: ServiceContext, fieldId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const field = await uow.tx.customFieldDefinition.findUnique({
      where: { id: fieldId },
      select: { id: true, archivedAt: true },
    });
    if (!field) throw new NotFoundError('Custom field');
    if (field.archivedAt) return;

    await uow.tx.customFieldDefinition.update({
      where: { id: fieldId },
      data: { archivedAt: new Date() },
    });
    await recordAudit(uow, ctx, {
      action: 'custom_field.archived',
      entityType: 'CustomFieldDefinition',
      entityId: fieldId,
    });
  });
}
