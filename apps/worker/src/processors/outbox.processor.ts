import {
  deliverWebhook,
  logger,
  relayOutboxEvents,
  sweepPendingDeliveries,
  tenantsWithPendingOutbox,
  type JobPayloads,
} from '@memberadmin/core';

/** Fans committed domain events out to the tenant's webhook endpoints. */
export async function processOutbox(payload: JobPayloads['outbox']): Promise<void> {
  const result = await relayOutboxEvents(payload.tenantId, payload.eventIds);
  if (result.published > 0) {
    logger.debug({ tenantId: payload.tenantId, ...result }, 'outbox relayed');
  }
}

export async function processWebhookDelivery(payload: JobPayloads['webhooks']): Promise<void> {
  await deliverWebhook(payload.tenantId, payload.deliveryId);
}

/**
 * Safety net for the relay.
 *
 * The nudge that follows a commit can be lost (Redis restart, worker crash
 * between commit and enqueue). This sweep guarantees that every committed event
 * is eventually published, which is the whole point of using an outbox.
 */
export async function sweepOutbox(): Promise<void> {
  const tenantIds = await tenantsWithPendingOutbox();
  for (const tenantId of tenantIds) {
    await relayOutboxEvents(tenantId);
    await sweepPendingDeliveries(tenantId);
  }
  if (tenantIds.length > 0) {
    logger.info({ tenants: tenantIds.length }, 'outbox sweep completed');
  }
}
