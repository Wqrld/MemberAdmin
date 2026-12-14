import { loadEnv } from '../config/env';

/**
 * Whether a request hostname is the platform itself: the bare `ROOT_DOMAIN` or
 * `www.` of it. There is no association there, only the landing and sign-up
 * pages, so the tenant lookup is skipped for it.
 */
export function isPlatformHostname(host: string): boolean {
  const hostname = host.trim().toLowerCase().split(':')[0] ?? '';
  const root = loadEnv().ROOT_DOMAIN.toLowerCase();
  return hostname === root || hostname === `www.${root}`;
}
