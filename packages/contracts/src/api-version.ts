import { z } from 'zod';

/**
 * Date-based versioning of the public API (`/api/v1`).
 *
 * `/v1` is the stable URL; behaviour changes that could break an integration
 * are gated behind a dated version instead of a new URL prefix. A request picks
 * its version with the `Api-Version: YYYY-MM-DD` header; without it the version
 * pinned on the API key applies, and without a pin the oldest version
 * (what every existing integration was built against). The version in effect is
 * echoed in the `Api-Version` response header.
 *
 * To ship a breaking change: add a new entry here (newest last), describe it in
 * `API_VERSION_CHANGES`, and branch on `apiVersionAtLeast(version, '<new>')` at
 * the single place the behaviour differs. Additive changes (new fields, new
 * endpoints, new event types) never need a version.
 */
export const API_VERSIONS = ['2026-11-02'] as const;
export type ApiVersion = (typeof API_VERSIONS)[number];

export const OLDEST_API_VERSION: ApiVersion = API_VERSIONS[0];
export const LATEST_API_VERSION: ApiVersion = API_VERSIONS[API_VERSIONS.length - 1]!;

export const apiVersionSchema = z.enum(API_VERSIONS);

export interface ApiVersionChange {
  version: ApiVersion;
  breaking: boolean;
  summary: string;
}

/** Human-readable changelog; mirrored into `docs/public-api.md` and the OpenAPI description. */
export const API_VERSION_CHANGES: ApiVersionChange[] = [
  {
    version: '2026-11-02',
    breaking: false,
    summary:
      'Initial dated version: persons, membership types, groups, applications, invoices, payments, activities.',
  },
];

export function isApiVersion(value: string): value is ApiVersion {
  return (API_VERSIONS as readonly string[]).includes(value);
}

/** Dates sort lexicographically, so no date parsing is needed. */
export function apiVersionAtLeast(current: string, minimum: ApiVersion): boolean {
  return current >= minimum;
}
