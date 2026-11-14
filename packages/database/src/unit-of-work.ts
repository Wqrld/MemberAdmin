import { Prisma } from '@prisma/client';
import { getBaseClient, setBypassScope, setTenantScope, type TransactionClient } from './client';

export interface DomainEventInput {
  /** Dotted event name, e.g. `activity.signup.created`. */
  type: string;
  payload: Record<string, unknown>;
  correlationId?: string | undefined;
}

export interface CommittedEvent extends DomainEventInput {
  id: string;
  tenantId: string;
}

/**
 * A single business transaction.
 *
 * Domain events published here are written to `outbox_events` inside the same
 * database transaction as the state change. Either both land or neither does,
 * so a webhook can never describe something that was rolled back — and a
 * committed change can never silently fail to notify.
 */
export interface UnitOfWork {
  readonly tenantId: string;
  readonly tx: TransactionClient;
  publish(event: DomainEventInput): void;
  /** Runs after a successful commit. Failures are logged, never rethrown. */
  afterCommit(hook: () => void | Promise<void>): void;
}

type CommitListener = (events: CommittedEvent[]) => void | Promise<void>;

const commitListeners: CommitListener[] = [];

/**
 * Registered once at boot by the API and worker processes to nudge the outbox
 * relay as soon as events are committed. The relay also polls, so a missed
 * notification only costs latency, never delivery.
 */
export function onEventsCommitted(listener: CommitListener): void {
  commitListeners.push(listener);
}

export interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  timeoutMs?: number;
  maxWaitMs?: number;
  correlationId?: string | undefined;
}

async function runUnitOfWork<T>(
  scope: (tx: TransactionClient) => Promise<void>,
  tenantId: string,
  fn: (uow: UnitOfWork) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const events: DomainEventInput[] = [];
  const hooks: Array<() => void | Promise<void>> = [];

  const { result, committed } = await getBaseClient().$transaction(
    async (tx) => {
      await scope(tx);

      const uow: UnitOfWork = {
        tenantId,
        tx,
        publish: (event) => void events.push(event),
        afterCommit: (hook) => void hooks.push(hook),
      };

      const value = await fn(uow);

      if (events.length === 0) {
        return { result: value, committed: [] as CommittedEvent[] };
      }

      const rows = await Promise.all(
        events.map((event) =>
          tx.outboxEvent.create({
            data: {
              tenantId,
              type: event.type,
              payload: event.payload as Prisma.InputJsonValue,
              correlationId: event.correlationId ?? options.correlationId ?? null,
            },
            select: { id: true },
          }),
        ),
      );

      return {
        result: value,
        committed: rows.map((row, index) => ({ id: row.id, tenantId, ...events[index]! })),
      };
    },
    {
      isolationLevel: options.isolationLevel ?? Prisma.TransactionIsolationLevel.ReadCommitted,
      timeout: options.timeoutMs ?? 10_000,
      maxWait: options.maxWaitMs ?? 5_000,
    },
  );

  for (const hook of hooks) {
    try {
      await hook();
    } catch (error) {
      console.error('[unit-of-work] after-commit hook failed', error);
    }
  }

  if (committed.length > 0) {
    for (const listener of commitListeners) {
      try {
        await listener(committed);
      } catch (error) {
        console.error('[unit-of-work] commit listener failed', error);
      }
    }
  }

  return result;
}

/**
 * Runs `fn` in a transaction pinned to one tenant. The RLS session variable is
 * set once for the whole transaction, so this is both safer and cheaper than
 * issuing several queries through a per-tenant client.
 */
export function withTenantTransaction<T>(
  tenantId: string,
  fn: (uow: UnitOfWork) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  return runUnitOfWork((tx) => setTenantScope(tx, tenantId), tenantId, fn, options);
}

/**
 * Same, but with row-level security lifted. Reserved for provisioning and
 * cross-tenant maintenance; a `tenantId` is still required so that any events
 * and audit records stay attributable.
 */
export function withSystemTransaction<T>(
  tenantId: string,
  fn: (uow: UnitOfWork) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  return runUnitOfWork(setBypassScope, tenantId, fn, options);
}

/**
 * A transaction with row-level security lifted and no tenant attached.
 *
 * For housekeeping that spans tenants and publishes no events: expiring
 * sessions, sweeping the outbox, purging exports. Without this the maintenance
 * jobs would run under the application role with no tenant set and quietly
 * affect zero rows.
 */
export async function withBypass<T>(fn: (tx: TransactionClient) => Promise<T>): Promise<T> {
  return getBaseClient().$transaction(async (tx) => {
    await setBypassScope(tx);
    return fn(tx);
  });
}

/**
 * Runs with the audit log's append-only trigger disarmed.
 *
 * The trigger exists so no code path can quietly rewrite history, which means
 * the two operations that legitimately remove audit rows — retention pruning
 * and deleting a tenant outright — need an explicit, greppable opt-out rather
 * than a weaker trigger. The flag is transaction-local, so it cannot leak onto
 * a pooled connection.
 */
export async function withAuditMaintenance<T>(
  fn: (tx: TransactionClient) => Promise<T>,
): Promise<T> {
  return getBaseClient().$transaction(async (tx) => {
    await setBypassScope(tx);
    await tx.$executeRaw`SELECT set_config('app.allow_audit_maintenance', 'on', true)`;
    return fn(tx);
  });
}
