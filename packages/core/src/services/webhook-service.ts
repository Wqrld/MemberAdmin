import { assertNotDemo, isDemoTenant } from '../demo/guard';
import {
  PERMISSIONS,
  expandEvent,
  isEventAvailable,
  isModuleAvailable,
  type EventType,
  type Release,
  type WebhookEnvelope,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withBypass, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { loadEnv } from '../config/env';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { logger } from '../observability/logger';
import { enqueue } from '../queue/queues';
import {
  decryptSecret,
  encryptSecret,
  generateToken,
  signWebhookPayload,
} from '../security/crypto';
import { recordAudit } from './audit-service';
import { releaseOf } from './module-service';

/**
 * Endpoints may only subscribe to events production mode shows this
 * association (see `EVENT_MODULES`).
 */
export function assertOfferedEvents(eventTypes: readonly string[], release: Release): void {
  const refused = eventTypes.filter((type) => !isEventAvailable(type, release));
  if (refused.length > 0) {
    throw new ValidationError(
      'Some event types are not available',
      refused.map((type) => ({ path: 'eventTypes', message: `event_unavailable:${type}` })),
    );
  }
}

const MAX_ATTEMPTS = 8;
/** Consecutive failures before an endpoint is switched off. */
const FAILURE_STREAK_LIMIT = 20;
const DELIVERY_TIMEOUT_MS = 10_000;

/**
 * Turns committed outbox events into per-endpoint delivery rows.
 *
 * Called by the relay worker, both on the nudge that follows a commit and on a
 * periodic sweep. Fanning out here (rather than at publish time) keeps the
 * business transaction short and means a subscription added a second ago still
 * receives the event.
 */
export async function relayOutboxEvents(
  tenantId: string,
  eventIds?: string[],
): Promise<{ published: number; deliveries: number }> {
  const db = forTenant(tenantId);

  const events = await db.outboxEvent.findMany({
    where: { status: 'PENDING', ...(eventIds?.length ? { id: { in: eventIds } } : {}) },
    orderBy: { occurredAt: 'asc' },
    take: 200,
    select: { id: true, type: true, payload: true, occurredAt: true },
  });
  if (events.length === 0) return { published: 0, deliveries: 0 };
  // Events of a module production mode hides are not delivered (they are still marked published).
  const release = await releaseOf({ id: tenantId });

  // Webhooks are part of the public API: while production mode hides it, nothing goes out.
  const endpoints = isModuleAvailable('publicApi', release)
    ? await db.webhookEndpoint.findMany({
        where: { active: true, disabledAt: null },
        select: { id: true, eventTypes: true },
      })
    : [];

  const deliveryIds: string[] = [];

  await withTenantTransaction(tenantId, async (uow) => {
    for (const event of events) {
      if (!isEventAvailable(event.type, release)) continue;
      const variants = expandEvent(event.type, (event.payload ?? {}) as Record<string, unknown>);
      for (const endpoint of endpoints) {
        // One delivery per endpoint and occurrence: the first name it subscribed to wins.
        const variant = variants.find((v) => endpoint.eventTypes.includes(v.type));
        if (!variant) continue;

        const envelope: WebhookEnvelope = {
          id: event.id,
          type: variant.type as EventType,
          tenantId,
          occurredAt: event.occurredAt.toISOString(),
          data: variant.data,
        };

        // The (endpoint, event) unique index makes a replayed relay a no-op.
        const delivery = await uow.tx.webhookDelivery.upsert({
          where: {
            tenantId_endpointId_eventId: { tenantId, endpointId: endpoint.id, eventId: event.id },
          },
          create: {
            tenantId,
            endpointId: endpoint.id,
            eventId: event.id,
            eventType: variant.type,
            payload: envelope as unknown as Prisma.InputJsonValue,
            nextAttemptAt: new Date(),
          },
          update: {},
          select: { id: true, status: true },
        });
        if (delivery.status === 'PENDING') deliveryIds.push(delivery.id);
      }
    }

    await uow.tx.outboxEvent.updateMany({
      where: { id: { in: events.map((event) => event.id) } },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
  });

  for (const deliveryId of deliveryIds) {
    await enqueue('webhooks', { tenantId, deliveryId });
  }

  return { published: events.length, deliveries: deliveryIds.length };
}

/**
 * Delivers one webhook. Returns normally on permanent failure so BullMQ does
 * not retry on top of our own scheduling; retries are re-enqueued explicitly
 * with the backoff recorded on the row, which keeps the schedule visible to
 * anyone debugging a flaky endpoint.
 */
export async function deliverWebhook(tenantId: string, deliveryId: string): Promise<void> {
  const db = forTenant(tenantId);
  if (await isDemoTenant(tenantId)) {
    // Demo tenants never call external URLs, whatever is stored on the endpoint.
    await db.webhookDelivery
      .update({
        where: { id: deliveryId },
        data: { status: 'EXHAUSTED', error: 'demo tenant: not delivered', nextAttemptAt: null },
      })
      .catch(() => undefined);
    return;
  }
  const delivery = await db.webhookDelivery.findUnique({
    where: { id: deliveryId },
    select: {
      id: true,
      attempt: true,
      status: true,
      payload: true,
      eventType: true,
      endpoint: {
        select: { id: true, url: true, secretEncrypted: true, active: true, disabledAt: true },
      },
    },
  });
  if (!delivery) throw new NotFoundError('Webhook delivery');
  if (delivery.status === 'SUCCEEDED' || delivery.status === 'EXHAUSTED') return;
  if (!delivery.endpoint.active || delivery.endpoint.disabledAt) return;

  const env = loadEnv();
  const secret = decryptSecret(Buffer.from(delivery.endpoint.secretEncrypted), env.ENCRYPTION_KEY);
  const body = JSON.stringify(delivery.payload);
  const attempt = delivery.attempt + 1;

  let responseStatus: number | null = null;
  let responseBody = '';
  let error: string | null = null;

  try {
    const response = await fetch(delivery.endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MemberAdmin-Webhooks/1',
        'X-MemberAdmin-Event': delivery.eventType,
        'X-MemberAdmin-Delivery': delivery.id,
        'X-MemberAdmin-Signature': signWebhookPayload(body, secret),
      },
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    responseStatus = response.status;
    responseBody = (await response.text().catch(() => '')).slice(0, 2000);
    if (!response.ok) error = `HTTP ${response.status}`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Request failed';
  }

  const succeeded = error === null;
  const exhausted = !succeeded && attempt >= MAX_ATTEMPTS;
  // 30s, 1m, 2m, 4m ... capped at an hour.
  const backoffMs = Math.min(30_000 * 2 ** (attempt - 1), 3_600_000);

  await withTenantTransaction(tenantId, async (uow) => {
    await uow.tx.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        attempt,
        status: succeeded ? 'SUCCEEDED' : exhausted ? 'EXHAUSTED' : 'FAILED',
        responseStatus,
        responseBody: responseBody || null,
        error,
        deliveredAt: succeeded ? new Date() : null,
        nextAttemptAt: succeeded || exhausted ? null : new Date(Date.now() + backoffMs),
      },
    });

    if (succeeded) {
      await uow.tx.webhookEndpoint.update({
        where: { id: delivery.endpoint.id },
        data: { failureStreak: 0 },
      });
      return;
    }

    const endpoint = await uow.tx.webhookEndpoint.update({
      where: { id: delivery.endpoint.id },
      data: { failureStreak: { increment: 1 } },
      select: { failureStreak: true },
    });
    if (endpoint.failureStreak >= FAILURE_STREAK_LIMIT) {
      await uow.tx.webhookEndpoint.update({
        where: { id: delivery.endpoint.id },
        data: { disabledAt: new Date(), active: false },
      });
      logger.warn(
        { tenantId, endpointId: delivery.endpoint.id },
        'webhook endpoint disabled after repeated failures',
      );
    }
  });

  if (!succeeded && !exhausted) {
    await enqueue('webhooks', { tenantId, deliveryId: delivery.id }, { delay: backoffMs });
  }
}

/** Re-queues deliveries whose scheduled attempt was missed (worker restart). */
export async function sweepPendingDeliveries(tenantId: string): Promise<number> {
  const due = await forTenant(tenantId).webhookDelivery.findMany({
    where: { status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: new Date() } },
    select: { id: true },
    take: 500,
  });
  for (const delivery of due) {
    await enqueue('webhooks', { tenantId, deliveryId: delivery.id });
  }
  return due.length;
}

/**
 * Creates an endpoint. The signing secret is returned exactly once — we store
 * it encrypted and can never show it again.
 */
export async function createWebhookEndpoint(
  ctx: ServiceContext,
  input: { url: string; eventTypes: EventType[]; description?: string | undefined },
): Promise<{ id: string; secret: string }> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);
  await assertNotDemo(ctx.tenant, 'webhooks');
  assertOfferedEvents(input.eventTypes, await releaseOf(ctx.tenant));
  const secret = generateToken(32);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const endpoint = await uow.tx.webhookEndpoint.create({
      data: {
        tenantId: ctx.tenant.id,
        url: input.url,
        description: input.description ?? null,
        eventTypes: input.eventTypes,
        secretEncrypted: new Uint8Array(encryptSecret(secret, loadEnv().ENCRYPTION_KEY)),
      },
      select: { id: true },
    });
    await recordAudit(uow, ctx, {
      action: 'webhook.endpoint_created',
      entityType: 'WebhookEndpoint',
      entityId: endpoint.id,
      after: { url: input.url, eventTypes: input.eventTypes },
    });
    return { id: endpoint.id, secret };
  });
}

/**
 * Cross-tenant sweep for the scheduled relay. Uses the system client purely to
 * discover which tenants have work; the work itself runs tenant by tenant.
 */
export async function tenantsWithPendingOutbox(limit = 100): Promise<string[]> {
  return withBypass(async (tx) => {
    const rows = await tx.outboxEvent.groupBy({
      by: ['tenantId'],
      where: { status: 'PENDING' },
      _count: { _all: true },
      orderBy: { tenantId: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.tenantId);
  });
}
