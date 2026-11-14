import pino from 'pino';
import { currentCorrelation } from '../context';

/**
 * Structured logging. Correlation ids are pulled from AsyncLocalStorage rather
 * than threaded through every call, so a log line from deep inside a service
 * still ties back to the request or job that caused it.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: process.env.SERVICE_NAME ?? 'memberadmin' },
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'password',
      'token',
      '*.password',
      '*.token',
      '*.tokenHash',
      '*.secret',
      '*.apiKey',
    ],
    censor: '[redacted]',
  },
  mixin() {
    const correlation = currentCorrelation();
    return correlation ? { ...correlation } : {};
  },
  transport:
    process.env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }
      : undefined,
});

export type Logger = typeof logger;
