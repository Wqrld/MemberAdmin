import { assertNotDemo } from '../demo/guard';
import {
  PERMISSIONS,
  type ApiKeyListQuery,
  LATEST_API_VERSION,
  type ApiKeyView,
  type ApiVersion,
  type CreateApiKeyInput,
  type CreatedApiKey,
  type Page,
  type Permission,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { NotFoundError } from '../errors';
import { generateToken, hashToken } from '../security/crypto';
import { recordAudit } from './audit-service';

function toView(
  roleName: string | null,
  key: {
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    roleId: string | null;
    membershipTierIds: string[];
    apiVersion: string | null;
    rateLimitPerHour: number;
    lastUsedAt: Date | null;
    expiresAt: Date | null;
    revokedAt: Date | null;
    createdAt: Date;
  },
): ApiKeyView {
  return {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    scopes: key.scopes as Permission[],
    roleId: key.roleId,
    roleName,
    membershipTierIds: key.membershipTierIds,
    apiVersion: key.apiVersion as ApiVersion | null,
    rateLimitPerHour: key.rateLimitPerHour,
    lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
    expiresAt: key.expiresAt?.toISOString() ?? null,
    revokedAt: key.revokedAt?.toISOString() ?? null,
    createdAt: key.createdAt.toISOString(),
  };
}

export async function listApiKeys(
  ctx: ServiceContext,
  query: ApiKeyListQuery,
): Promise<Page<ApiKeyView>> {
  assertPermission(ctx, PERMISSIONS.API_KEYS_MANAGE);
  const db = forTenant(ctx.tenant.id);

  const items = await db.apiKey.findMany({
    where: query.includeRevoked ? {} : { revokedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  const roleIds = [...new Set(page.flatMap((key) => (key.roleId ? [key.roleId] : [])))];
  const roles = roleIds.length
    ? await db.role.findMany({ where: { id: { in: roleIds } }, select: { id: true, name: true } })
    : [];
  const roleNames = new Map(roles.map((role) => [role.id, role.name]));
  return {
    items: page.map((key) => toView(key.roleId ? (roleNames.get(key.roleId) ?? null) : null, key)),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

/** The raw key is returned exactly once; only its hash and an identifying prefix are stored. */
export async function createApiKey(
  ctx: ServiceContext,
  input: CreateApiKeyInput,
): Promise<CreatedApiKey> {
  assertPermission(ctx, PERMISSIONS.API_KEYS_MANAGE);
  await assertNotDemo(ctx.tenant, 'API keys');

  const raw = `ma_${generateToken(32)}`;
  const prefix = raw.slice(0, 11);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    let roleName: string | null = null;
    if (input.roleId) {
      const role = await uow.tx.role.findFirst({
        where: { id: input.roleId },
        select: { name: true },
      });
      if (!role) throw new NotFoundError('Role');
      roleName = role.name;
    }
    if (input.membershipTierIds.length > 0) {
      const found = await uow.tx.membershipTier.count({
        where: { id: { in: input.membershipTierIds } },
      });
      if (found !== new Set(input.membershipTierIds).size)
        throw new NotFoundError('Membership tier');
    }
    const key = await uow.tx.apiKey.create({
      data: {
        tenantId: ctx.tenant.id,
        name: input.name,
        prefix,
        keyHash: hashToken(raw),
        scopes: input.scopes,
        roleId: input.roleId ?? null,
        membershipTierIds: [...new Set(input.membershipTierIds)],
        apiVersion: input.apiVersion ?? LATEST_API_VERSION,
        rateLimitPerHour: input.rateLimitPerHour,
        expiresAt: input.expiresAt ?? null,
        createdById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'apikey.created',
      entityType: 'ApiKey',
      entityId: key.id,
      after: {
        name: key.name,
        scopes: key.scopes,
        roleId: key.roleId,
        membershipTierIds: key.membershipTierIds,
        apiVersion: key.apiVersion,
      },
    });
    return { ...toView(roleName, key), key: raw };
  });
}

export async function revokeApiKey(ctx: ServiceContext, keyId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.API_KEYS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const key = await uow.tx.apiKey.findUnique({
      where: { id: keyId },
      select: { id: true, revokedAt: true },
    });
    if (!key) throw new NotFoundError('API key');
    if (key.revokedAt) return;

    await uow.tx.apiKey.update({ where: { id: keyId }, data: { revokedAt: new Date() } });
    await recordAudit(uow, ctx, {
      action: 'apikey.revoked',
      entityType: 'ApiKey',
      entityId: keyId,
    });
  });
}
