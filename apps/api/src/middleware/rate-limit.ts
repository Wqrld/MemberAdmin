import { RateLimitError, getRedis } from '@memberadmin/core';
import type { Request, RequestHandler } from 'express';
import { handler } from '../http/types';

export interface RateLimitOptions {
  /** Bucket name, so different routes do not share a budget. */
  name: string;
  limit: number;
  windowSeconds: number;
  /** Defaults to tenant + IP. */
  key?: (req: Request) => string;
}

/**
 * Fixed-window counter in Redis.
 *
 * Applied to the endpoints that are cheap to call and expensive to serve:
 * magic-link requests (which send email), password attempts, and the public
 * API. A fixed window can let through up to 2x the limit across a boundary;
 * that is an acceptable trade for one round trip and no coordination.
 */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  return handler(async (req, res, next) => {
    const identity = options.key?.(req) ?? `${req.tenant?.id ?? 'unknown'}:${req.ip}`;
    const window = Math.floor(Date.now() / 1000 / options.windowSeconds);
    const key = `ratelimit:${options.name}:${identity}:${window}`;

    const redis = getRedis();
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, options.windowSeconds);

    const remaining = Math.max(0, options.limit - count);
    res.setHeader('X-RateLimit-Limit', String(options.limit));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String((window + 1) * options.windowSeconds));

    if (count > options.limit) {
      const ttl = await redis.ttl(key);
      throw new RateLimitError(ttl > 0 ? ttl : options.windowSeconds);
    }
    next();
  });
}

/** Per-API-key budget, using the limit stored on the key itself. */
export function apiKeyRateLimit(): RequestHandler {
  return handler(async (req, res, next) => {
    if (!req.apiKeyId) return next();
    return rateLimit({
      name: 'apikey',
      limit: req.apiKeyRateLimit ?? 1000,
      windowSeconds: 3600,
      key: () => req.apiKeyId!,
    })(req, res, next);
  });
}
