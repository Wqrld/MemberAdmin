import type { FeatureSet, ModuleSet } from '@memberadmin/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Permission } from '@memberadmin/contracts';

/** Who is acting. Everything that writes must attribute itself to one of these. */
export type Actor =
  | { type: 'ANONYMOUS'; label: string }
  | {
      type: 'MEMBER';
      memberId: string;
      label: string;
      roles: string[];
      permissions: Permission[];
      sessionId: string;
    }
  | {
      type: 'API_KEY';
      apiKeyId: string;
      label: string;
      permissions: Permission[];
      /** When non-empty, the key only sees persons holding a membership of these tiers. */
      membershipTierIds?: string[];
      /** Date-based API version in effect for the request. */
      apiVersion?: string;
    }
  | { type: 'SYSTEM'; label: string }
  | { type: 'PLATFORM_ADMIN'; adminId: string; label: string };

export const SYSTEM_ACTOR: Actor = { type: 'SYSTEM', label: 'system' };

/**
 * A caller with no session. Distinct from SYSTEM: SYSTEM is trusted and holds
 * every permission, anonymous holds none. Conflating the two would turn a
 * missing cookie into full access.
 */
export const ANONYMOUS_ACTOR: Actor = { type: 'ANONYMOUS', label: 'anonymous' };

/** The association a request belongs to, resolved from the hostname. */
export interface TenantContext {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  locale: string;
  currency: string;
  requiresApproval: boolean;
  /** Verified primary hostname (custom or canonical); `tenantUrl` prefers it for links. */
  primaryHostname?: string | null | undefined;
  /** Public demo: the operator's template, or an ephemeral sandbox cloned from it. */
  demo?: { kind: 'TEMPLATE' | 'SANDBOX'; expiresAt: string | null; ttlMinutes: number } | undefined;
  /**
   * Optional modules that are on. Set by the hostname resolver; contexts built
   * by hand (workers) leave it out, and `modulesOf` loads it on demand.
   */
  modules?: ModuleSet | undefined;
  /** Release features (contracts `features.ts`) that are on; loaded on demand like `modules`. */
  features?: FeatureSet | undefined;
  /** Beta keys the operator opted this association in for (docs/production-mode.md). */
  betaKeys?: string[] | undefined;
}

/**
 * Passed explicitly into every service call.
 *
 * Explicit beats ambient: a service that declares its context can be unit
 * tested without a request, and it is impossible to forget the tenant. The
 * AsyncLocalStorage below carries only correlation data for logs.
 */
export interface ServiceContext {
  tenant: TenantContext;
  actor: Actor;
  requestId: string;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
}

export function systemContext(tenant: TenantContext, requestId = 'system'): ServiceContext {
  return { tenant, actor: SYSTEM_ACTOR, requestId };
}

interface CorrelationScope {
  requestId: string;
  tenantId?: string;
  actorId?: string;
}

const storage = new AsyncLocalStorage<CorrelationScope>();

export function runWithCorrelation<T>(scope: CorrelationScope, fn: () => T): T {
  return storage.run(scope, fn);
}

export function currentCorrelation(): CorrelationScope | undefined {
  return storage.getStore();
}

export function actorId(actor: Actor): string | null {
  switch (actor.type) {
    case 'MEMBER':
      return actor.memberId;
    case 'API_KEY':
      return actor.apiKeyId;
    case 'PLATFORM_ADMIN':
      return actor.adminId;
    case 'SYSTEM':
    case 'ANONYMOUS':
      return null;
  }
}

export function actorPermissions(actor: Actor): Permission[] {
  return actor.type === 'MEMBER' || actor.type === 'API_KEY' ? actor.permissions : [];
}
