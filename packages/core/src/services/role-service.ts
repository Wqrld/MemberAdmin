import {
  PERMISSIONS,
  type CreateRoleInput,
  type Page,
  type RoleListQuery,
  type UpdateRoleInput,
} from '@memberadmin/contracts';
import {
  Prisma,
  forTenant,
  withTenantTransaction,
  type TransactionClient,
} from '@memberadmin/database';
import { assertPermission, canAny } from '../authz';
import type { ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { displayName } from './auth-service';
import { diffFields, recordAudit } from './audit-service';

const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  permissions: true,
  isSystem: true,
  isDefault: true,
  createdAt: true,
} satisfies Prisma.RoleSelect;

export type RoleRecord = Prisma.RoleGetPayload<{ select: typeof roleSelect }>;

export async function listRoles(
  ctx: ServiceContext,
  query: RoleListQuery,
): Promise<Page<RoleRecord>> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  const db = forTenant(ctx.tenant.id);

  const items = await db.role.findMany({
    select: roleSelect,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return { items: page, nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

export async function createRole(ctx: ServiceContext, input: CreateRoleInput): Promise<RoleRecord> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const taken = await uow.tx.role.findUnique({
      where: { tenantId_key: { tenantId: ctx.tenant.id, key: input.key } },
      select: { id: true },
    });
    if (taken) throw new ConflictError('role.key_taken', 'That key is already in use');

    if (input.isDefault) await clearOtherDefaults(uow.tx, ctx.tenant.id);

    const role = await uow.tx.role.create({
      data: { ...input, tenantId: ctx.tenant.id, isSystem: false },
      select: roleSelect,
    });
    await recordAudit(uow, ctx, {
      action: 'role.created',
      entityType: 'Role',
      entityId: role.id,
      after: { key: role.key, permissions: role.permissions },
    });
    return role;
  });
}

export async function updateRole(
  ctx: ServiceContext,
  roleId: string,
  input: UpdateRoleInput,
): Promise<RoleRecord> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.role.findUnique({ where: { id: roleId }, select: roleSelect });
    if (!before) throw new NotFoundError('Role');

    if (input.isDefault) await clearOtherDefaults(uow.tx, ctx.tenant.id, roleId);

    const role = await uow.tx.role.update({
      where: { id: roleId },
      data: input,
      select: roleSelect,
    });
    const changes = diffFields(before, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'role.updated',
        entityType: 'Role',
        entityId: roleId,
        before: changes.before,
        after: changes.after,
      });
    }
    return role;
  });
}

/** System roles (seeded per tenant) cannot be removed, so a board can never lock itself out. */
export async function deleteRole(ctx: ServiceContext, roleId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const role = await uow.tx.role.findUnique({
      where: { id: roleId },
      select: { id: true, key: true, isSystem: true },
    });
    if (!role) throw new NotFoundError('Role');
    if (role.isSystem) throw new ConflictError('role.is_system', 'System roles cannot be deleted');

    await uow.tx.memberRole.deleteMany({ where: { roleId } });
    await uow.tx.role.delete({ where: { id: roleId } });
    await recordAudit(uow, ctx, {
      action: 'role.deleted',
      entityType: 'Role',
      entityId: roleId,
      before: { key: role.key },
    });
  });
}

/** Default-ness moves rather than stacks: exactly one role is granted on approval. */
async function clearOtherDefaults(
  tx: TransactionClient,
  tenantId: string,
  exceptRoleId?: string,
): Promise<void> {
  await tx.role.updateMany({
    where: { tenantId, isDefault: true, ...(exceptRoleId ? { id: { not: exceptRoleId } } : {}) },
    data: { isDefault: false },
  });
}

export interface RoleMemberItem {
  memberId: string;
  displayName: string;
  email: string;
  grantedAt: string;
  /** Null for a permanent grant. */
  expiresAt: string | null;
}

/**
 * Who holds a role (needs `roles:manage` or `members:read`). Includes grants
 * that have expired so the board can see and clean them up; trashed members
 * are left out.
 */
export async function listRoleMembers(
  ctx: ServiceContext,
  roleId: string,
  query: RoleListQuery,
): Promise<Page<RoleMemberItem>> {
  if (!canAny(ctx.actor, [PERMISSIONS.ROLES_MANAGE, PERMISSIONS.MEMBERS_READ])) {
    throw new ForbiddenError(
      `Missing permission: ${PERMISSIONS.ROLES_MANAGE}`,
      'missing_permission',
    );
  }
  const db = forTenant(ctx.tenant.id);
  const role = await db.role.findFirst({ where: { id: roleId }, select: { id: true } });
  if (!role) throw new NotFoundError('Role');

  const rows = await db.memberRole.findMany({
    where: { roleId, member: { deletedAt: null } },
    select: {
      memberId: true,
      grantedAt: true,
      expiresAt: true,
      member: {
        select: {
          firstName: true,
          preferredName: true,
          namePrefix: true,
          lastName: true,
          email: true,
        },
      },
    },
    orderBy: [{ member: { lastName: 'asc' } }, { memberId: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor
      ? {
          cursor: {
            tenantId_memberId_roleId: { tenantId: ctx.tenant.id, memberId: query.cursor, roleId },
          },
          skip: 1,
        }
      : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: page.map((row) => ({
      memberId: row.memberId,
      displayName: displayName(row.member),
      email: row.member.email,
      grantedAt: row.grantedAt.toISOString(),
      expiresAt: row.expiresAt?.toISOString() ?? null,
    })),
    nextCursor: hasMore ? (page.at(-1)?.memberId ?? null) : null,
  };
}
