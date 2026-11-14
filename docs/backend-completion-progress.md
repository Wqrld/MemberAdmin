# Backend Completion — Progress & Handoff

> This file is the resume-point for the backend. It records the state of the
> codebase and what, if anything, remains. Read top-to-bottom before continuing.

Last updated: session that filled in every remaining management/admin surface
(committees, groups, tiers, roles, sponsors, custom fields, settings, API
keys, webhooks, MFA, password reset, files, exports, campaigns, audit read,
notification preferences, student verification). Typecheck is green; `npm
test` passes 61/61 (49 pre-existing + 12 new unit tests).

---

## 1. Project context

**Repo:** `memberadmin` — a multi-tenant
SaaS for university sports/culture association management. npm workspaces
monorepo.

- Spec: `requirements.md` (MVP + Phase 2…4 priorities).
- Architecture & rationale: `ARCHITECTURE.md` (read it first).
- Data model rationale: `docs/data-model.md`.
- Schema: `packages/database/prisma/schema.prisma` (45 tenant-owned tables +
  `platform_admins`; ~1557 lines).

### Workspaces

- `packages/contracts` — Zod schemas + types shared by API, worker, SPA.
- `packages/database` — Prisma client, RLS, unit-of-work, seed, purge.
- `packages/core` — domain services, ports/adapters, queues, crypto, authz.
- `apps/api` — Express HTTP app.
- `apps/worker` — BullMQ workers.

### Commands

```
npm run dev:api        # API (tsx watch)
npm run dev:worker     # worker (tsx watch)
npm run db:migrate     # migrate + apply RLS (needs Postgres in docker-compose)
npm run db:seed        # demo tenant "demo.<ROOT_DOMAIN>"
npm run typecheck      # tsc --noEmit  (whole repo)
npm test               # vitest run (integration tests auto-skip without DB)
npm run lint
```

`.env` already exists and is populated (mirrors `.env.example`).

---

## 2. Backend status: complete

Every model in the schema now has a service and, where it's an HTTP concern, a
route. The full list, all done this session:

| Surface                  | Service                                                 | Routes                                    |
| ------------------------ | ------------------------------------------------------- | ----------------------------------------- |
| Committees               | `committee-service.ts`                                  | `structure.routes.ts` → `/api/committees` |
| Member groups/tags       | `group-service.ts`                                      | `/api/groups`                             |
| Membership tiers         | `tier-service.ts`                                       | `/api/tiers`                              |
| Roles                    | `role-service.ts`                                       | `/api/roles`                              |
| Sponsors                 | `sponsor-service.ts`                                    | `/api/sponsors`                           |
| Custom field definitions | `custom-field-service.ts`                               | `/api/custom-fields`                      |
| Tenant branding/settings | `settings-service.ts`                                   | `/api/settings`, `/api/settings/branding` |
| API keys                 | `apikey-service.ts`                                     | `/api/api-keys`                           |
| Webhook endpoints        | `webhook-management-service.ts`                         | `/api/webhooks`                           |
| 2FA (TOTP)               | `mfa-service.ts`                                        | `/api/auth/mfa/*`                         |
| Password reset           | `password-reset-service.ts`                             | `/api/auth/password-reset/*`              |
| File uploads             | `file-service.ts`                                       | `/api/files`                              |
| CSV exports              | `export-service.ts` + `exports.processor.ts`            | `/api/exports`                            |
| Email campaigns          | `campaign-service.ts`                                   | `/api/campaigns`                          |
| Audit log read           | `audit-service.ts` (`listAudit`)                        | `/api/audit`                              |
| Notification preferences | `notification-service.ts`                               | `/api/me/notifications`                   |
| Student verification     | `verification-service.ts` + `verification.processor.ts` | `/api/members/:id/verifications`          |

All new services follow the pre-existing conventions: `assertPermission` /
`assertSelfOrPermission` / `isSelf` for authz, `withTenantTransaction` for
writes, `recordAudit` + `diffFields` for mutations, `uow.publish(...)` for the
domain events that exist in `packages/contracts/src/events.ts` (only
committees have events; the rest audit but don't publish), `forTenant` for
reads. Every service is exported from `packages/core/src/index.ts`.

### Worker

- `QUEUES.exports` and `QUEUES.verification` are now registered in
  `apps/worker/src/index.ts` (they existed in the queue topology but had no
  worker listening).
- `apps/worker/src/processors/exports.processor.ts` streams a CSV
  (`MEMBERS`/`CHARGES`/`SIGNUPS`) to the storage port and stamps the
  `ExportJob` row COMPLETED/FAILED. Idempotent on `status`.
- `apps/worker/src/processors/verification.processor.ts` calls
  `runVerification` (in `verification-service.ts`), which loads the tenant's
  enabled `TenantIntegration`, decrypts its secrets, calls
  `ports.verification()`, and stamps the `StudentVerification` row.

### Contracts added/changed this session

- New: `structure.ts` list-query schemas (`committeeListQuerySchema`,
  `memberGroupListQuerySchema`, `membershipTierListQuerySchema`,
  `roleListQuerySchema`, `customFieldListQuerySchema`).
- Fixed real bugs found while wiring services to contracts: `ApiKeyView`,
  `ExportKind`, `ExportListQuery`, `ApiKeyListQuery`, `CampaignListQuery`,
  `CampaignAudienceInput`, `FilePurpose` were missing exported types or (in
  `ApiKeyView.expiresAt`) typed as non-nullable when the underlying column is
  nullable.
- `tenant-service.ts`'s `updateTenantSettings` now takes
  `UpdateTenantSettingsInput` instead of `Record<string, unknown>`, and
  invalidates the tenant-resolver cache when `name` changes.
- `StoragePort` gained `get(key): Promise<Buffer>` (required — used by the
  `/api/files` route to stream bytes back for adapters, like local disk, whose
  signed URL points at our own API) and an optional `verifySignature` (only
  `LocalStorageAdapter` implements it; S3-style adapters wouldn't need the
  route at all since their signed URL points directly at the provider).

### New unit tests (packages/core/tests, apps/worker/tests)

- `mfa.test.ts` — base32 round-trip, TOTP verified against the RFC 6238 SHA-1
  test vector, window rejection.
- `campaign-audience.test.ts` — `audienceWhere` (exported from
  `campaign-service.ts`): status/group/committee combination, and that an
  explicit `memberIds` allow-list overrides every other filter.
- `exports-csv.test.ts` — `csvField`/`toCsv` (exported from
  `exports.processor.ts`): quoting, escaping, null handling, date
  serialisation.

---

## 3. Known gaps / deliberately deferred

These were called out in the original plan as explicitly out of scope for
this pass — nothing here is an oversight:

- **Platform admin provisioning route.** `provisionTenant` in
  `tenant-service.ts` has no route. There is no platform-admin auth yet,
  so exposing `POST /tenants` would be unauthenticated. Leave it until
  platform-admin auth exists.
- **Idempotency-Key header.** The `IdempotencyKey` model and table exist;
  nothing reads/writes it yet. Nice-to-have for the public API's POST
  endpoints, not blocking.
- **Session listing UI** (`/me/sessions`). `revokeSession` /
  `revokeAllSessions` exist and are used by password change/reset; there is
  no route to list a member's own active sessions. Wasn't in the original
  17-item gap list — add if a "sign out other devices" UI is wanted.
- **Scheduled campaign sender.** `scheduleCampaign` sets `status: SCHEDULED`
  and `scheduledAt`; nothing currently sweeps due campaigns and calls
  `sendCampaign` for them. Would be a small addition to
  `apps/worker/src/processors/maintenance.processor.ts` plus a cron entry in
  `apps/worker/src/index.ts`, mirroring `sweep-outbox`.

---

## 4. Quick orientation index (where things live)

| Concern                               | Path                                                                                         |
| ------------------------------------- | -------------------------------------------------------------------------------------------- |
| Env validation                        | `packages/core/src/config/env.ts`                                                            |
| Actor / ServiceContext                | `packages/core/src/context.ts`                                                               |
| Authz                                 | `packages/core/src/authz.ts`                                                                 |
| Errors                                | `packages/core/src/errors.ts`                                                                |
| Crypto (scrypt, AES-GCM, HMAC, token) | `packages/core/src/security/crypto.ts`                                                       |
| Tenant resolution                     | `packages/core/src/tenancy/tenant-resolver.ts`                                               |
| Ports + adapter registry              | `packages/core/src/ports/index.ts`                                                           |
| Adapters                              | `packages/core/src/adapters/{smtp-email,mollie,local-storage,student-verification}.ts`       |
| Queues                                | `packages/core/src/queue/queues.ts`                                                          |
| Email templates                       | `packages/core/src/email/templates.ts`                                                       |
| Logger                                | `packages/core/src/observability/logger.ts`                                                  |
| Services                              | `packages/core/src/services/*.ts`                                                            |
| Core barrel                           | `packages/core/src/index.ts`                                                                 |
| DB client / RLS / UoW                 | `packages/database/src/{client,unit-of-work,purge}.ts`                                       |
| RLS apply script                      | `packages/database/scripts/apply-rls.ts`                                                     |
| Seed                                  | `packages/database/src/seed.ts`                                                              |
| HTTP app + mount                      | `apps/api/src/app.ts`                                                                        |
| HTTP types/helpers                    | `apps/api/src/http/types.ts`                                                                 |
| Middleware                            | `apps/api/src/middleware/{auth,tenant,validate,rate-limit,request-context,error-handler}.ts` |
| Route modules                         | `apps/api/src/modules/*.routes.ts`                                                           |
| API bootstrap (ports)                 | `apps/api/src/bootstrap.ts`                                                                  |
| Worker entry                          | `apps/worker/src/index.ts`                                                                   |
| Worker processors                     | `apps/worker/src/processors/*.ts`                                                            |

---

## 5. Resume checklist

1. `cd` to the repository root.
2. `npm run typecheck` — expect green.
3. `npm test` — expect 61/61 (start docker Postgres+Redis for integration
   tests, or accept the skip on the two integration files).
4. Read this file + `ARCHITECTURE.md` + `docs/data-model.md`.
5. If picking up new work, it's genuinely new scope, not a continuation of
   this plan — see §3 for the deliberately-deferred items, or check
   `requirements.md` for Phase 3/4 features not covered by the original gap
   list at all (e.g. a frontend SPA, which this plan never touched).
