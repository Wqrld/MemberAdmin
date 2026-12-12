import { assertNotDemo } from '../demo/guard';
import {
  PERMISSIONS,
  isEventAvailable,
  type Release,
  type Page,
  type UpdateWebhookEndpointInput,
  type WebhookDeliveryListQuery,
  type WebhookDeliveryView,
  type WebhookEndpointView,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { ConflictError, NotFoundError } from '../errors';
import { enqueue } from '../queue/queues';
import { diffFields, recordAudit } from './audit-service';
import { releaseOf } from './module-service';
import { assertOfferedEvents } from './webhook-service';

export { createWebhookEndpoint } from './webhook-service';

function toView(
  endpoint: {
    id: string;
    url: string;
    description: string | null;
    eventTypes: string[];
    active: boolean;
    disabledAt: Date | null;
    failureStreak: number;
    createdAt: Date;
    updatedAt: Date;
  },
  release: Release,
): WebhookEndpointView {
  return {
    id: endpoint.id,
    url: endpoint.url,
    description: endpoint.description,
    // Subscriptions to events of a module production mode hides are kept, not shown.
    eventTypes: endpoint.eventTypes.filter((type) => isEventAvailable(type, release)),
    active: endpoint.active,
    disabledAt: endpoint.disabledAt?.toISOString() ?? null,
    failureStreak: endpoint.failureStreak,
    createdAt: endpoint.createdAt.toISOString(),
    updatedAt: endpoint.updatedAt.toISOString(),
  };
}

export async function listWebhookEndpoints(
  ctx: ServiceContext,
): Promise<Page<WebhookEndpointView>> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);
  const items = await forTenant(ctx.tenant.id).webhookEndpoint.findMany({
    orderBy: { createdAt: 'desc' },
  });
  const release = await releaseOf(ctx.tenant);
  return { items: items.map((item) => toView(item, release)), nextCursor: null };
}

export async function updateWebhookEndpoint(
  ctx: ServiceContext,
  endpointId: string,
  input: UpdateWebhookEndpointInput,
): Promise<WebhookEndpointView> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);
  await assertNotDemo(ctx.tenant, 'webhooks');
  const release = await releaseOf(ctx.tenant);
  if (input.eventTypes) assertOfferedEvents(input.eventTypes, release);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.webhookEndpoint.findUnique({ where: { id: endpointId } });
    if (!before) throw new NotFoundError('Webhook endpoint');

    // Hidden subscriptions are not shown, so they cannot be sent back: keep them.
    const kept = before.eventTypes.filter((type) => !isEventAvailable(type, release));
    const eventTypes = input.eventTypes ? [...input.eventTypes, ...kept] : undefined;
    const data = {
      ...input,
      ...(eventTypes ? { eventTypes } : {}),
      ...(input.active ? { disabledAt: null, failureStreak: 0 } : {}),
    };
    const endpoint = await uow.tx.webhookEndpoint.update({ where: { id: endpointId }, data });

    const changes = diffFields(before, input);
    if (changes) {
      await recordAudit(uow, ctx, {
        action: 'webhook.endpoint_updated',
        entityType: 'WebhookEndpoint',
        entityId: endpointId,
        before: changes.before,
        after: changes.after,
      });
    }
    return toView(endpoint, release);
  });
}

export async function deleteWebhookEndpoint(
  ctx: ServiceContext,
  endpointId: string,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const endpoint = await uow.tx.webhookEndpoint.findUnique({
      where: { id: endpointId },
      select: { id: true },
    });
    if (!endpoint) throw new NotFoundError('Webhook endpoint');

    await uow.tx.webhookDelivery.deleteMany({ where: { endpointId } });
    await uow.tx.webhookEndpoint.delete({ where: { id: endpointId } });
    await recordAudit(uow, ctx, {
      action: 'webhook.endpoint_deleted',
      entityType: 'WebhookEndpoint',
      entityId: endpointId,
    });
  });
}

// --- Delivery log ---------------------------------------------------------------

type DeliveryRow = {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryView['status'];
  attempt: number;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
  nextAttemptAt: Date | null;
  deliveredAt: Date | null;
  createdAt: Date;
  payload: unknown;
};

function toDeliveryView(row: DeliveryRow): WebhookDeliveryView {
  return {
    id: row.id,
    endpointId: row.endpointId,
    eventId: row.eventId,
    eventType: row.eventType,
    status: row.status,
    attempts: row.attempt,
    responseStatus: row.responseStatus,
    responseExcerpt: row.responseBody ? row.responseBody.slice(0, 300) : null,
    error: row.error,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    payloadExcerpt: JSON.stringify(row.payload ?? {}).slice(0, 500),
  };
}

/** Newest first. Payload and response are excerpts; the signed body is never re-exposed in full. */
export async function listWebhookDeliveries(
  ctx: ServiceContext,
  endpointId: string,
  query: WebhookDeliveryListQuery,
): Promise<Page<WebhookDeliveryView>> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);
  const db = forTenant(ctx.tenant.id);
  const endpoint = await db.webhookEndpoint.findFirst({
    where: { id: endpointId },
    select: { id: true },
  });
  if (!endpoint) throw new NotFoundError('Webhook endpoint');

  const rows = await db.webhookDelivery.findMany({
    where: {
      endpointId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.eventType ? { eventType: query.eventType } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: page.map(toDeliveryView),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

/**
 * Sends the stored envelope again (same event id, so receivers can dedupe),
 * with a fresh attempt budget. Works for any state, including already
 * succeeded deliveries; refused while the endpoint is off.
 */
export async function redeliverWebhook(
  ctx: ServiceContext,
  endpointId: string,
  deliveryId: string,
): Promise<WebhookDeliveryView> {
  assertPermission(ctx, PERMISSIONS.WEBHOOKS_MANAGE);
  await assertNotDemo(ctx.tenant, 'webhooks');

  const view = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const delivery = await uow.tx.webhookDelivery.findFirst({
      where: { id: deliveryId, endpointId },
      include: { endpoint: { select: { active: true, disabledAt: true } } },
    });
    if (!delivery) throw new NotFoundError('Webhook delivery');
    if (!delivery.endpoint.active || delivery.endpoint.disabledAt) {
      throw new ConflictError(
        'webhook.endpoint_disabled',
        'Re-enable the endpoint before redelivering',
      );
    }
    const updated = await uow.tx.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: 'PENDING',
        attempt: 0,
        error: null,
        deliveredAt: null,
        nextAttemptAt: new Date(),
      },
    });
    await recordAudit(uow, ctx, {
      action: 'webhook.redelivered',
      entityType: 'WebhookDelivery',
      entityId: deliveryId,
      after: { endpointId, eventType: delivery.eventType },
    });
    return toDeliveryView(updated);
  });

  await enqueue('webhooks', { tenantId: ctx.tenant.id, deliveryId });
  return view;
}
