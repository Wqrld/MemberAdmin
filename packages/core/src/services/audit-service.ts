import {
  PERMISSIONS,
  type AuditEntry,
  type AuditListQuery,
  type Page,
} from '@memberadmin/contracts';
import { forTenant, type Prisma, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { actorId, type ServiceContext } from '../context';

export interface AuditInput {
  /** Verb phrase in past tense, e.g. `member.approved`. */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

/** Never written to the audit log even if a caller passes them by accident. */
const REDACTED_KEYS = new Set([
  'password',
  'passwordHash',
  'tokenHash',
  'secret',
  'secretEncrypted',
  'keyHash',
  'totpSecret',
  'recoveryCodeHashes',
]);

/**
 * Appends to the audit trail inside the caller's transaction, so an action and
 * its record commit together.
 */
export async function recordAudit(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: AuditInput,
): Promise<void> {
  await uow.tx.auditLog.create({
    data: {
      tenantId: ctx.tenant.id,
      actorType: ctx.actor.type,
      actorId: actorId(ctx.actor),
      actorLabel: ctx.actor.label,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      before: redact(input.before) as Prisma.InputJsonValue,
      after: redact(input.after) as Prisma.InputJsonValue,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      requestId: ctx.requestId,
    },
  });
}

/** Read-only projection of the append-only trail: what changed and who did it. */
export async function listAudit(
  ctx: ServiceContext,
  query: AuditListQuery,
): Promise<Page<AuditEntry>> {
  assertPermission(ctx, PERMISSIONS.AUDIT_READ);
  const db = forTenant(ctx.tenant.id);

  const where: Prisma.AuditLogWhereInput = {
    ...(query.action ? { action: query.action } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.entityId ? { entityId: query.entityId } : {}),
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
  };

  const items = await db.auditLog.findMany({
    where,
    orderBy: [{ [query.sort]: query.direction }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: page.map((entry) => ({
      id: entry.id,
      actorType: entry.actorType,
      actorId: entry.actorId,
      actorLabel: entry.actorLabel,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      ipAddress: entry.ipAddress,
      createdAt: entry.createdAt.toISOString(),
    })),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

/**
 * Reduces a before/after pair to the fields that actually changed. Logging the
 * whole row on every edit makes the trail unreadable and stores more personal
 * data than the audit purpose justifies.
 */
export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const changedBefore: Record<string, unknown> = {};
  const changedAfter: Record<string, unknown> = {};

  for (const [key, next] of Object.entries(after)) {
    if (next === undefined) continue;
    const previous = before[key];
    if (equal(previous, next)) continue;
    changedBefore[key] = previous ?? null;
    changedAfter[key] = next;
  }

  return Object.keys(changedAfter).length > 0
    ? { before: changedBefore, after: changedAfter }
    : null;
}

function equal(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Date || b instanceof Date) return String(a) === String(b);
  if (a === null || b === null) return a === b;
  if (typeof a === 'object' || typeof b === 'object')
    return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

function redact(value: Record<string, unknown> | null | undefined): unknown {
  if (!value) return undefined;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    output[key] = REDACTED_KEYS.has(key) ? '[redacted]' : entry;
  }
  return output;
}
