/**
 * Application errors.
 *
 * Services throw these; the HTTP layer is the only place that knows how to turn
 * them into a response. `code` is a stable identifier the SPA and API clients
 * can branch on — messages are for humans and may change.
 */
export interface ErrorDetail {
  path: string;
  message: string;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ErrorDetail[];
  /** False for genuine bugs, which are logged at error level and not echoed. */
  readonly expected: boolean;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { details?: ErrorDetail[]; cause?: unknown; expected?: boolean } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    if (options.details) this.details = options.details;
    this.expected = options.expected ?? true;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'The request payload is invalid', details?: ErrorDetail[]) {
    super(400, 'validation_failed', message, details ? { details } : {});
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', code = 'unauthenticated') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have access to this resource', code = 'forbidden') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource', code = 'not_found') {
    super(404, code, `${resource} not found`);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number, message = 'Too many requests') {
    super(429, 'rate_limited', message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** An upstream (Mollie, SMTP, LDAP) failed. Retryable by the caller. */
export class UpstreamError extends AppError {
  constructor(service: string, message: string, cause?: unknown) {
    super(502, 'upstream_error', `${service}: ${message}`, { cause, expected: true });
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

/** The action exists in the contract but its implementation lands in a later batch. */
export class NotImplementedError extends AppError {
  constructor(message = 'This action is not available yet') {
    super(501, 'not_implemented', message);
  }
}
