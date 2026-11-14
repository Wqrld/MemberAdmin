import { AppError, RateLimitError, isAppError, logger } from '@memberadmin/core';
import { Prisma } from '@memberadmin/database';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

/**
 * The single place that turns a thrown value into an HTTP response.
 *
 * Expected errors carry their own status and code. Anything else is a bug: it
 * is logged in full and answered with a generic 500 plus the request id, so a
 * member can quote it and we can find the stack trace.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = req.requestId;

  if (error instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'validation_failed',
        message: 'The request payload is invalid',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId,
      },
    });
  }

  if (isAppError(error)) {
    if (error instanceof RateLimitError) {
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    }
    if (error.status >= 500) {
      logger.error({ err: error, requestId }, 'request failed');
    }
    return res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        ...(error instanceof RateLimitError ? { retryAfterSeconds: error.retryAfterSeconds } : {}),
        requestId,
      },
    });
  }

  const mapped = mapPrismaError(error);
  if (mapped) {
    return res.status(mapped.status).json({
      error: { code: mapped.code, message: mapped.message, requestId },
    });
  }

  logger.error({ err: error, requestId }, 'unhandled error');
  return res.status(500).json({
    error: {
      code: 'internal_error',
      message: 'Something went wrong on our side',
      requestId,
    },
  });
};

/**
 * Database constraints are the last line of defence and occasionally the first
 * one to fire under concurrency. Translating the few that are genuinely the
 * caller's fault keeps those responses actionable.
 */
function mapPrismaError(error: unknown): { status: number; code: string; message: string } | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  switch (error.code) {
    case 'P2002':
      return { status: 409, code: 'conflict', message: 'That value is already taken' };
    case 'P2003':
      return {
        status: 400,
        code: 'invalid_reference',
        message: 'Referenced record does not exist',
      };
    case 'P2025':
      return { status: 404, code: 'not_found', message: 'Record not found' };
    default:
      return null;
  }
}

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: 'route_not_found',
      message: `No route for ${req.method} ${req.path}`,
      requestId: req.requestId,
    },
  });
};

export { AppError };
