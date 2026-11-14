# Data model

The schema lives in [`packages/database/prisma/schema.prisma`](../packages/database/prisma/schema.prisma);
this document explains the decisions behind it. 45 tenant-owned tables, plus
`platform_admins` which deliberately sits outside the tenant boundary.

## Conventions

| Concern  | Choice                                                  | Why                                                                                                                                |
| -------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Keys     | `uuid` v7, generated client-side                        | Time-sortable, so index locality is good and a primary-key sort is a useful "newest first"; unguessable, unlike a sequence.        |
| Money    | integer `*Cents` + ISO-4217 code                        | Floats cannot represent €12.35. The currency travels with the amount because tiers, charges and payments must be able to disagree. |
| Time     | `timestamptz` everywhere                                | Plus an explicit IANA `timezone` column wherever a human authored a wall-clock time (activities, series).                          |
| Names    | `snake_case` in the database, `camelCase` in TypeScript | Prisma's `@map` bridges the two, so neither side is written in the other's dialect.                                                |
| Deletion | soft delete / archive                                   | Only `purgeTenant` hard-deletes. Members are anonymised, committees archived, activities cancelled.                                |

## Tenancy

Every tenant-owned table carries `tenantId` and is protected by a row-level
security policy generated from the live schema by
[`scripts/apply-rls.ts`](../packages/database/scripts/apply-rls.ts). Adding a
model with a `tenant_id` column gets a policy automatically; adding one without
fails the script rather than quietly creating an unprotected table.

Two database roles, and the distinction is load-bearing:

- **owner** (`DATABASE_MIGRATION_URL`) owns the schema and runs `prisma migrate`;
- **application** (`DATABASE_URL`) owns nothing, is `NOSUPERUSER NOBYPASSRLS`.

PostgreSQL exempts superusers and table owners from RLS. Connecting the API as
the owner would turn every policy into decoration — which is exactly the state
this project was in until the isolation tests were written against the real
role. `apply-rls.ts` refuses to finish if the two URLs share a user.

### Cross-tenant referential integrity

Foreign key checks are **not** subject to RLS. A plain `memberId` FK would
happily point at another association's member, and no policy would notice. So
every relation between tenant-owned rows uses a composite key:

```prisma
member Member @relation(fields: [tenantId, memberId], references: [tenantId, id])
```

The tenant column participates in the FK, so a cross-tenant reference is
rejected by the database itself.

Referential actions encode ownership rather than being uniform:

- a relation to the row that **owns** this one cascades — a signup dies with its
  activity, a session with its member;
- a relation that merely **references** another row is `NoAction` — deleting a
  committee must not delete the activities it organised.

The cost is that dropping a tenant needs the reference-holding tables removed
first, in dependency order. That is what [`purgeTenant`](../packages/database/src/purge.ts)
does, and `tests/tenant-isolation.integration.test.ts` fails if it stops working.

## Choices worth explaining

**Identity is tenant-scoped.** A `Member` row belongs to exactly one
association; the same person joining two associations gets two rows, keyed by
`(tenantId, email)`. A global user table would give single sign-on across
associations, but it would also be the one table RLS cannot protect, and every
join through it becomes a place to leak. Members already sign in on their
association's own hostname, so the shared-identity gain is small. Migrating
later means adding an `identities` table and a nullable `identityId` — additive,
not a rewrite.

**Passwordless _and_ passwords.** The requirements ask for passwordless login;
they also ask for password reset. Both are supported: `AuthToken` covers magic
links, and `MemberCredential` holds an optional scrypt hash for members (and
boards, who sign in often) who prefer one. scrypt comes from Node's core
`crypto`, so the image needs no native build step.

**The waiting list is a status, not a table.** The requirements list an
`activity_waitlist` table. Modelling it as `ActivitySignup.status = WAITLISTED`
plus a `waitlistPosition` means promotion never moves a row between tables, and
"one row per member per activity" is a unique index rather than a rule someone
has to remember. `registeredCount` / `waitlistCount` are denormalised onto the
activity and only ever changed under the row lock the signup service takes, so
they cannot drift.

**Charges are separate from payments.** `Charge` is what is owed; `Payment` is
money that moved; `PaymentAllocation` says which payment settled which charge
and for how much. Collapsing these into one table makes partial payments, one
bank transfer covering two charges, and refunds impossible to represent
honestly.

**The outbox is a table.** Domain events are written to `outbox_events` inside
the same transaction as the state change that produced them, and relayed to
webhooks afterwards. Either both land or neither does — a webhook can never
describe a rolled-back signup, and a committed change cannot silently fail to
notify.

**Audit logs are append-only in the database**, enforced by a trigger, not by
convention. The two operations that legitimately remove rows — retention pruning
and deleting a tenant — go through `withAuditMaintenance`, which is greppable.

**Custom fields.** Associations always need one field nobody anticipated (shirt
size, dietary needs). `CustomFieldDefinition` + `CustomFieldValue` handles that
without a schema migration per association, validated against the definition's
type at the edge.

## Entity map

```mermaid
erDiagram
    Tenant ||--o{ TenantDomain : "subdomain + custom domains"
    Tenant ||--|| TenantBranding : theming
    Tenant ||--o{ Member : ""
    Tenant ||--o{ Role : "board, trainer, member"
    Tenant ||--o{ Committee : ""
    Tenant ||--o{ MemberGroup : "groups and tags"
    Tenant ||--o{ MembershipTier : ""
    Tenant ||--o{ Activity : ""
    Tenant ||--o{ OutboxEvent : ""
    Tenant ||--o{ AuditLog : ""

    Member ||--o| MemberCredential : "optional password"
    Member ||--o{ AuthToken : "magic links"
    Member ||--o{ Session : ""
    Member ||--o{ MemberRole : ""
    Member ||--o| MembershipApplication : ""
    Member ||--o{ Membership : "per period"
    Member ||--o{ Charge : "owes"
    Member ||--o{ Payment : "paid"
    Member ||--o{ ActivitySignup : ""
    Member ||--o{ CalendarSubscription : "2 ICS links (mine / all)"

    MembershipTier ||--o{ Membership : ""
    Membership ||--o{ Charge : "fee per period"
    Charge ||--o{ PaymentAllocation : ""
    Payment ||--o{ PaymentAllocation : "settles"
    Payment ||--o{ Refund : ""

    ActivitySeries ||--o{ Activity : "materialised occurrences"
    Activity ||--o{ ActivitySignup : "registered + waitlisted"
    Activity ||--o{ ActivityAvailability : "can you make it?"
    Activity ||--o{ ActivityAudience : "restricted to"
    ActivitySignup ||--o{ Charge : "contribution"

    WebhookEndpoint ||--o{ WebhookDelivery : ""
```

## Lifecycles

**Member status** is a state machine enforced in `member-service.ts`, so a stray
`PATCH` cannot turn a rejected applicant into an active member without a board
decision:

```
PROSPECT ──▶ PENDING_APPROVAL ──▶ ACTIVE ⇄ INACTIVE ──▶ ALUMNUS
                    └──▶ REJECTED          └──────▶ BLOCKED ──▶ ACTIVE
```

**Signup status**: `REGISTERED ⇄ WAITLISTED`, either to `CANCELLED`, and
`REGISTERED → ATTENDED | NO_SHOW` after the fact.

**Charge status**: `OPEN → PARTIALLY_PAID → PAID`, or `VOID` / `WRITTEN_OFF`.
`paidCents` is maintained in the same transaction as the allocation rows.
