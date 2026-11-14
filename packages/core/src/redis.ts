import { Redis } from 'ioredis';
import { loadEnv } from './config/env';

let client: Redis | undefined;

/** Shared connection for caching and rate limiting. */
export function getRedis(): Redis {
  if (!client) {
    client = new Redis(loadEnv().REDIS_URL, { maxRetriesPerRequest: 3, lazyConnect: false });
  }
  return client;
}

/**
 * BullMQ requires its own connection with retries disabled, and blocks on it —
 * sharing the cache connection would stall unrelated commands.
 */
export function createQueueConnection(): Redis {
  return new Redis(loadEnv().REDIS_URL, { maxRetriesPerRequest: null });
}

export async function closeRedis(): Promise<void> {
  await client?.quit();
  client = undefined;
}
