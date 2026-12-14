import { z } from 'zod';

/**
 * Environment validation.
 *
 * Every process (API, worker, scripts) calls `loadEnv()` once at boot. A
 * missing or malformed variable crashes the container immediately, which the
 * orchestrator surfaces as a failed rollout — far better than discovering it
 * when the first member tries to pay.
 */
const base64Key = (bytes: number) =>
  z
    .string()
    .min(1)
    .refine(
      (value) => {
        try {
          return Buffer.from(value, 'base64').length === bytes;
        } catch {
          return false;
        }
      },
      { message: `Must be ${bytes} bytes, base64 encoded` },
    );

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),

  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  /** Interface to bind. Loopback by default; the container image sets 0.0.0.0. */
  HOST: z.string().min(1).default('127.0.0.1'),
  /** `{tenant}` is substituted with the association slug. */
  APP_URL_TEMPLATE: z.string().url().includes('{tenant}'),
  ROOT_DOMAIN: z.string().min(1),

  /**
   * Custom domains. Where an association's own domain must point: a hostname
   * for CNAME records and/or IP addresses for apex A/AAAA records. When neither
   * is set only ownership (the TXT proof) is checked, which is what local dev wants.
   */
  CUSTOM_DOMAIN_TARGET: z.string().min(1).optional(),
  CUSTOM_DOMAIN_IPS: z
    .string()
    .optional()
    .transform((value) =>
      (value ?? '')
        .split(',')
        .map((ip) => ip.trim())
        .filter(Boolean),
    ),
  /**
   * Shared secret for `GET /internal/domain-allowed` (the reverse proxy's
   * on-demand TLS "ask" hook). Unset disables the endpoint.
   */
  CADDY_ASK_SECRET: z.string().min(16).optional(),

  DATABASE_URL: z.string().url(),
  DATABASE_MIGRATION_URL: z.string().url().optional(),
  REDIS_URL: z.string().url(),

  /** Comma separated; the first entry signs, the rest still verify (rotation). */
  SESSION_SECRET: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 365)
    .default(720),
  SESSION_COOKIE_NAME: z.string().default('ma_session'),

  ENCRYPTION_KEY: base64Key(32),

  SMTP_URL: z.string().min(1),
  MAIL_FROM_NAME: z.string().min(1),
  MAIL_FROM_ADDRESS: z.string().email(),

  /** Platform-wide cap on outgoing mails per second (all associations together). */
  EMAIL_RATE_PER_SECOND: z.coerce.number().int().min(1).max(1000).default(10),

  /** Shared secret for the inbound email-events webhook; unset disables it. */
  EMAIL_WEBHOOK_SECRET: z.string().min(16).optional(),

  MOLLIE_API_KEY: z.string().min(1),
  /**
   * Dev/test only: point the Mollie client at a fake server (see
   * `scripts/fake-mollie.ts`). Production refuses anything but api.mollie.com
   * unless `ALLOW_CUSTOM_MOLLIE_BASE=true` is set explicitly.
   */
  MOLLIE_API_BASE: z.string().url().default('https://api.mollie.com/v2'),
  ALLOW_CUSTOM_MOLLIE_BASE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  MOLLIE_WEBHOOK_URL: z.string().url(),

  STORAGE_ENDPOINT: z.string().url(),
  STORAGE_BUCKET: z.string().min(1),
  STORAGE_ACCESS_KEY: z.string().default(''),
  STORAGE_SECRET_KEY: z.string().default(''),
  STORAGE_REGION: z.string().default('eu-west-1'),

  /**
   * Production mode (docs/production-mode.md): only stable modules and features,
   * plus the beta keys an association was opted in for. Unset follows NODE_ENV,
   * so a missing variable in production can only hide things, never expose them.
   */
  PRODUCTION_MODE: z.enum(['true', 'false']).optional(),

  /** Public demo (docs/deploy.md "Public demo"). */
  DEMO_SANDBOX_TTL_MINUTES: z.coerce
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .default(240),
  DEMO_MAX_SANDBOXES: z.coerce.number().int().min(1).max(10_000).default(25),
  DEMO_STARTS_PER_IP_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(10),
  /**
   * Where the API reads the SPA's `index.html` from, to serve it with per-page link-preview
   * tags (`/api/pwa/shell/*`). Unset: the shell route answers 503 and nginx serves the plain
   * SPA instead, so previews are generic but nothing breaks.
   */
  SPA_INDEX_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof envSchema> & {
  isProduction: boolean;
  /** `PRODUCTION_MODE`, defaulting to true when NODE_ENV=production. */
  productionMode: boolean;
  isTest: boolean;
  sessionSecrets: string[];
};

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;

  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }

  if (
    parsed.data.NODE_ENV === 'production' &&
    !parsed.data.ALLOW_CUSTOM_MOLLIE_BASE &&
    new URL(parsed.data.MOLLIE_API_BASE).origin !== 'https://api.mollie.com'
  ) {
    throw new Error(
      'Invalid environment configuration:\n  - MOLLIE_API_BASE: refusing a non-Mollie API base in production (set ALLOW_CUSTOM_MOLLIE_BASE=true to override)',
    );
  }

  cached = {
    ...parsed.data,
    isProduction: parsed.data.NODE_ENV === 'production',
    productionMode: parsed.data.PRODUCTION_MODE
      ? parsed.data.PRODUCTION_MODE === 'true'
      : parsed.data.NODE_ENV === 'production',
    isTest: parsed.data.NODE_ENV === 'test',
    sessionSecrets: parsed.data.SESSION_SECRET.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
  return cached;
}

/** Test helper; never called in production code paths. */
export function resetEnvCache(): void {
  cached = undefined;
}

/** What `tenantUrl` needs to know about an association to build its links. */
export interface TenantUrlTarget {
  slug: string;
  /** Verified primary custom domain, when the association has one. */
  primaryHostname?: string | null | undefined;
}

/**
 * Base URL (no trailing slash) of an association's SPA.
 *
 * Prefers the verified primary custom domain; otherwise the canonical
 * `<slug>.<ROOT_DOMAIN>` address from `APP_URL_TEMPLATE`. A bare slug string
 * always means the canonical address (used where only the slug is known, such
 * as demo sandboxes). Custom domains are served on the template's scheme and the
 * default port.
 */
export function tenantBaseUrl(env: Env, tenant: string | TenantUrlTarget): string {
  const slug = typeof tenant === 'string' ? tenant : tenant.slug;
  const template = env.APP_URL_TEMPLATE;
  const primary = typeof tenant === 'string' ? null : tenant.primaryHostname;
  const canonical = template.replace('{tenant}', slug).replace(/\/$/, '');
  // The canonical subdomain as "primary" keeps the template (and with it a dev port).
  if (primary && primary !== new URL(canonical).hostname) {
    return `${new URL(template).protocol}//${primary}`;
  }
  return canonical;
}

/** Absolute URL into a tenant's SPA, e.g. for links inside emails. */
export function tenantUrl(env: Env, tenant: string | TenantUrlTarget, path = '/'): string {
  return `${tenantBaseUrl(env, tenant)}${path.startsWith('/') ? path : `/${path}`}`;
}
