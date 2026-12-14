import {
  AppError,
  ConflictError,
  beginIdempotent,
  completeIdempotent,
  hashRequest,
  releaseIdempotent,
} from '@memberadmin/core';
import type { RequestHandler } from 'express';
import { handler } from '../http/types';

const HEADER = 'Idempotency-Key';
const KEY_PATTERN = /^[A-Za-z0-9._~:-]{8,120}$/;

/**
 * Idempotency-Key support for state-changing POSTs.
 *
 * - Same key + same request: the first response is replayed (`Idempotent-Replayed: true`).
 * - Same key + different request: 422 `idempotency_key_reuse`.
 * - Same key while the first request is still running: 409 `idempotency_in_flight`.
 * - Only 2xx responses are remembered; failures release the key so the client can retry.
 * - Keys are scoped to the acting member / API key, so nobody can replay another caller's response.
 * - Optional for session calls; with `requireForApiKey` it is mandatory for API-key callers.
 */
export function idempotent(options: { requireForApiKey?: boolean } = {}): RequestHandler {
  return handler(async (req, res, next) => {
    const ctx = req.ctx;
    const key = req.header(HEADER);

    if (!key) {
      if (options.requireForApiKey && ctx?.actor.type === 'API_KEY') {
        throw new AppError(
          400,
          'idempotency_key_required',
          `The ${HEADER} header is required for this endpoint`,
        );
      }
      next();
      return;
    }
    if (!ctx) {
      next();
      return;
    }
    if (!KEY_PATTERN.test(key)) {
      throw new AppError(
        400,
        'idempotency_key_invalid',
        `${HEADER} must be 8-120 characters of [A-Za-z0-9._~:-]`,
      );
    }

    const actor =
      ctx.actor.type === 'MEMBER'
        ? `m:${ctx.actor.memberId}`
        : ctx.actor.type === 'API_KEY'
          ? `k:${ctx.actor.apiKeyId}`
          : ctx.actor.type.toLowerCase();
    const scopedKey = `${actor}:${key}`;
    const tenantId = ctx.tenant.id;
    const requestHash = hashRequest(req.method, `${req.baseUrl}${req.path}`, req.body);

    const begin = await beginIdempotent(tenantId, scopedKey, requestHash);
    switch (begin.state) {
      case 'mismatch':
        throw new AppError(
          422,
          'idempotency_key_reuse',
          `${HEADER} was already used with a different request`,
        );
      case 'in_flight':
        throw new ConflictError(
          'idempotency_in_flight',
          'A request with this key is still being processed',
        );
      case 'replay':
        res.setHeader('Idempotent-Replayed', 'true');
        res.status(begin.status);
        if (begin.body === null || begin.body === undefined) res.end();
        else res.json(begin.body);
        return;
      case 'new':
        break;
    }

    let captured: unknown = null;
    const originalJson = res.json.bind(res);
    res.json = (body: unknown) => {
      captured = body;
      return originalJson(body);
    };
    let settled = false;
    const settle = (): void => {
      if (settled) return;
      settled = true;
      const task =
        res.statusCode >= 200 && res.statusCode < 300 && res.writableFinished
          ? completeIdempotent(tenantId, scopedKey, res.statusCode, captured)
          : releaseIdempotent(tenantId, scopedKey);
      task.catch(() => undefined);
    };
    res.on('finish', settle);
    res.on('close', settle);
    next();
  });
}
