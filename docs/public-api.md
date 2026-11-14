# Public API (`/api/v1`)

Machine-readable description: `GET /api/v1/openapi.json` (OpenAPI 3.1, public, no tenant needed) and `docs/openapi.json`
(regenerate with `npm run openapi`). The router and the document are generated from the same operation list
(`apps/api/src/modules/public-api.operations.ts`), so they cannot drift.

Every association has its own host; `https://<association>.<domain>/api/v1/...`. Resource shapes are camelCase JSON,
timestamps ISO-8601, dates `YYYY-MM-DD`, money integer minor units. Internal columns (notes, storage keys, pay tokens, provider
ids, consent IPs) are never exposed. Additive changes (fields, endpoints, event types) are not versioned: ignore unknown fields.

## Authentication and authorisation

`Authorization: Bearer ma_...`. Create keys under `POST /api/api-keys` (needs `apikeys:manage`; the raw key is shown once).

| Field               | Meaning                                                                                                                                                                                                                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scopes`            | Permissions from the API vocabulary: `members:read/write/approve`, `memberships:manage`, `payments:read/manage`, `groups:write`, `activities:*`, `signups:*`, `committees:read`.                                                                                                                                      |
| `roleId`            | Optional. The key acts with the role's permissions **in addition to** its scopes. `roles:manage`, `settings:manage`, `apikeys:manage`, `webhooks:manage` are never inherited. A role deleted later contributes nothing.                                                                                               |
| `membershipTierIds` | Optional. The key only sees persons holding a membership of one of these types (applications: applied for one of them; invoices/payments/group members: of those persons). Others are 404, not 403. A limited key may only create persons with a `tierId` inside its limit and cannot use the legacy `POST /members`. |
| `apiVersion`        | Version the key is pinned to (default: latest at creation).                                                                                                                                                                                                                                                           |
| `rateLimitPerHour`  | Per key, 429 with `Retry-After`.                                                                                                                                                                                                                                                                                      |

Full IBANs (`mandates[].iban`) need `payments:manage`; otherwise `ibanMasked` only.

## Versioning

Date based: `Api-Version: 2026-11-02`. Resolution: request header, else the key's pin, else the oldest version. Unknown value:
400 `api_version_unsupported`. The version in effect is echoed in the `Api-Version` response header. Registry and changelog:
`packages/contracts/src/api-version.ts` (`API_VERSIONS`, `API_VERSION_CHANGES`, `apiVersionAtLeast`). To ship a breaking change add a
version there and branch on `req.apiVersion` at the one place behaviour differs.

## Idempotency

POSTs accept `Idempotency-Key` (8-120 chars of `A-Za-z0-9._~:-`). First 2xx response stored 24 h and replayed with
`Idempotent-Replayed: true`; same key + different request: 422 `idempotency_key_reuse`; same key in flight: 409. **Mandatory**
(400 `idempotency_key_required`) for `POST /persons/{id}/memberships`, `POST /applications/{id}/approve` and `POST /persons`
when `tierId` is given; optional on the other POST/PATCH (including paid activity sign-ups, optional for backward compatibility).

## Resources

| Endpoint                                                                                                | Scope                                                | Notes                                                                                         |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `GET /persons`, `GET /persons/{id}`                                                                     | `members:read`                                       | `expand=memberships,groups,consents,mandates,customFields` (`mandates` needs `payments:read`) |
| `POST /persons`, `PATCH /persons/{id}`                                                                  | `members:write` (+`memberships:manage` for `tierId`) | create defaults to ACTIVE                                                                     |
| `GET /persons/{id}/memberships` / `group-memberships` / `consents` / `mandates`                         | `members:read` (`payments:read` for mandates)        |                                                                                               |
| `POST /persons/{id}/memberships`                                                                        | `memberships:manage`                                 | renewal closes the open membership; mandatory idempotency                                     |
| `GET /membership-types[/{id}]`                                                                          | `members:read`                                       | includes non-public types (`selfServe: false`)                                                |
| `GET /groups[/{id}]`, `GET /groups/{id}/members`                                                        | `members:read`                                       | group `memberCount`; members are persons                                                      |
| `GET /applications[/{id}]` (`status`: PENDING, APPROVED, REJECTED or WITHDRAWN, `expand=person`)        | `members:read`                                       |                                                                                               |
| `POST /applications/{id}/approve` / `reject`                                                            | `members:approve` (+`memberships:manage` to approve) | approve starts the membership and opens its charge                                            |
| `GET /invoices[/{id}]` (`status`, `personId`, `overdue`, `expand=lines,person`), `GET /payments[/{id}]` | `payments:read`                                      | read-only                                                                                     |
| `GET/POST /activities...`                                                                               | `activities:*`, `signups:*`                          | unchanged                                                                                     |
| `GET /members`, `GET /members/{id}`, `POST /members`                                                    |                                                      | **deprecated**, kept for existing integrations                                                |

### Pagination, filter, fields, expand

- Cursor pagination: `limit` (1-100, default 25) and `cursor`; lists return `{ items, nextCursor }`.
- `GET /persons?filter=<url-encoded JSON>` takes the member filter language (`docs/filter-language.md`), AND-ed with `q`, `status`,
  `groupId`, `tierId`. `as_of=YYYY-MM-DD` evaluates status, group and membership-type membership as they were on that date.
- `fields=a,b` returns only those top-level properties (plus `id`); `expand=a,b` inlines related resources. Unknown names are 400.

### Errors

`{ "error": { "code", "message", "details?", "requestId" } }`. 401 `api_key_required|invalid_api_key`, 403 `missing_permission`, 404, 409, 422, 429.

### Privacy mode

Associations can switch on privacy mode (`docs/privacy-mode.md`). Keys keep working: the rule is applied in the
service layer by permission, so a key holding `members:read` sees persons, groups and committee rosters exactly as before. A key
**without** `members:read` (for example only `committees:read`) gets committee rosters hidden (`members: []`,
`membersHidden: true`), like a member would. Webhooks are not filtered: endpoints are the board's own systems and receive
`person.*` payloads as before, so the association must cover them in its processing agreement.

## Webhooks

Manage endpoints with `POST/GET/PATCH/DELETE /api/webhooks` (`webhooks:manage`; secret returned once on create). Delivery log:
`GET /api/webhooks/{id}/deliveries?status=&eventType=` (status, attempts, response code and excerpt, timestamps, payload excerpt) and
`POST /api/webhooks/{id}/deliveries/{deliveryId}/redeliver` (resets the attempt budget, same event id; refused while the endpoint is disabled).

Envelope: `{ "id", "type", "tenantId", "occurredAt", "data" }`; `id` is stable across redeliveries (dedupe on it). Headers:
`X-MemberAdmin-Event`, `X-MemberAdmin-Delivery`, `X-MemberAdmin-Signature: t=<unix>,v1=<hex>`.

Signature: `hex(HMAC_SHA256(secret, t + "." + rawBody))`; compare in constant time and reject timestamps older than ~5 minutes.

```js
const [t, v1] = header.split(',').map((p) => p.split('=')[1]);
const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
const ok =
  crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1)) &&
  Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

Retries: any non-2xx or timeout (10 s) is retried with exponential backoff (30 s, 1 m, 2 m ... max 1 h) up to 8 attempts, then `EXHAUSTED`
(redeliver manually). 20 consecutive failures disable the endpoint.

Events are written to the outbox in the same transaction as the change. Integration-facing names (`person.*`, `application.*`,
`consent.changed`, `membership.changed`) are aliases of the internal events: one occurrence is delivered **once per endpoint**, typed
by the first of [internal name, alias names] the endpoint subscribed to. Aliases add a discriminator to `data`: `decision`
(`application.decided`: APPROVED/REJECTED), `given` (`consent.changed`), `change` (`membership.changed`: started/renewed/cancelled/expired).
`membership.expired` is emitted by the nightly unpaid-dues job (payload `reason: "unpaid"`, `invoiceIds`); it is opt-in per association. When the member pays, `membership.renewed` follows (`reason: "paid"`).

| Event                   | Description                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `member.created`        | A person was created (sign-up, import or by hand). Also delivered as `person.created`.     |
| `member.updated`        | A person record changed; `payload.fields` lists which. Also delivered as `person.updated`. |
| `member.approved`       | An application was approved. Also delivered as `application.decided`.                      |
| `member.rejected`       | An application was rejected. Also delivered as `application.decided`.                      |
| `member.deleted`        | A person was anonymised (GDPR erasure). Also delivered as `person.deleted`.                |
| `member.trashed`        | A person was moved to the trash.                                                           |
| `member.restored`       | A person was restored from the trash.                                                      |
| `resignation.requested` | A member asked to resign.                                                                  |
| `resignation.decided`   | A resignation request was approved or rejected.                                            |
| `consent.given`         | A consent was given. Also delivered as `consent.changed`.                                  |
| `consent.withdrawn`     | A consent was withdrawn. Also delivered as `consent.changed`.                              |
| `activity.created`      | An activity was created.                                                                   |
| `activity.updated`      | An activity changed.                                                                       |
| `activity.published`    | An activity was published.                                                                 |
| `activity.cancelled`    | An activity was cancelled.                                                                 |
| `signup.created`        | A member signed up for an activity.                                                        |
| `signup.waitlisted`     | A sign-up landed on the waitlist.                                                          |
| `signup.promoted`       | A waitlisted sign-up was promoted.                                                         |
| `signup.cancelled`      | A sign-up was cancelled.                                                                   |
| `charge.created`        | A charge was raised.                                                                       |
| `payment.received`      | A payment was received.                                                                    |
| `payment.failed`        | A payment failed.                                                                          |
| `payment.refunded`      | A payment was refunded.                                                                    |
| `payment.reversed`      | A payment was reversed (chargeback, storno).                                               |
| `invoice.created`       | An invoice was issued.                                                                     |
| `invoice.paid`          | An invoice was paid in full.                                                               |
| `invoice.voided`        | An invoice was voided.                                                                     |
| `invoice.credited`      | An invoice was credited.                                                                   |
| `billing_run.completed` | A billing run finished.                                                                    |
| `mandate.signed`        | A SEPA mandate was signed.                                                                 |
| `mandate.revoked`       | A SEPA mandate was revoked.                                                                |
| `collection.created`    | A direct-debit collection batch was created.                                               |
| `collection.submitted`  | A direct-debit collection batch was marked submitted.                                      |
| `bank_line.matched`     | A bank line was matched to an invoice.                                                     |
| `membership.started`    | A membership started. Also delivered as `membership.changed`.                              |
| `membership.renewed`    | A membership was renewed. Also delivered as `membership.changed`.                          |
| `membership.expired`    | A membership expired. Also delivered as `membership.changed`.                              |
| `membership.cancelled`  | A membership was cancelled. Also delivered as `membership.changed`.                        |
| `committee.created`     | A committee was created.                                                                   |
| `committee.updated`     | A committee changed.                                                                       |
| `committee.deleted`     | A committee was archived.                                                                  |
| `person.created`        | Alias of member.created.                                                                   |
| `person.updated`        | Alias of member.updated.                                                                   |
| `person.deleted`        | Alias of member.deleted.                                                                   |
| `application.submitted` | A membership application was submitted and awaits a decision.                              |
| `application.decided`   | An application was approved or rejected (`payload.decision`).                              |
| `consent.changed`       | A consent was given or withdrawn (`payload.given`).                                        |
| `membership.changed`    | A membership started, was renewed, cancelled or expired (`payload.change`).                |
