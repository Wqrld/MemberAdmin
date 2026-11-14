import { randomUUID } from 'node:crypto';
import { logger, runWithCorrelation } from '@memberadmin/core';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Assigns a request id (honouring one from the ingress) and makes it available
 * to every log line produced while handling the request, without threading it
 * through call signatures.
 */
export function requestContext(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    req.requestId = incoming && incoming.length <= 64 ? incoming : randomUUID();
    res.setHeader('x-request-id', req.requestId);

    runWithCorrelation({ requestId: req.requestId }, () => next());
  };
}

/** Access log, emitted on response finish so it can include status and duration. */
export function accessLog(): RequestHandler {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      logger[level](
        {
          requestId: req.requestId,
          method: req.method,
          path: req.route?.path ?? req.path,
          status: res.statusCode,
          durationMs: Math.round(durationMs),
          tenantId: req.tenant?.id,
          actorId: req.session?.memberId ?? req.apiKeyId,
        },
        'request',
      );
    });
    next();
  };
}
