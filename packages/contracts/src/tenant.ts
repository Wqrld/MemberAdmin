import { z } from 'zod';
import { emailSchema, slugSchema } from './common';
import type { FieldPolicy } from './field-policy';
import type { FeatureSet } from './features';
import type { ModuleSet } from './modules';

/**
 * Unauthenticated bootstrap payload. The SPA fetches this before rendering
 * anything so it can paint the association's colours and logo immediately, and
 * so an unknown hostname fails fast with a clear message.
 */
export interface TenantBootstrap {
  kind: 'association';
  /**
   * The platform's root domain (the API's `ROOT_DOMAIN`): associations live on
   * `<slug>.<rootDomain>`, the platform itself on the bare domain. Sent at
   * runtime so one SPA build works on any domain.
   */
  rootDomain: string;
  tenantId: string;
  slug: string;
  name: string;
  locale: string;
  timezone: string;
  currency: string;
  requiresApproval: boolean;
  /** Present on the public-demo template and on its ephemeral sandboxes. */
  demo?: { kind: 'TEMPLATE' | 'SANDBOX'; expiresAt: string | null; ttlMinutes: number } | null;
  branding: {
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    logoUrl: string | null;
    bannerUrl: string | null;
    faviconUrl: string | null;
    welcomeText: string | null;
  };
  sponsors: Array<{
    id: string;
    name: string;
    imageUrl: string | null;
    targetUrl: string | null;
    placement: string;
  }>;
  /** Tiers offered on the public signup form. */
  signupTiers: Array<{
    id: string;
    name: string;
    description: string | null;
    priceCents: number;
    currency: string;
    billingInterval: string;
  }>;
  /**
   * Custom field definitions the SPA needs without `settings:manage`: those on
   * the public signup form and those members may edit on their own profile.
   */
  customFields: Array<{
    key: string;
    label: string;
    type: string;
    options: string[];
    required: boolean;
    onSignupForm: boolean;
    memberEditable: boolean;
    position: number;
  }>;
  /** Which personal details this association asks for (see `field-policy.ts`). */
  memberFields: FieldPolicy;
  /**
   * Settings-driven switches, plus the release features (`features.ts`) this
   * association may see: a feature production mode hides is left out entirely.
   */
  features: {
    passwordLogin: boolean;
    publicActivities: boolean;
  } & Partial<FeatureSet>;
  /**
   * Which optional modules are on (see `modules.ts`). A module production mode
   * hides is left out entirely, so the SPA never learns it exists.
   */
  modules: Partial<ModuleSet>;
  /** Privacy mode (docs/privacy-mode.md): the SPA adapts wording; the API enforces. */
  privacy: { mode: boolean; strictConsent: boolean };
}

/**
 * Bootstrap on the root domain itself (or `www.` of it): the platform's landing
 * and sign-up pages, which belong to no association.
 */
export interface PlatformBootstrap {
  kind: 'platform';
  rootDomain: string;
}

/** What `GET /api/tenant/bootstrap` answers: the host is the platform or an association. */
export type HostBootstrap = TenantBootstrap | PlatformBootstrap;

// --- Custom domains ---------------------------------------------------------

/** Where the association publishes its ownership proof: `_memberadmin-challenge.<hostname>`. */
export const DOMAIN_CHALLENGE_LABEL = '_memberadmin-challenge';
/** TXT value prefix; followed by the per-domain token. */
export const DOMAIN_CHALLENGE_PREFIX = 'memberadmin-verification=';
/** Custom domains per association (the canonical subdomain not counted). */
export const MAX_CUSTOM_DOMAINS = 5;

const hostLabel = '(?!-)[a-z0-9-]{1,63}(?<!-)';
const hostnameRegex = new RegExp(`^(?:${hostLabel}\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`);

/**
 * Normalises what people paste into the field (`https://www.Club.nl/leden/`)
 * down to a hostname before validating it.
 */
const hostnameInput = z.preprocess(
  (value) =>
    typeof value === 'string'
      ? value
          .trim()
          .toLowerCase()
          .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
          .replace(/[/?#].*$/, '')
          .replace(/:\d+$/, '')
          .replace(/\.$/, '')
      : value,
  z
    .string()
    .min(4, 'Enter a domain such as leden.vereniging.nl')
    .max(253)
    .regex(hostnameRegex, 'Must be a valid domain name')
    .refine(
      (host) => !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host),
      'Use a domain name, not an IP address',
    )
    .refine(
      (host) => host !== 'localhost' && !host.endsWith('.localhost'),
      'Must be a public domain',
    ),
);

export const addCustomDomainSchema = z.object({ hostname: hostnameInput });
export type AddCustomDomainInput = z.infer<typeof addCustomDomainSchema>;

export const updateCustomDomainSchema = z.object({ isPrimary: z.literal(true) });
export type UpdateCustomDomainInput = z.infer<typeof updateCustomDomainSchema>;

export const DOMAIN_STATUSES = ['PENDING', 'VERIFIED', 'FAILED'] as const;
export type DomainStatus = (typeof DOMAIN_STATUSES)[number];

/** Stable codes for why a check did not pass; the SPA translates them. */
export const DOMAIN_FAILURE_REASONS = [
  /** No TXT record at the challenge name (yet). */
  'ownership_missing',
  /** A TXT record exists but carries another value. */
  'ownership_mismatch',
  /** Ownership is fine, but the domain does not point at the platform. */
  'routing_missing',
  /** DNS did not answer (timeout / SERVFAIL); worth retrying. */
  'dns_unavailable',
  /** Another association verified this hostname first. */
  'taken',
] as const;
export type DomainFailureReason = (typeof DOMAIN_FAILURE_REASONS)[number];

export interface TenantDomainView {
  id: string;
  hostname: string;
  /** `CANONICAL` is the built-in `<slug>.<root domain>` address; it cannot be removed. */
  kind: 'CANONICAL' | 'CUSTOM';
  status: DomainStatus;
  isPrimary: boolean;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  failureReason: DomainFailureReason | null;
  /** DNS records to publish; `null` for the canonical address. */
  dns: {
    ownership: { type: 'TXT'; name: string; value: string };
    /** CNAME target for subdomains; `null` when the platform only publishes IPs. */
    cnameTarget: string | null;
    /** A/AAAA targets, for apex domains that cannot use a CNAME. */
    ipAddresses: string[];
  } | null;
}

export interface TenantDomainList {
  domains: TenantDomainView[];
  limit: number;
}

/** Platform-operator endpoint: provisioning a new association. */
export const createTenantSchema = z.object({
  slug: slugSchema,
  name: z.string().trim().min(1).max(200),
  contactEmail: emailSchema,
  timezone: z.string().max(64).default('Europe/Amsterdam'),
  locale: z.string().max(10).default('nl-NL'),
  /** Bootstrap board member; receives a magic link to sign in. */
  ownerEmail: emailSchema,
  ownerFirstName: z.string().trim().min(1).max(100),
  ownerLastName: z.string().trim().min(1).max(100),
});
export type CreateTenantInput = z.infer<typeof createTenantSchema>;

/** Public demo: start (or restart) as one of the three personas. */
export const demoStartSchema = z.object({
  role: z.enum(['board', 'treasurer', 'member']),
  locale: z.enum(['nl-NL', 'en-GB']).optional(),
});
export type DemoStartInput = z.infer<typeof demoStartSchema>;
