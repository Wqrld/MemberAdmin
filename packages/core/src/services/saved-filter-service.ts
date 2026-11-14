import {
  PERMISSIONS,
  memberFilterSchema,
  type CreateSavedFilterInput,
  type MemberFilter,
  type PreviewFilterInput,
  type SavedFilterView,
  type UpdateSavedFilterInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission, can, isSelf } from '../authz';
import { actorId, type ServiceContext } from '../context';
import { ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { recordAudit } from './audit-service';
import { compileMemberWhere } from './member-filter';

const select = {
  id: true,
  name: true,
  description: true,
  definition: true,
  ownerId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SavedFilterSelect;

type Row = Prisma.SavedFilterGetPayload<{ select: typeof select }>;

function parseDefinition(raw: unknown): MemberFilter {
  const parsed = memberFilterSchema.safeParse(raw);
  if (!parsed.success) {
    // Stored by an older version of the language: surface it, do not crash lists.
    throw new ValidationError('The saved filter definition is no longer valid');
  }
  return parsed.data;
}

function editable(ctx: ServiceContext, row: Row): boolean {
  return row.ownerId ? isSelf(ctx.actor, row.ownerId) : can(ctx.actor, PERMISSIONS.MEMBERS_WRITE);
}

function toView(ctx: ServiceContext, row: Row): SavedFilterView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    definition: row.definition as MemberFilter,
    shared: row.ownerId === null,
    ownerId: row.ownerId,
    editable: editable(ctx, row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Shared filters plus the caller's own personal ones. */
function visibleTo(ctx: ServiceContext): Prisma.SavedFilterWhereInput {
  const me = actorId(ctx.actor);
  return { entity: 'MEMBER', OR: me ? [{ ownerId: null }, { ownerId: me }] : [{ ownerId: null }] };
}

export async function listSavedFilters(ctx: ServiceContext): Promise<SavedFilterView[]> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const rows = await forTenant(ctx.tenant.id).savedFilter.findMany({
    where: visibleTo(ctx),
    select,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return rows.map((r) => toView(ctx, r));
}

async function findVisible(ctx: ServiceContext, id: string): Promise<Row> {
  const row = await forTenant(ctx.tenant.id).savedFilter.findFirst({
    where: { id, ...visibleTo(ctx) },
    select,
  });
  if (!row) throw new NotFoundError('Saved filter');
  return row;
}

export async function getSavedFilter(ctx: ServiceContext, id: string): Promise<SavedFilterView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  return toView(ctx, await findVisible(ctx, id));
}

/** Definition of a filter the caller may see, for use by selections and exports. */
export async function loadSavedFilterDefinition(
  ctx: ServiceContext,
  id: string,
): Promise<MemberFilter> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  return parseDefinition((await findVisible(ctx, id)).definition);
}

export async function createSavedFilter(
  ctx: ServiceContext,
  input: CreateSavedFilterInput,
): Promise<SavedFilterView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  if (input.shared) assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const owner = actorId(ctx.actor);
  if (!input.shared && ctx.actor.type !== 'MEMBER') {
    throw new ValidationError('Only a signed-in member can own a personal filter');
  }
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.savedFilter.create({
      data: {
        tenantId: ctx.tenant.id,
        ownerId: input.shared ? null : owner,
        name: input.name,
        description: input.description ?? null,
        definition: input.definition as unknown as Prisma.InputJsonValue,
      },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'saved_filter.created',
      entityType: 'SavedFilter',
      entityId: row.id,
      after: { name: row.name, shared: input.shared },
    });
    return toView(ctx, row);
  });
}

export async function updateSavedFilter(
  ctx: ServiceContext,
  id: string,
  input: UpdateSavedFilterInput,
): Promise<SavedFilterView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const existing = await findVisible(ctx, id);
  if (!editable(ctx, existing)) throw new ForbiddenError('You cannot edit this filter');
  if (input.shared === true) assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const row = await uow.tx.savedFilter.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.definition !== undefined
          ? { definition: input.definition as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.shared !== undefined
          ? { ownerId: input.shared ? null : (existing.ownerId ?? actorId(ctx.actor)) }
          : {}),
      },
      select,
    });
    await recordAudit(uow, ctx, {
      action: 'saved_filter.updated',
      entityType: 'SavedFilter',
      entityId: id,
      before: { name: existing.name },
      after: { name: row.name },
    });
    return toView(ctx, row);
  });
}

export async function deleteSavedFilter(ctx: ServiceContext, id: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const existing = await findVisible(ctx, id);
  if (!editable(ctx, existing)) throw new ForbiddenError('You cannot delete this filter');
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    await uow.tx.savedFilter.delete({ where: { id } });
    await recordAudit(uow, ctx, {
      action: 'saved_filter.deleted',
      entityType: 'SavedFilter',
      entityId: id,
      before: { name: existing.name },
    });
  });
}

/** How many (non-trashed) members a filter matches; powers the "N members" hint. */
export async function previewFilter(
  ctx: ServiceContext,
  input: PreviewFilterInput,
): Promise<{ count: number }> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const filter =
    input.definition ??
    (input.savedFilterId ? await loadSavedFilterDefinition(ctx, input.savedFilterId) : null);
  if (!filter) throw new ValidationError('Provide a definition or a savedFilterId');
  const where = await compileMemberWhere(ctx.tenant.id, {
    base: { deletedAt: null },
    filters: [filter],
    asOf: input.asOf,
  });
  return { count: await forTenant(ctx.tenant.id).member.count({ where }) };
}
