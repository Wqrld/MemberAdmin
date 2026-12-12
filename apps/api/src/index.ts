import { closeQueues, closeRedis, loadEnv, logReleaseMode, logger } from '@memberadmin/core';
import { disconnect } from '@memberadmin/database';
import { createApp } from './app';
import { bootstrap } from './bootstrap';

const env = loadEnv();
bootstrap();
logReleaseMode();

const server = createApp().listen(env.PORT, env.HOST, () => {
  logger.info({ host: env.HOST, port: env.PORT, env: env.NODE_ENV }, 'api listening');
});

/**
 * Graceful shutdown. Kubernetes sends SIGTERM and waits: we stop accepting new
 * connections, let in-flight requests finish, then release the pools. Without
 * this a rollout drops requests that were already being handled.
 */
async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'shutting down');
  const forced = setTimeout(() => {
    logger.error('graceful shutdown timed out, exiting');
    process.exit(1);
  }, 15_000);
  forced.unref();

  await new Promise<void>((resolve) => server.close(() => resolve()));
  await Promise.allSettled([closeQueues(), closeRedis(), disconnect()]);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason }, 'unhandled rejection');
});
