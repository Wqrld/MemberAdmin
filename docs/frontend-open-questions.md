# Frontend — gaps and decisions

Part 5 of the frontend plan. Two lists: things the plan needs that the API does
not currently provide, and the product decisions behind it. Nothing here is
worked around client-side; per `plan.md`'s non-goals, these are flags.

Companion documents: [page inventory](./frontend-pages.md),
[architecture](./frontend-architecture.md),
[component shortlist](./frontend-components.md),
[build order](./frontend-build-order.md).

---

## A. API gaps the page inventory runs into

Ordered by how much of the plan they block. "Contract exists" means the Zod
schema or type is already in `packages/contracts` with nothing behind it — those
are the cheapest to close.

| #   | Gap                                                                                                                                                                                                                | Blocks                                                                                            | Contract exists?                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1   | No tenant-wide charge listing (`GET /api/billing/charges`) **✅ closed (B1): GET /api/billing/charges (`payments:read`; a member may filter on own `memberId`)**                                                   | `/admin/finance/charges`, finance overview totals, the charge picker in the manual-payment dialog | ✅ `chargeListQuerySchema`                                |
| 2   | No payment listing (`GET /api/billing/payments`) **✅ closed (B1): GET /api/billing/payments, GET /api/billing/payments/me**                                                                                       | `/admin/finance/payments` list, member payment history                                            | ✅ `paymentListQuerySchema`                               |
| 3   | No ad-hoc charge creation (`POST /api/billing/charges`) **✅ closed (B1): POST /api/billing/charges (`payments:manage`)**                                                                                          | Treasurer raising a one-off charge                                                                | ✅ `createChargeSchema`                                   |
| 4   | `getMember` / `listMembers` return only base member columns — no `roleIds`, `groupIds`, `internalNotes`, `customFields`, memberships, photo **✅ closed (B1): GET /api/members/:id and /me return `MemberDetail`** | `/admin/members/:id` cannot prefill the fields `memberAdminEditableSchema` lets it write          | n/a — select-list change                                  |
| 5   | Custom field definitions readable only with `settings:manage`, and absent from `bootstrap` **✅ closed (B1): `customFields` in GET /api/tenant/bootstrap**                                                         | `onSignupForm` fields on `/join`; `memberEditable` fields on `/profile`                           | n/a                                                       |
| 6   | No `GET /api/campaigns/:id`, and `CampaignView` carries no body **✅ closed (B4): GET /api/campaigns/:id returns the body, audience and stats**                                                                    | Reopening a saved draft in the campaign editor                                                    | partially                                                 |
| 7   | No route for `startMembership` **✅ closed (B1): POST /api/members/:id/memberships (`memberships:manage`)**                                                                                                        | Assigning or renewing a member's tier after approval                                              | n/a                                                       |
| 8   | No custom domain routes                                                                                                                                                                                            | `/admin/settings/domains` (a Phase 2 requirement)                                                 | ✅ `addCustomDomainSchema`                                |
| 9   | No bulk activity creation route                                                                                                                                                                                    | "these six Saturdays" bulk scheduling (Phase 2)                                                   | ✅ `bulkCreateActivitiesSchema`                           |
| 10  | No session listing for the current member **✅ closed (B4): GET /api/auth/sessions, DELETE /api/auth/sessions/:id, POST /api/auth/sessions/revoke-others**                                                         | "sign out other devices" on `/profile/security`                                                   | ✅ `sessionSchema` (already noted in the backend handoff) |
| 11  | No webhook delivery history route **✅ closed (B5): `GET /api/webhooks/:id/deliveries`, `POST /api/webhooks/:id/deliveries/:deliveryId/redeliver`**                                                                | Debugging panel on `/admin/settings/webhooks`                                                     | n/a — `WebhookDelivery` table exists                      |
| 12  | No calendar subscription list/revoke route **✅ superseded: two fixed links, `GET /api/calendar/links` + `POST /api/calendar/links/:scope/reset`**                                                                 | `/profile/calendar` can only ever add feeds                                                       | n/a — `revokeCalendarSubscription` exists in core         |
| 13  | No `GET /api/settings`; `bootstrap` omits `legalName` and `contactEmail` **✅ closed (B1): GET /api/settings (`settings:manage`)**                                                                                 | Prefilling `/admin/settings`                                                                      | n/a                                                       |
| 14  | `faviconUrl` hard-coded `null` in `getTenantBootstrap` despite `faviconFileId` on the branding schema **✅ closed (B1): `branding.faviconUrl` in bootstrap**                                                       | Favicon in `/admin/settings/branding`                                                             | ✅ — looks like an oversight                              |
| 15  | Member photo has no home: `MEMBER_PHOTO` uploads are allowed, but no member field references the file and nothing populates `MemberSummary.photoUrl`                                                               | Member avatars anywhere (Phase 4 feature)                                                         | partially                                                 |
| 16  | `listExports`/`getExport` require `members:export`, but `createExport` gates per kind **✅ closed (B4): export list/get now follow the per-kind permission of create**                                             | A trainer can start a signups export they can never download                                      | n/a — permission inconsistency                            |
| 17  | No admin-side member creation **✅ closed (B1): POST /api/members (`members:write`)**                                                                                                                              | Board adding a member by hand goes through the public application flow                            | n/a — may be intentional                                  |
| 18  | Server-side strings are English-only: custom `message:` text in the contracts, `AppError` messages, and the email templates                                                                                        | Fully localised validation and transactional email under the en/nl decision                       | n/a — needs message keys, not strings                     |
| 19  | `CurrentUser` carries no `locale` **✅ closed (B2): `GET /api/auth/me` user.locale (member preference, else association locale); member sets it via `PATCH /api/members/me`**                                      | Language resolution needs an extra `GET /api/members/me` for a signed-in member                   | n/a — one field                                           |

Items 1–3 are the significant one: **the treasurer persona has a role, a
permission set and a nav section, but no list endpoint to render.** Everything
else degrades a page; those three remove one.

Cheapest to close, highest value first: #14 (a `null` that looks like an
oversight), #19 (one field), #4 and #5 (select-list and exposure changes that
unblock MVP slices), then #2, #1, #3 in that order. Since 2026-11-02 #1–#3 are MVP
work (decision 6), and #17 is needed by the importer (#20).

### A2. Gaps added by the MVP adoption scope (2026-11-02)

New backend work required by the "fully replace the spreadsheet" MVP additions
and the API surface spec in `REQUIREMENTS.md`. None of it exists today unless
the last column says otherwise. Grouped by area, in roughly the order the
[build order](./frontend-build-order.md#recommended-order) needs them.

**Members and intake**

| #   | Gap                                                                                                                                                                                                                                                                                                                                                         | Needed by                | Exists today                                                                |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------- |
| 20  | Member import: CSV/XLSX upload, column mapping, validation (IBAN, postcode, email, duplicates), dry-run report, then commit as an async job. Congressus and Conscribo column presets **✅ closed (B2): `/api/imports` (upload CSV/XLSX → mapping → dry-run → async commit), Congressus/Conscribo presets**                                                  | slice 11                 | `ExportJob` pattern can be mirrored; needs #17 (admin-side member creation) |
| 21  | IBAN, BIC and account holder on `Member`, with IBAN validation in `packages/contracts` **✅ closed (B1): `iban`/`bic`/`accountHolder` on member; IBAN encrypted, `ibanHash` blind index**                                                                                                                                                                   | slices 4b, 11, 13        | no IBAN field anywhere                                                      |
| 22  | Status history: a `MemberStatusChange` table with effective dates, not just the current `status` **✅ closed (B1): `MemberStatusChange`; GET /api/members/:id/status-history**                                                                                                                                                                              | slice 6b; `as_of` in #46 | audit log only                                                              |
| 23  | Saved filters: a stored JSON filter definition per association (and per user) **✅ closed (B2): `SavedFilter`; `/api/saved-filters`**                                                                                                                                                                                                                       | slices 6b, 9b; #46       | no                                                                          |
| 24  | Bulk actions endpoint: change status, add to group, email, invoice, export over a filter or an id list **✅ closed (B2): `POST /api/members/bulk` (status, group add/remove, export, trash, invoice; `email` answers 501 until B4)**                                                                                                                        | slice 6b                 | no                                                                          |
| 25  | Notes as a dated log (`MemberNote`: author, timestamp, text) instead of the single `internalNotes` field **✅ closed (B1): GET/POST /api/members/:id/notes, DELETE /api/members/:id/notes/:noteId**                                                                                                                                                         | slice 6b                 | single field                                                                |
| 26  | Trash with restore, separate from `DELETE /members/:id`, which anonymises **✅ closed (B1): POST /api/members/:id/trash, POST /api/members/:id/restore, GET /api/members?trashed=true (`members:delete`)**                                                                                                                                                  | slice 6b                 | `deletedAt` column exists; no restore                                       |
| 27  | Start and end dates on group membership (committees already have `startedAt`/`endedAt`) **✅ closed (B1): `startedAt`/`endedAt`; GET/POST /api/groups/:id/members, PATCH/DELETE /api/groups/:id/members/:memberId**                                                                                                                                         | slice 16                 | `addedAt` only                                                              |
| 28  | Sign-up forms per membership type: form entity with slug, custom questions, consent checkboxes, payment-on-signup option; embed support (`frame-ancestors` policy, CORS, embed script) **✅ closed (B2): `SignupForm`; `/api/signup-forms`, public `GET /api/signup-forms/:slug`, `formSlug` on signup; embed header documented in `docs/signup-forms.md`** | slice 3b                 | `POST /members/signup` + custom fields                                      |
| 29  | Consent records: purpose, given/withdrawn timestamps, source form **✅ closed (B2): `Consent`; `/api/members/me/consents`, `/api/members/:id/consents`; newsletter consent = notification preference**                                                                                                                                                      | slices 3b, 4b, 9b        | `photoConsent` boolean only                                                 |
| 30  | Resignation request: member submits, board confirms, status changes with an effective date **✅ closed (B2): `ResignationRequest`; `/api/members/me/resignation`, `/api/resignations`**                                                                                                                                                                     | slice 4b                 | no                                                                          |

**Dues and payments** (direct debit first, then Mollie; see decision 6)

| #   | Gap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Needed by                                                 | Exists today                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 31  | Dues rules per membership type (amount, period, age-based discounts by reference date) and an idempotent billing run that bills only members not yet billed for the period, with a preview **✅ closed (B3): `/api/billing/dues-rules` (+`/example`), `POST /api/billing/runs/preview`, `POST /api/billing/runs` (worker job, idempotent per member+tier+period), `GET /api/billing/runs[/:id]`**                                                                                                                                                                                                                                       | slice 12                                                  | per-membership `openMembershipCharge` only                                               |
| 32  | Invoices: sequential per-association numbering, invoice lines, PDF rendering, email delivery **✅ closed (B3): `Invoice` wraps one `Charge`; gapless `YYYY-NNNN` per association; `/api/billing/invoices[/me                                                                                                                                                                                                                                                                                                                                                                                                                            | /:id                                                      | /:id/pdf]`, void, credit, mark-paid, resend; PDF (pdfkit) attached to the invoice mail** | slices 4b, 12 | `Charge` has no number, lines or PDF |
| 33  | **SEPA direct debit, own bank:** creditor ID (incassant-ID) in settings; mandates signed in the app (mandate reference, signature date, FRST/RCUR sequence); pain.008 batch generation; reversal (storno) handling. `PaymentMandate` is Mollie-shaped (`providerCustomerId`/`providerMandateId` required) and needs generalising **✅ closed (B3): new `SepaMandate` model (own-bank, separate from the Mollie-shaped `PaymentMandate`); `PUT /api/settings/billing` (creditor ID/IBAN), `/api/members/me/mandate`, `/api/finance/mandates`, `/api/finance/collections` (pain.008.001.02, FRST/RCUR, submit/processed/cancel, storno)** | slices 3b, 4b, 13                                         | Mollie mandates only                                                                     |
| 34  | CAMT.053 upload and matching: by end-to-end ID, invoice number, then IBAN + amount; unmatched lines into a manual match queue **✅ closed (B3): `POST /api/finance/bank/statements` (raw XML), `GET /api/finance/bank/unmatched`, `POST /api/finance/bank/unmatched/:id/match                                                                                                                                                                                                                                                                                                                                                           | ignore`; idempotent re-upload; returns reverse payments** | slice 13                                                                                 | no            |
| 35  | Mollie payment link per invoice that works outside a portal session (emailable) **✅ closed (B3): public `GET /api/pay/:token` (redirect, or `?format=json`), `GET /api/pay/:token/info`; link is in the invoice email**                                                                                                                                                                                                                                                                                                                                                                                                                | slice 5                                                   | `POST /billing/checkout` is session-bound                                                |
| 36  | Debtors ageing aggregate (open amount per member, buckets by days overdue) **✅ closed (B3): `GET /api/finance/debtors`, `GET /api/finance/overview`**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | slice 14                                                  | `GET /members?overdue=true` only; also needs #1–#3                                       |

**Email**

| #   | Gap                                                                                                                                                                                                                                                                                                 | Needed by | Exists today                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------ |
| 37  | Campaign audience from a saved filter (#23) or an explicit selection **✅ closed (B4): campaign `audience.filter` / `savedFilterId` / `memberIds`; bulk `email`**                                                                                                                                   | slice 9b  | status/group/committee audiences                 |
| 38  | Merge placeholders (`{{first_name}}`, `{{open_amount}}`, …) with a defined variable list and preview **✅ closed (B4): GET /api/campaigns/variables; `{{placeholders}}`, preview per recipient, escaped; docs/email-board-trust.md**                                                                | slice 9b  | no                                               |
| 39  | Editable system email templates per association, en/nl **✅ closed (B4): /api/settings/email-templates (en/nl overrides with defaults)**                                                                                                                                                            | slice 9b  | fixed in `email/templates.ts`; overlaps #18      |
| 40  | Delivery, bounce and complaint webhooks from the mail provider, one-click unsubscribe (`List-Unsubscribe`), suppression list, consent check before send **✅ closed (B4): List-Unsubscribe one-click, /api/email/unsubscribe/:token, suppression list, consent check, POST /webhooks/email-events** | slice 9b  | `EmailStatus.BOUNCED` exists but nothing sets it |

**Board and trust**

| #   | Gap                                                                                                                                                                                       | Needed by | Exists today                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------------------- |
| 41  | Invites (email a person a role, accept to activate) and a handover flow (invite new board, revoke old board, in one step) **✅ closed (B4): /api/invites, public accept, /api/handovers** | slice 15  | roles exist; no invites                |
| 42  | Full export: every entity, as CSV or XLSX, in one archive **✅ closed (B4): POST /api/exports kind FULL: ZIP of CSV (or XLSX)**                                                           | slice 15  | `MEMBERS`/`CHARGES`/`SIGNUPS` CSV only |
| 43  | Processing agreement (verwerkersovereenkomst): versioned text, signer, timestamp, signed PDF **✅ closed (B4): /api/settings/dpa (versioned text, sign, signed PDF)**                     | slice 15  | no                                     |

EU/NL hosting and daily backups with a tested restore are ops work, not API
gaps, and are tracked in `REQUIREMENTS.md`.

**API surface** (see "API Surface" in `REQUIREMENTS.md`)

| #   | Gap                                                                                                                                                                                                                                                                                                                                           | Needed by       | Exists today                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------- |
| 44  | OpenAPI description, generated from the zod contracts **✅ closed (B5): `GET /api/v1/openapi.json` (OpenAPI 3.1, public) + `npm run openapi` writes `docs/openapi.json`**                                                                                                                                                                     | slice 17        | no                                                                                      |
| 45  | Public resource coverage for the MVP: persons (with nested memberships, group-memberships, consents, mandates), membership-types, groups, applications with approve/reject; read-only invoices and payments **✅ closed (B5): `/api/v1/persons`, `membership-types`, `groups`, `applications`, `invoices`, `payments`; `docs/public-api.md`** | slice 17        | `/api/v1` has members (read/create) and activities (read)                               |
| 46  | One filter language: the saved-filter JSON (#23) accepted as `filter=` on list endpoints, with `as_of=` (needs #22) **✅ closed (B2, public API B5: `GET /api/v1/persons?filter=&as_of=`): `filter=`, `savedFilterId=`, `as_of=` on `GET /api/members`; `docs/filter-language.md`**                                                           | slices 6b, 17   | no                                                                                      |
| 47  | `fields=` and `expand=` on public endpoints **✅ closed (B5): `fields=` / `expand=` on v1 reads**                                                                                                                                                                                                                                             | slice 17        | cursor pagination exists                                                                |
| 48  | Idempotency keys enforced on writes, mandatory for invoices and payments **✅ closed (B3): `Idempotency-Key` middleware on invoice/payment/mandate/collection POSTs; mandatory when the caller is an API key; 24 h TTL, scoped per caller**                                                                                                   | slices 12, 17   | `IdempotencyKey` table exists, nothing uses it                                          |
| 49  | Date-based API versioning (`Api-Version: 2026-11-02` header, per-key pinned default) **✅ closed (B5): `Api-Version` header, per-key pin, echoed in response; registry in `packages/contracts/src/api-version.ts`**                                                                                                                           | slice 17        | no                                                                                      |
| 50  | API keys tied to a role, optionally limited to membership types **✅ closed (B5): `roleId` + `membershipTierIds` + `apiVersion` on API keys**                                                                                                                                                                                                 | slice 17        | keys carry a permission subset from `API_KEY_SCOPES`                                    |
| 51  | Webhook event coverage: `membership.changed`, `application.submitted`, `invoice.paid`, …; plus the delivery log route (was #11) **✅ closed (B5): new events + aliases (`person.*`, `application.*`, `consent.changed`, `membership.changed`), catalogue in `docs/public-api.md`**                                                            | slice 17        | outbox, signing and backoff retries exist; events are `member.*`/`charge.*`/`payment.*` |
| 52  | OIDC provider: discovery, authorize/token/userinfo, a "current member" claim                                                                                                                                                                                                                                                                  | Phase 2 (first) | no                                                                                      |
| 53  | OAuth2 for third-party apps: app registration, per-association consent, scoped tokens                                                                                                                                                                                                                                                         | Phase 2         | no                                                                                      |
| 54  | Login and events embeds (sign-up embed is #28)                                                                                                                                                                                                                                                                                                | Phase 2         | no                                                                                      |

Async bulk jobs for imports and exports are covered by #20 and #42 on the
existing job pattern.

**Priority within A2.** #21 and #33 first: no IBAN field and no own-bank
direct debit are the two holes a treasurer notices on day one. Then #31, #32
and #34 to make the first dues run work end to end. #20 and #22–#26 are needed
before an association can migrate. #23 and #46 should be designed together,
because the saved-filter format becomes a public API contract.

---

## B. Decisions — settled

Recorded 2026-08-03. Each is now reflected in the architecture and build-order
documents; they are kept here so the reasoning is not lost.

### 1. Language — English default, Dutch first-class ✅

Both from day one. `react-i18next`, one namespace per feature, lazy-loaded with
the route chunk. Resolution order: explicit user choice → the member's own
`locale` → `bootstrap.locale` → `navigator.language` → `en`. Full detail in
[architecture §7](./frontend-architecture.md#7-internationalisation).

Two consequences worth knowing:

- `createTenantSchema` defaults a new association's locale to `nl-NL`, so Dutch
  associations' members see Dutch by default while the platform default is
  English. That falls out of a server-side default, not a client choice.
- Server strings are English-only. `z.setErrorMap()` localises zod's built-in
  issues, and `error.code` is mapped to localised text client-side — but custom
  `message:` strings inside the contracts, and the email templates, stay English.
  Localising those is a backend change; see gap #18 below.

### 2. Mobile — a first-class constraint ✅

Every page works to 360px, including the approvals queue and the finance
screens. Admin tables degrade to card lists below `md` through one shared
component; member pages get a bottom nav bar rather than a hamburger;
`/admin/activities/:id` is designed mobile-first. Full detail in
[architecture §8](./frontend-architecture.md#8-mobile).

### 3. Association creation lives in this SPA ✅

The bundle boots in one of two modes: platform mode (marketing + `/start`,
no tenant, neutral theme) or tenant mode (everything else). Since 2026-12-14 the
API's bootstrap answer decides (it was `location.hostname === VITE_ROOT_DOMAIN`,
baked in at build time). Kept as
§10 of the page inventory. Detail in
[architecture §1](./frontend-architecture.md#1-hosting-topology-and-why-it-decides-most-of-the-rest).

### 4. Member payment history — Phase 2 ✅ _(partly superseded, see 6)_

MVP `/payments` shows open charges and checkout only. This makes **gap #2
(`GET /api/billing/payments`) the first backend item to schedule after MVP**,
with #1 and #3 immediately behind it — until those exist, the treasurer role has
a permission set, a nav section and no data to render.

### 6. Direct debit first, then Mollie ✅ _(2026-11-02)_

Annual dues are collected by SEPA direct debit through the association's own
bank: mandates signed in the app, pain.008 batches, CAMT.053 matching (gaps
#33, #34). This ships before the Mollie payment slice. Mollie then adds iDEAL
payment links on invoices and pay-on-signup, for members without a mandate.

Consequences:

- The debtors overview and own invoices are MVP, so gaps #1–#3 move from
  "first after MVP" (decision 4) into MVP.
- `PaymentMandate` has to represent own-bank mandates as well as Mollie ones.
- Mollie-mandate recurring payments (monthly fees) stay in Phase 4.

### 7. The public API is the product ✅ _(2026-11-02)_

The SPA uses the same service layer as the public API, and every new endpoint
is designed so it can be exposed publicly. REST + JSON + OpenAPI, no GraphQL.
MVP public scope: read/write persons, memberships, groups, applications;
read-only invoices and payments; role-tied API keys; webhooks. OIDC comes first
after the MVP, then OAuth2.

### 8. Still open

- **"persons" or "members".** The API spec names the resource `persons`; the
  schema, routes and UI say `Member`. Renaming the public resource only is
  cheap now and expensive after the first integrator.
- **Does the SPA call `/api/v1`?** "Build the web app on the same API" could
  mean the SPA moves to the versioned public API, or that `/api` stays a
  superset that shares services and contracts. The second is the current
  architecture, and it already meets the principle.
- **Group folders.** The resource list has `group-folders`; groups have no
  hierarchy today.
- **Products and invoice lines.** Invoices with lines and a product catalogue
  are more than dues need. Is it MVP, or only what the dues run produces?

### 5. Suggestions, flagged as suggestions

Nothing below is in the brief; all of it is optional.

- **A `⌘K` command palette** for board users — jump to a member, an activity, or
  a settings page without navigating. Board members do the same four things all
  day; this is the single highest-leverage UX addition for them, and shadcn ships
  `Command` for it.
- **An impersonation-free "view as member" toggle** on branding, so a board
  member can see what a plain member sees without a second account. Purely
  client-side (filter the nav by a pretend permission set) — no backend change.
- **Optimistic signup with rollback** on the agenda: capacity races are real
  (`createSignup` takes a row lock and may return `WAITLISTED` instead of
  `REGISTERED`), so the UI should show an optimistic "registered", then correct
  itself to "waitlisted at #3" with a toast rather than blocking on the request.
- **A print stylesheet for the participant list** — trainers print attendance
  sheets. One CSS file, disproportionate goodwill.
- **Contrast validation in the branding editor.** Associations will pick a
  yellow primary colour. The editor should warn before that becomes unreadable
  buttons for every one of their members.
