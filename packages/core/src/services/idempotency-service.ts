import { createHash } from 'node:crypto';
import { Prisma, forTenant } from '@memberadmin/database';

const TTL_MS = 24 * 3_600_000;
/** An unfinished request older than this is presumed dead and may be retried. */
const STALE_LOCK_MS = 5 * 60_000;

export type IdempotencyBegin =
  | { state: 'new' }
  | { state: 'replay'; status: number; body: unknown }
  | { state: 'in_flight' }
  | { state: 'mismatch' };

/** Stable hash of method, path and body: same key + different content is an error. */
export function hashRequest(method: string, path: string, body: unknown): string {
  const canonical = JSON.stringify(body ?? null, (_k, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );
  return createHash('sha256').update(`${method.toUpperCase()} ${path}\n${canonical}`).digest('hex');
}

/**
 * Claims an idempotency key. `scopedKey` must already include the actor so one
 * user can never replay another's stored response.
 */
export async function beginIdempotent(
  tenantId: string,
  scopedKey: string,
  requestHash: string,
): Promise<IdempotencyBegin> {
  const db = forTenant(tenantId);
  const now = new Date();
  const created = await db.idempotencyKey.createMany({
    data: [{ tenantId, key: scopedKey, requestHash, expiresAt: new Date(now.getTime() + TTL_MS) }],
    skipDuplicates: true,
  });
  if (created.count === 1) return { state: 'new' };

  const existing = await db.idempotencyKey.findFirst({ where: { key: scopedKey } });
  if (!existing) return beginIdempotent(tenantId, scopedKey, requestHash);

  if (existing.expiresAt < now) {
    await db.idempotencyKey.deleteMany({ where: { id: existing.id } });
    return beginIdempotent(tenantId, scopedKey, requestHash);
  }
  if (existing.requestHash !== requestHash) return { state: 'mismatch' };
  if (existing.completedAt && existing.responseCode != null) {
    return { state: 'replay', status: existing.responseCode, body: existing.responseBody };
  }
  if (now.getTime() - existing.lockedAt.getTime() > STALE_LOCK_MS) {
    // Take over: refresh the lock so only one retry proceeds.
    const taken = await db.idempotencyKey.updateMany({
      where: { id: existing.id, lockedAt: existing.lockedAt },
      data: { lockedAt: now },
    });
    return taken.count === 1 ? { state: 'new' } : { state: 'in_flight' };
  }
  return { state: 'in_flight' };
}

export async function completeIdempotent(
  tenantId: string,
  scopedKey: string,
  status: number,
  body: unknown,
): Promise<void> {
  await forTenant(tenantId).idempotencyKey.updateMany({
    where: { key: scopedKey },
    data: {
      responseCode: status,
      responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      completedAt: new Date(),
    },
  });
}

/** Server errors are not remembered: the client must be able to retry. */
export async function releaseIdempotent(tenantId: string, scopedKey: string): Promise<void> {
  await forTenant(tenantId).idempotencyKey.deleteMany({ where: { key: scopedKey } });
}
