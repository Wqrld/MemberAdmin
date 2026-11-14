import {
  HttpVerificationAdapter,
  InMemoryEmailAdapter,
  LocalStorageAdapter,
  MollieAdapter,
  SmtpEmailAdapter,
  loadEnv,
  registerPorts,
  wireOutboxRelay,
} from '@memberadmin/core';

/**
 * Composition root.
 *
 * The one place that decides which concrete adapter satisfies each port. Tests
 * call `registerPorts` with fakes instead; nothing in the domain knows the
 * difference.
 */
export function bootstrap(): void {
  const env = loadEnv();

  registerPorts({
    email: env.isTest ? new InMemoryEmailAdapter() : new SmtpEmailAdapter(),
    payments: new MollieAdapter(),
    storage: new LocalStorageAdapter(),
    verification: new HttpVerificationAdapter(),
  });

  // Committed domain events nudge the outbox relay instead of waiting for the
  // periodic sweep.
  wireOutboxRelay();
}
