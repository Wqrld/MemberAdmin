import { Queue, type JobsOptions } from 'bullmq';
import { onEventsCommitted } from '@memberadmin/database';
import { createQueueConnection } from '../redis';

/**
 * Queue topology.
 *
 * One queue per concern rather than one big queue: a backlog of newsletter
 * sends must never delay a login link, and the queues can be given different
 * worker counts and concurrency in Kubernetes.
 */
export const QUEUES = {
  email: 'email',
  outbox: 'outbox',
  webhooks: 'webhooks',
  reminders: 'reminders',
  verification: 'verification',
  exports: 'exports',
  imports: 'imports',
  billing: 'billing',
  maintenance: 'maintenance',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export interface JobPayloads {
  email: { emailMessageId: string; tenantId: string };
  outbox: { tenantId: string; eventIds?: string[] };
  webhooks: { tenantId: string; deliveryId: string };
  reminders:
    | { kind: 'activity'; tenantId: string; activityId: string }
    | { kind: 'payment'; tenantId: string; chargeId: string };
  verification: { tenantId: string; memberId: string };
  exports: { tenantId: string; exportJobId: string };
  imports: { tenantId: string; importJobId: string };
  billing: { tenantId: string; runId: string };
  maintenance:
    | { kind: 'materialise-series'; tenantId: string; seriesId: string }
    | { kind: 'expire-sessions' }
    | { kind: 'sweep-outbox' }
    | { kind: 'purge-exports' }
    | { kind: 'apply-resignations' }
    | { kind: 'tab-billing' }
    | { kind: 'send-campaigns' }
    | { kind: 'apply-handovers' }
    | { kind: 'payment-reminders' }
    | { kind: 'expire-unpaid-memberships' }
    | { kind: 'sync-refunds' }
    | { kind: 'verify-domains' }
    | { kind: 'purge-demo-sandboxes' }
    | { kind: 'expire-ticket-holds' }
    | { kind: 'purge-ticket-buyers' };
}

/**
 * Defaults every job inherits. Jobs are written to be idempotent, so retrying
 * is always safe; exponential backoff keeps a flapping upstream from turning
 * into a thundering herd.
 */
const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { age: 3_600, count: 1_000 },
  // Kept around so failures are visible in the dashboard and can be replayed.
  removeOnFail: { age: 7 * 24 * 3_600 },
};

type TypedQueue<N extends QueueName> = Queue<JobPayloads[N], void, string>;

const queues = new Map<QueueName, Queue<unknown, void, string>>();

export function getQueue<N extends QueueName>(name: N): TypedQueue<N> {
  let queue = queues.get(name);
  if (!queue) {
    queue = new Queue(name, {
      connection: createQueueConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queues.set(name, queue);
  }
  return queue as TypedQueue<N>;
}

export async function enqueue<N extends QueueName>(
  name: N,
  payload: JobPayloads[N],
  options?: JobsOptions,
): Promise<void> {
  // The cast is only to erase BullMQ's conditional name type, which cannot be
  // reduced while `N` is still generic. `getQueue` keeps the payload typed.
  await (getQueue(name) as Queue).add(name, payload, options);
}

/** Adds many jobs in chunks of 500 (one Redis round trip per chunk). */
export async function enqueueBulk<N extends QueueName>(
  name: N,
  jobs: Array<{ payload: JobPayloads[N]; options?: JobsOptions }>,
): Promise<void> {
  const queue = getQueue(name) as Queue;
  for (let i = 0; i < jobs.length; i += 500) {
    await queue.addBulk(
      jobs.slice(i, i + 500).map((job) => ({
        name,
        data: job.payload,
        ...(job.options ? { opts: job.options } : {}),
      })),
    );
  }
}

export async function closeQueues(): Promise<void> {
  await Promise.all([...queues.values()].map((queue) => queue.close()));
  queues.clear();
}

/**
 * Bridges committed domain events to the queue. The relay also sweeps the
 * outbox on a schedule, so this is a latency optimisation — never the only
 * delivery path.
 */
export function wireOutboxRelay(): void {
  onEventsCommitted(async (events) => {
    const byTenant = new Map<string, string[]>();
    for (const event of events) {
      byTenant.set(event.tenantId, [...(byTenant.get(event.tenantId) ?? []), event.id]);
    }
    await Promise.all(
      [...byTenant].map(([tenantId, eventIds]) => enqueue('outbox', { tenantId, eventIds })),
    );
  });
}
