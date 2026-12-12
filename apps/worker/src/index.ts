import {
  QUEUES,
  applyDueResignations,
  runBillingRun,
  startDueTabRuns,
  runImportCommit,
  sendDueCampaigns,
  applyDueHandovers,
  closeQueues,
  closeRedis,
  createQueueConnection,
  getQueue,
  loadEnv,
  logReleaseMode,
  logger,
  pollPendingRefunds,
  expireTicketHolds,
  purgeTicketBuyerData,
  purgeExpiredSandboxes,
  retryPendingDomains,
  registerPorts,
  wireOutboxRelay,
  HttpVerificationAdapter,
  LocalStorageAdapter,
  MollieAdapter,
  SmtpEmailAdapter,
  type JobPayloads,
  type QueueName,
} from '@memberadmin/core';
import { disconnect } from '@memberadmin/database';
import { Worker, type Processor } from 'bullmq';
import { processEmail } from './processors/email.processor';
import {
  materialiseAllSeries,
  purgeExpiredAuthState,
  purgeExpiredExports,
} from './processors/maintenance.processor';
import { processOutbox, processWebhookDelivery, sweepOutbox } from './processors/outbox.processor';
import {
  processActivityReminder,
  processPaymentReminders,
  sweepPaymentReminders,
  sweepUnpaidExpiry,
} from './processors/reminders.processor';
import { processExport } from './processors/exports.processor';
import { processVerification } from './processors/verification.processor';

loadEnv();
logReleaseMode();

registerPorts({
  email: new SmtpEmailAdapter(),
  payments: new MollieAdapter(),
  storage: new LocalStorageAdapter(),
  verification: new HttpVerificationAdapter(),
});
wireOutboxRelay();

/**
 * Concurrency per queue.
 *
 * Email and webhooks are IO-bound and safe to run wide; the outbox relay is
 * kept narrow because it writes fan-out rows and there is no gain in racing
 * itself. In Kubernetes these are also the natural split points for separate
 * deployments — the same image with a queue filter.
 */
const CONCURRENCY: Record<QueueName, number> = {
  email: 10,
  outbox: 2,
  webhooks: 10,
  reminders: 4,
  verification: 4,
  exports: 2,
  imports: 1,
  billing: 1,
  maintenance: 1,
};

const workers: Worker[] = [];

/**
 * Outbound mail is throttled for the whole platform: SMTP relays and
 * providers rate-limit (or start flagging) senders that burst. Transactional
 * mail still goes first because campaign jobs carry a lower priority.
 */
const LIMITERS: Partial<Record<QueueName, { max: number; duration: number }>> = {
  email: { max: loadEnv().EMAIL_RATE_PER_SECOND, duration: 1_000 },
};

function register<N extends QueueName>(name: N, processor: Processor<JobPayloads[N]>): void {
  const limiter = LIMITERS[name];
  const worker = new Worker(name, processor, {
    connection: createQueueConnection(),
    concurrency: CONCURRENCY[name],
    ...(limiter ? { limiter } : {}),
  });

  worker.on('failed', (job, error) => {
    logger.error(
      { queue: name, jobId: job?.id, attempt: job?.attemptsMade, err: error },
      'job failed',
    );
  });
  worker.on('completed', (job) => {
    logger.debug({ queue: name, jobId: job.id }, 'job completed');
  });

  workers.push(worker as Worker);
}

register(QUEUES.email, async (job) =>
  processEmail(job.data, {
    finalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
  }),
);
register(QUEUES.outbox, async (job) => processOutbox(job.data));
register(QUEUES.webhooks, async (job) => processWebhookDelivery(job.data));

register(QUEUES.reminders, async (job) => {
  if (job.data.kind === 'activity') return processActivityReminder(job.data);
  return processPaymentReminders(job.data.tenantId);
});

register(QUEUES.exports, async (job) => processExport(job.data));
register(QUEUES.imports, async (job) => runImportCommit(job.data.tenantId, job.data.importJobId));
register(QUEUES.billing, async (job) => runBillingRun(job.data.tenantId, job.data.runId));
register(QUEUES.verification, async (job) => processVerification(job.data));

/**
 * Each maintenance job states whether it is gated by a module. Gated jobs read
 * the module set resolved under production mode (`isModuleEnabled`), so a module
 * the release hides acts as switched off. Retention, cleanup and money already
 * in flight always run: personal data must still go, and payments must still
 * settle, for an association whose module was hidden after use.
 */
register(QUEUES.maintenance, async (job) => {
  switch (job.data.kind) {
    case 'materialise-series': // gated: activities
      return materialiseAllSeries();
    case 'sweep-outbox': // always: core relay; hidden modules' events are dropped at fan-out
      return sweepOutbox();
    case 'expire-sessions': // always: retention
      return purgeExpiredAuthState();
    case 'purge-exports': // always: retention
      return purgeExpiredExports();
    case 'send-campaigns': // gated: campaigns
      await sendDueCampaigns();
      return;
    case 'apply-handovers': // always: core (board handovers)
      await applyDueHandovers();
      return;
    case 'apply-resignations': // always: an approved resignation must take effect
      await applyDueResignations();
      return;
    case 'payment-reminders': // gated: invoicing (dues for the unpaid-dues step)
      await sweepPaymentReminders();
      return;
    case 'tab-billing': {
      // gated: tab
      const started = await startDueTabRuns();
      if (started > 0) logger.info({ started }, 'activity tab runs started');
      return;
    }
    case 'expire-unpaid-memberships': // gated: dues
      await sweepUnpaidExpiry();
      return;
    case 'purge-demo-sandboxes': {
      // always: retention (sandboxes are not resolvable once expired)
      const removed = await purgeExpiredSandboxes();
      if (removed > 0) logger.info({ removed }, 'purged expired demo sandboxes');
      return;
    }
    case 'verify-domains': {
      // gated: customDomains
      const verified = await retryPendingDomains();
      if (verified > 0) logger.info({ verified }, 'custom domains verified');
      return;
    }
    case 'expire-ticket-holds': {
      // always: releases seats and settles payments already made
      const expired = await expireTicketHolds();
      if (expired > 0) logger.info({ expired }, 'ticket holds expired');
      return;
    }
    case 'purge-ticket-buyers': {
      // always: retention of non-member buyer data
      const purged = await purgeTicketBuyerData();
      if (purged > 0) logger.info({ purged }, 'ticket buyer data purged');
      return;
    }
    case 'sync-refunds': {
      // always: refunds already in flight must settle
      const checked = await pollPendingRefunds();
      if (checked > 0) logger.info({ checked }, 'polled pending refunds');
      return;
    }
  }
});

/**
 * Recurring work.
 *
 * Registered with stable job ids so that restarting or scaling the workers
 * cannot end up with the same schedule running twice — BullMQ keeps one
 * repeatable entry per id in Redis.
 */
async function scheduleRecurringJobs(): Promise<void> {
  const maintenance = getQueue(QUEUES.maintenance);
  await maintenance.add(
    'sweep-outbox',
    { kind: 'sweep-outbox' },
    { repeat: { every: 60_000 }, jobId: 'cron:sweep-outbox' },
  );
  await maintenance.add(
    'materialise-series',
    { kind: 'materialise-series', tenantId: '', seriesId: '' },
    { repeat: { pattern: '0 3 * * *' }, jobId: 'cron:materialise-series' },
  );
  await maintenance.add(
    'expire-sessions',
    { kind: 'expire-sessions' },
    { repeat: { pattern: '30 3 * * *' }, jobId: 'cron:expire-sessions' },
  );
  await maintenance.add(
    'purge-exports',
    { kind: 'purge-exports' },
    { repeat: { pattern: '0 4 * * *' }, jobId: 'cron:purge-exports' },
  );
  await maintenance.add(
    'send-campaigns',
    { kind: 'send-campaigns' },
    { repeat: { every: 60_000 }, jobId: 'cron:send-campaigns' },
  );
  await maintenance.add(
    'apply-handovers',
    { kind: 'apply-handovers' },
    { repeat: { every: 300_000 }, jobId: 'cron:apply-handovers' },
  );
  await maintenance.add(
    'apply-resignations',
    { kind: 'apply-resignations' },
    { repeat: { pattern: '15 0 * * *' }, jobId: 'cron:apply-resignations' },
  );
  // Before the 09:00 reminders; a no-op for associations that left the setting off.
  await maintenance.add(
    'expire-unpaid-memberships',
    { kind: 'expire-unpaid-memberships' },
    {
      repeat: { pattern: '0 6 * * *', tz: 'Europe/Amsterdam' },
      jobId: 'cron:expire-unpaid-memberships',
    },
  );
  // Activity tab roll-up: starts the run of the period once its billing day has arrived. Daily, so
  // a day the worker was down is caught up; the period key guarantees one run per period.
  await maintenance.add(
    'tab-billing',
    { kind: 'tab-billing' },
    { repeat: { pattern: '0 7 * * *', tz: 'Europe/Amsterdam' }, jobId: 'cron:tab-billing' },
  );
  await maintenance.add(
    'payment-reminders',
    { kind: 'payment-reminders' },
    { repeat: { pattern: '0 9 * * *', tz: 'Europe/Amsterdam' }, jobId: 'cron:payment-reminders' },
  );
  // Custom domains waiting for the association to publish their DNS records.
  await maintenance.add(
    'verify-domains',
    { kind: 'verify-domains' },
    { repeat: { every: 5 * 60_000 }, jobId: 'cron:verify-domains' },
  );
  // Safety net for missed Mollie webhooks: refunds still in flight are re-checked.
  await maintenance.add(
    'sync-refunds',
    { kind: 'sync-refunds' },
    { repeat: { every: 30 * 60_000 }, jobId: 'cron:sync-refunds' },
  );
  // Public tickets: release seats whose payment did not arrive in time, and purge buyer data.
  await maintenance.add(
    'expire-ticket-holds',
    { kind: 'expire-ticket-holds' },
    { repeat: { every: 60_000 }, jobId: 'cron:expire-ticket-holds' },
  );
  await maintenance.add(
    'purge-ticket-buyers',
    { kind: 'purge-ticket-buyers' },
    {
      repeat: { pattern: '30 4 * * *', tz: 'Europe/Amsterdam' },
      jobId: 'cron:purge-ticket-buyers',
    },
  );
  // Public demo: remove sandboxes whose time is up, with their stored files.
  await maintenance.add(
    'purge-demo-sandboxes',
    { kind: 'purge-demo-sandboxes' },
    { repeat: { every: 60_000 }, jobId: 'cron:purge-demo-sandboxes' },
  );
}

void scheduleRecurringJobs().then(() =>
  logger.info({ queues: Object.keys(CONCURRENCY) }, 'workers started'),
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down workers');
  // `close()` waits for jobs in flight, so a rollout does not abandon a send
  // halfway through.
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await Promise.allSettled([closeQueues(), closeRedis(), disconnect()]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
