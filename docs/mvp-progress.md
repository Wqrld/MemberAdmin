# MVP implementation progress

Tracks the push to the MVP defined in `REQUIREMENTS.md` (original MVP list +
"MVP additions for adoption", 2026-11-02) and `docs/frontend-build-order.md`.
Gap numbers refer to `docs/frontend-open-questions.md`.

## Local dev environment (isolated, loopback only)

Nothing may listen on a public interface. Containers bind to 127.0.0.1:

| Service  | Container    | Address                                  |
| -------- | ------------ | ---------------------------------------- |
| Postgres | `maas-pg`    | 127.0.0.1:55432                          |
| Redis    | `maas-redis` | 127.0.0.1:56379                          |
| Mailpit  | `maas-mail`  | SMTP 127.0.0.1:51025, UI 127.0.0.1:58025 |

Env overrides (do not edit `.env`): source
`/tmp/claude-0/-root-maas/da4dba17-2562-449e-b586-e0281eca6f21/scratchpad/env.sh`
before any `npm run db:*` / `dev:*` command (dotenv-cli does not override
already-exported variables). API binds `HOST` (default `127.0.0.1`), port 3000.
Vite binds 127.0.0.1:5173; open `http://demo.localhost:5173`.

Seeded logins (tenant `demo`): `voorzitter@demo.test` (board),
`trainer@demo.test`, `lid0@demo.test` (member).

## Backend batches

| Batch                                         | Gaps                                                             | Status |
| --------------------------------------------- | ---------------------------------------------------------------- | ------ |
| B1 Member register core                       | #1 #2 #3 #4 #5 #7 #13 #14 #17 #21 #22 #25 #26 #27                | done   |
| B2 Register ops + intake                      | #23 #46 #24 #20 #29 #30 #28 #19                                  | done   |
| B3 Dues, invoices, SEPA, Mollie link, debtors | #31 #32 #33 #34 #35 #36 #48                                      | done   |
| B4 Email + board & trust                      | #6 #37 #38 #39 #40 #41 #42 #43 #16 #10 #12 + F1-F4 F6-F8 F11-F13 | done   |
| B5 Public API & integrations + F15-F22        | #44 #45 #46 #47 #48 #49 #50 #51 #11                              | done   |

### Backend follow-ups (found by frontend work; fold into B4)

- ~~F1~~ (done B4) `GET /auth/me` sits behind `requireAuth`: a half-open MFA session gets 403
  `mfa_required` instead of `mfaSatisfied: false`. Needs a session-level `/me`.
- ~~F2~~ (done B4) Activity list/detail lack per-member signup state (registered vs
  waitlisted), waitlist position, `committeeName`, "availability answered".
- ~~F3~~ (done B4) No endpoint for admin "needs attention" counts (applications waiting,
  open dues, unmatched bank lines, unpublished activities, resignations).
- ~~F4~~ (done B4) 429 body lacks `retryAfterSeconds` (header only).
- F5 `mine` query flag on activities uses `z.coerce.boolean()` ("false" → true);
  switch to `queryBooleanSchema`.
- ~~F6~~ (done B4) `GET /activities/:id` omits `audiences` (editing a RESTRICTED activity
  forces re-picking; update contract requires them).
- ~~F7~~ (done B4) `createSeries` ignores category, signup windows, cancellation deadline,
  price flag, availability, audiences; occurrences go PUBLISHED immediately.
- ~~F8~~ (done B4) No admin listing of availability responses; no calendar subscription
  list/revoke (#12).
- F9 `bulkCreateActivitiesSchema` has no route (#9, Phase 2 — optional).
- F10 Contract validation messages English-only (#18).
- ~~F11~~ (done B4) No public list of active sign-up forms (`/join` falls back to tiers).
- ~~F12~~ (done B4) No admin tiers listing (form editor only sees publicly listed tiers).
- ~~F13~~ (done B4) `GET /tenant/bootstrap` has `Cache-Control: max-age=60`; branding edits
  look stale to other viewers for a minute (consider `no-cache` + ETag).
- ~~F14~~ (done 2026-11-03, see `docs/deploy.md`) Deploy: SPA host must send `frame-ancestors` CSP for `/join/:slug`
  (`docs/signup-forms.md`) and `VITE_ROOT_DOMAIN` must be set at build time.
- Fixed directly (2026-11-02): `POST /files?isPublic=true` → 400 and F5
  (`mine=false`): all `z.coerce.boolean()` query flags in contracts now use
  `queryBooleanSchema`; profile NUMBER custom fields now sent as numbers.

- ~~F15~~ (done B5) `GET /api/groups/:id`; `memberCount` on group and committee list/detail items (current members/seats).
- ~~F16~~ (done B5) committee seats take `startedAt`/`endedAt` on `POST /committees/:id/members`; `PATCH /committees/:id/members/:memberId` changes role/dates.
- ~~F17~~ (done B5) `MemberDetail.application` (motivation, requested tier, decision); visible to the member, `members:write`, `members:approve`.
- ~~F18~~ (done B5) bulk `skipped[]` entries carry `displayName`.
- ~~F19~~ (done B5) `GET /api/tiers` readable with `members:read` (non-public tiers included).
- ~~F20~~ (done B5) invoice list items carry `payUrl` (member themself / `payments:manage`, else null) and `lastCollectionDate`.
- ~~F21~~ (done B5) `GET /api/billing/runs/:id/items` (invoices of the run + skipped members on the first page).
- ~~F22~~ (done B5) `GET /api/billing/payments/:id` (own or `payments:read`, else 404).
- E2E-TODO (finance part done 2026-11-03, see "E2E dues & SEPA"): finance mutations not yet exercised through the UI (execute run,
  create collection, bank upload + manual match, mark paid, void); member
  anonymise / approve / reject / resignation decisions likewise.

## B5 note

- 2026-11-03 B5 done (details: `docs/public-api.md`, machine-readable `docs/openapi.json`). Migration `public_api_keys`
  (`api_keys.role_id`, `membership_tier_ids`, `api_version`; applied with `migrate diff --from-schema-datasource` + `migrate deploy`,
  `npm run rls`). `/api/v1` is generated from one operation list (`apps/api/src/modules/public-api.operations.ts`) that also feeds
  the OpenAPI 3.1 document (zod-to-json-schema, added to `apps/api`), so docs cannot drift. New DTOs (camelCase, ISO strings, no
  internal fields) in `packages/contracts/src/public-api.ts`; services in `packages/core/src/public-api/`. Legacy `/v1/members*` kept
  (deprecated). Keys: scopes plus optional role (config permissions roles/settings/keys/webhooks never inherited; a deleted role
  fails closed) plus optional tier limit (404 for others; tier-limited keys may only create persons with a tier inside the limit).
  Full IBAN in v1 only with `payments:manage` (new key scope, with `members:approve`, `memberships:manage`, `groups:write`).
  Versioning: header > key pin > oldest; unknown value is 400 `api_version_unsupported`. Idempotency mandatory for API keys on
  membership start, application approve and person create with `tierId`. Events: `person.*`, `application.submitted/decided`,
  `consent.changed`, `membership.changed` are aliases fanned out in the relay (one delivery per endpoint and occurrence, typed by the
  first subscribed name); new emissions `application.submitted`, `membership.renewed`, `membership.cancelled`. Per-key rate limit
  now honours `rateLimitPerHour` (was hard-coded 1000). Deferred: nested `fields`
  (`memberships.status`), v1 write endpoints for groups/consents/mandates, webhook payload schemas per event in OpenAPI.

## Frontend slices

| Slice                                                                  | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 0 foundations (real API, auth, i18n, layouts, shared components) | done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 1 Public face                                                          | done (`/`, `/activities`, `/activities/:id`; `/join` link awaits slice 3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2 Authentication                                                       | done (MFA step untested: no seeded MFA user)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 3 + 3b Joining / sign-up forms                                         | done (`/join` general form with tier picker, `/join/:form`, `/join/submitted`, `?embed=1`; payment/mandate flags show a note only; no public form list endpoint)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 4 + 4b Member core / portal                                            | 4 done (`/agenda`, detail, `/profile` incl. IBAN + custom fields, notifications, calendar); 4b consent + resign + profile locale + `/profile/mandate` (sign with IBAN prefill, creditor name/ID, revoke) done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5 Payments (Mollie)                                                    | done: `/payments` (own invoices, PDF, direct-debit vs iDEAL via pay link, loose charges), `/payments/return` + `/payments/:id/return` (polls), public `/pay/:token` + `/pay/:token/return` (no session, branded). Not exercised against Mollie (no key)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 6 + 6b Member management / register                                    | done (`/admin/members` filters/builder/saved/as-of/bulk, `/admin/members/:id`, approvals + resignations tab, trash; features `admin-members`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 7 Activity management                                                  | done (list/month, form, series, run page, attendance, print)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 8 Association settings                                                 | done (`/admin` overview, `/admin/settings`, `/admin/settings/branding`, `/admin/settings/signup-forms`, `/admin/custom-fields`); logo/banner/favicon upload blocked by files API bug (`isPublic` query)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 9 + 9b Announcements / email                                           | done: `/admin/campaigns` (list, status filter, "Do not email" suppression tab), `/admin/campaigns/new` + `/:id` (markdown-ish body, placeholder menu, audience picker incl. saved filter / explicit members, preview per recipient with unknown-variable warnings + excluded counts, send/schedule; sent campaigns read-only with delivery stats), `/admin/settings/email-templates` (en/nl override, preview, reset), public `/unsubscribe/:token` (emails link to the API's own HTML page, which also works); feature `admin-email`. Verified end to end against Mailpit (List-Unsubscribe + One-Click headers)                                                                                                                                                                                 |
| 10 Platform entry                                                      | done (root domain `/` + `/start`; platform mode when hostname == `VITE_ROOT_DOMAIN` or `localhost`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 11 Import                                                              | done (`/admin/members/import` wizard; feature `admin-import`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 12 Dues & invoices                                                     | done: `/admin/finance/dues` (CRUD, age brackets, live example), `/tiers`, `/runs` (preview, execute, poll, history), `/invoices` (filters, detail sheet, PDF, void/credit/mark-paid/resend)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 13 SEPA direct debit                                                   | done: `/admin/settings/billing`, `/admin/finance/mandates`, `/collections` (preview, create, download, submitted, processed, cancel, reverse), `/bank` (CAMT upload, statements, lines, match/ignore)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 14 Debtors                                                             | done: `/admin/finance` overview, `/admin/finance/debtors`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 15 Board & trust                                                       | done: `/admin/roles` (grouped permission editor, members per role add/remove), `/admin/settings/board` (invites, handover wizard + track/complete/cancel), public `/invite/accept`, `/profile/security` (password, TOTP with QR + recovery codes, sessions), `/admin/audit`, `/admin/exports` (incl. FULL), `/admin/settings/data` (DPA); features `admin-board`, `profile`, `auth`. Full MFA confirm step not run (no TOTP generator in the test harness)                                                                                                                                                                                                                                                                                                                                        |
| 16 Groups & committees                                                 | done (`/admin/groups`, `/admin/committees[/:id]`, member `/committees[/:id]`; features `admin-structure`, `committees`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 17 Integrations                                                        | done: `/admin/settings/api-keys` (list + include-revoked, create dialog with role / grouped scopes / tier limit / version pin / rate limit / expiry, one-time secret, revoke, getting-started curl + OpenAPI link), `/admin/settings/webhooks` (endpoints CRUD, grouped event picker incl. aliases, active toggle, health badges, one-time signing secret, Node verify snippet, per-endpoint delivery log with status/event filter, expandable payload/response, redeliver); feature `admin-integrations`; tabs added to settings nav. Verified: created key works on `/api/v1/persons`; delivery + redeliver against a loopback listener. Gaps: no secret rotation or key edit API (delete/recreate); role and tier pickers need `roles:manage` / `members:read`; deliveries have no date filter |

### Route modules

Parents in `apps/web/src/app/route-tree/parents.tsx`; each feature exports routes from
`features/<x>/routes.tsx` (`getParentRoute: () => memberRoute|adminRoute|authRoute|rootRoute`);
register with one import + one entry in `FEATURE_ROUTES` in `app/routes.tsx`. (The
placeholder pages from `app/planned.ts` were removed on 2026-12-12: every path has a real page.)

## Notes / decisions log

- 2026-11-02: Vite proxy string shorthand implied `changeOrigin: true`, which
  broke tenant resolution; switched to object form. API now binds `HOST`
  (default loopback; Dockerfile sets `0.0.0.0`).
- 2026-11-02 B1 done. Migration `member_register_core` (tables `member_status_changes`,
  `member_notes`; columns `iban_encrypted`/`iban_hash`/`bic`/`account_holder` on members,
  `started_at`/`ended_at` on group memberships; RLS applied generically). IBAN is
  AES-GCM encrypted (`encryptSecret`) with an HMAC-SHA256 `iban_hash` (key derived from
  `ENCRYPTION_KEY`) as blind index for CAMT matching; full IBAN only for self,
  `members:write` or `payments:manage`, others get `ibanMasked`; audit logs record
  "changed", never the value. Trash = `deletedAt` set (email stays reserved), restore
  blocked for anonymised members; no purge-after-N-days job yet. No new permissions.
  Group listings/audiences now count only current memberships (started, not ended);
  removing a group via member edit ends the membership instead of deleting it.
  Fixed: `z.coerce.boolean()` query flags treated "false" as true (new `queryBooleanSchema`),
  and empty `groupIds`/`roleIds` arrays crashed (`notIn: ['-']` on uuid column).
  New events `member.trashed`, `member.restored`. Worker must run for login mails.
- 2026-11-02 B2 done. Migration `register_ops_intake`: tables `saved_filters`, `consents`,
  `resignation_requests`, `signup_forms`, `import_jobs`; `IMPORT` file purpose. One filter
  language (`docs/filter-language.md`) compiled by `compileMemberWhere` and used by member list,
  bulk, exports and saved filters; `as_of` reads `member_status_changes`. Bulk is inline (max 2000
  members, one transaction, dry-run supported); `email`/`invoice` kinds return 501. Import: raw
  upload to `/api/imports`, files kept in storage only until the commit completes; commit runs in
  the worker (`imports` queue), checkpoints `processedRows`, writes status history with real
  dates, starts memberships without charges, never creates roles. Resignation approval applies
  immediately when the date has arrived, otherwise a daily `apply-resignations` job does; memberships
  are cancelled, charges untouched. Newsletter consent === `notification_preferences.newsletters`,
  PHOTO consent === `members.photoConsent`. `CurrentUser.locale` = member locale else tenant locale.
  Fixed: LocalStorageAdapter now defaults to `<repo>/.storage` so API and worker share files
  (set `LOCAL_STORAGE_DIR` to override). New permissions: none. Worker must run for imports.
- 2026-11-02 B3 done. Migration `dues_invoices_sepa_bank` (applied with `migrate diff` + `migrate deploy` because
  `migrate dev` is non-interactive here; adds a partial unique index: one ACTIVE `sepa_mandates` row per member).
  Tables: `billing_settings` (creditor ID/name/IBAN encrypted/BIC, invoice address, term days), `billing_counters`
  (gapless counters: `invoice:<year>`, `mandate`, `batch:<year>`; atomic upsert, row lock held until commit),
  `dues_rules` (one per tier; amount, period YEARLY/SEMESTER/QUARTERLY/MONTHLY/ONE_TIME, age brackets + reference
  date, pro-rata off by default), `billing_runs`, `invoices`/`invoice_lines`, `sepa_mandates`, `collection_batches`/
  `collection_items`, `bank_statements`/`bank_lines`; `PaymentProvider` gained `SEPA_DIRECT_DEBIT`.
  **Invoice vs charge:** an invoice owns exactly one `Charge` (`charges.invoice_id`); payments still allocate to charges
  (Mollie checkout, manual, webhook unchanged) and `syncInvoiceFromCharge` mirrors paid/status onto the invoice, so
  `GET /billing/charges/me` still works (now also returns `invoiceId`/`invoice.number`). Invoice lines are presentational.
  **Idempotent billing:** `invoices.dedupe_key = tierId:periodKey`, unique per member; void/credit clears it, so a
  voided period can be billed again. Period keys: `2026`, `2026-S1|S2` (Jan-Jun/Jul-Dec), `2026-Q3`, `2026-03`, `once`.
  Runs execute in the worker (`billing` queue, one transaction per invoice, resumable); preview = same planner.
  **SEPA:** pain.008.001.02 (`PAIN008_VERSION` constant), one PmtInf per FRST/RCUR, end-to-end id = invoice number,
  creditor snapshot on the batch so re-downloads are byte-identical. Only one FRST per mandate in flight; FRST->RCUR on
  `processed` or when the bank statement shows the collection. Collection date must be a weekday and >= lead days
  (holidays not modelled). **Matching:** end-to-end id -> PmtInfId batch credit -> invoice number in remittance -> member/
  mandate IBAN blind index + exact amount; returns (`RvslInd`/`RtrInf`/UPDD...) reverse the collected payment
  (`CHARGED_BACK`, invoice reopens). Line dedupe key = hash(account, servicer ref, position, amount, ...); same file hash
  is a no-op. **Pay link:** `invoices.pay_token`, Mollie payment reused for 10 min; SPA needs a public `/pay/:token/return`
  page (redirect target). **Idempotency:** `Idempotency-Key` stored per caller, only 2xx replayed. No new permissions
  (treasurer already has payments:*, memberships:manage; creditor settings need settings:manage). Worker must run for
  runs and invoice mails. Demo tenant keeps a dataset: dues rule, billing settings, 14 invoices (2026-0001..0014), 3
  mandates, one processed batch COL-2026-0001, two bank statements.
  Deferred: payment reminders/dunning (B4), credit-note documents, VAT, holiday calendar, Mollie recurring mandates,
  OpenAPI/public `/v1` invoice endpoints (B5, services are ready).

## Session pause (2026-11-03, usage limit)

Stopped mid-work, unverified — check before continuing:

- **Frontend finance** (slices 12, 13, 5, 14, 4b finance) was interrupted;
  `features/admin-finance` may not typecheck yet.
  Still todo: B5 public API (#44 #45 #47 #49 #50 #51 #11) and
  frontend slices 9/9b (email), 15 (board & trust), 17 (integrations); enable
  bulk `email`/`invoice` in the member register (both backends are ready).

## Hardening pass (2026-11-03)

- **Password** `POST /auth/password`: member with a password must send `currentPassword` (wrong = 401 `invalid_current_password`, counts towards the sign-in lockout); a magic-link-only member may set a first one only from a session authenticated within 15 min (`FRESH_AUTH_MINUTES`, later of session creation / MFA step), else 403 `recent_login_required`. All OTHER sessions are revoked, the current one stays (no id rotation; cookie unchanged). Route rate limited per member.
- **MFA**: `DELETE /auth/mfa` needs body `{code}` (TOTP or recovery code, 401 `invalid_totp`); `POST /auth/mfa/enroll` with an active secret needs `code` (403 `mfa_code_required`); confirm replaces older credentials; stale unconfirmed enrolments are dropped. `/mfa/*` and password routes are rate limited per member.
- `GET /roles/:id/members` (`roles:manage` or `members:read`; paged, includes expired grants). Invite views carry `invitedByName`; handover views `outgoingMembers[{id,displayName}]`. Campaigns persist `excluded {noNewsletterConsent,suppressed,noEmail}` (migration `campaign_excluded`), returned by send and `GET /campaigns/:id` (`null` for earlier sends).
- Security: CSRF `Origin` check on state-changing `/api` requests (`same-origin.ts`; tenants share a registrable domain so SameSite=Lax is not enough), CSV/XLSX formula neutralisation in all exports, CAMT upload rejects DOCTYPE/ENTITY, uploaded files only render inline when raster images (else attachment, nosniff, CSP sandbox), member photo upload limited to PNG/JPEG/WebP/GIF, timing-safe file signature compare, rate limit on the ICS feed.
- Left: pay tokens (192 bit) are stored in plaintext because the link is re-shown to the member/board; no per-session step-up for sensitive actions beyond the above; XLSX import has no zip-bomb (uncompressed size) cap beyond the 10 MB upload limit; TOTP codes are not replay-protected within their window; no `Secure`/CSP on API HTML pages (unsubscribe) beyond helmet defaults.

## B4 note

- 2026-11-03 B4 done (details and payloads: `docs/email-board-trust.md`). Migration `email_board_trust` (via `migrate diff
--from-schema-datasource` + `migrate deploy`, then `npm run rls`): `email_suppressions`, `email_template_overrides`, `invites`,
  `handovers`, `dpa_signatures`; `activity_series` gained category/payment/availability/signup-window offsets/initial status/audiences;
  `FilePurpose.DPA`. System emails are now data (`email/defaults.ts`, en+nl, placeholder syntax) so the worker renders them with
  per-association overrides; campaigns are rendered per recipient in the worker with List-Unsubscribe headers. Unsubscribe tokens
  are HMAC-signed with a key derived from `ENCRYPTION_KEY` (no expiry). Bounce webhook is global (`POST /webhooks/email-events`,
  `EMAIL_WEBHOOK_SECRET`, disabled when unset). Handover modes IMMEDIATE / ON_ACCEPTANCE / AT_DATE (grants expire via
  `member_roles.expires_at`). New worker jobs: `send-campaigns` (60 s), `apply-handovers` (5 min). Full export = jszip (added to
  core deps) + exceljs. `/auth/me` uses `requireSession`; half-open sessions get empty roles/permissions. Follow-ups F9, F10, F14
  remain; the F15-F19 mentioned by the coordinator are not defined in any doc I could find, so they were not done.
  Frontend needs: `/invite/accept?token=` page, unsubscribe is served as server HTML (`/api/email/unsubscribe/:token`),
  activity list/detail now carry `committeeName`, `mySignup`, `myAvailability` (+ `audiences` for editors).
  Deferred: SPF/DKIM/DMARC guidance, per-campaign skipped counts persisted on the campaign, attachments on campaigns, DPA e-signature
  beyond typed-name, XLSX per-entity files.

## Frontend B4 adoption (2026-11-03)

- Session: `/auth/me` returning `mfaSatisfied:false` is now the only half-open signal (client maps it to the MFA step); 429 toasts read `error.retryAfterSeconds` from the body.
- Activities: `mySignup` / `myAvailability` / `committeeName` / `audiences` drive agenda, detail, dashboard (waitlist position shown); the extra `mine=true` queries and the session-only signup-result cache are gone. Series form exposes category, signup window, cancellation deadline, price flags, availability, audiences and DRAFT/PUBLISHED. Run page has an availability tab. Admin `/admin` uses `GET /admin/attention`. `/join` uses `/signup-forms/public`. Sign-up form editor tier picker uses `/tiers`. Register bulk `email` and `invoice` enabled with dry-run preview. `/profile/calendar` lists and revokes links.
- Frontend gaps: no API for a member's roles beyond `PATCH /members/:id {roleIds}` (used for role members); `POST /auth/password` does not verify the current password and revokes the current session too; `DELETE /auth/mfa` needs no code; invite/handover views carry no inviter name or outgoing member names; no hosting/backup info endpoint for `/admin/settings/data`; no per-campaign skipped counts after sending; no attachments or WYSIWYG (Phase 4).

## Mandate on signup (2026-11-03)

- Closes the MVP gap "optional payment on sign-up". Migration `signup_mandate` (`migrate diff --from-schema-datasource` +
  `migrate deploy`, `npm run rls`): `membership_applications.mandate_*` (encrypted IBAN, hash, holder, consent text, creditor ID,
  signed at, IP) and `payment_requested`. Details: `docs/signup-forms.md`.
- Public form shows IBAN, holder, creditor name + incassant-ID, SEPA text and an explicit tick (hidden without a creditor ID; editor
  warns via `creditorReady`). Approval creates the ACTIVE mandate (`createMandateInTx` now exported, optional `consentIp`);
  rejection wipes the IBAN. Approval queue row "Machtiging ondertekend" with masked IBAN.
- `paymentOnSignup`: welcome mail carries a pay link to the first invoice (template var `pay_url`), not when a mandate was signed.
- Tests: `packages/core/tests/signup-mandate.integration.test.ts`. Verified with Playwright on demo (form `/join/incasso`,
  approval, `/admin/finance/mandates`, `/profile/mandate`).
- Not done: inline iDEAL at submit, mandate confirmation PDF.

## E2E intake & register (2026-11-03)

Playwright (headless chromium, 1280 and 390 px) against the real stack, fresh people with unique emails.

Verified: public `/join/recreatief-lid-worden` (custom question + consents) -> approval queue (motivation and custom answers shown) -> board approves -> welcome mail in Mailpit -> magic-link login through the UI -> dashboard -> `/profile` address + IBAN saved (invalid IBAN refused) -> consent grant/withdraw with history. Second applicant rejected with a reason (rejected login requests send no mail). Member resignation request -> board approves (future date: scheduled; today: status becomes Alumnus), status history shows dated entries. Member list: search, status filter, saved filter, bulk status change, bulk add to group, bulk export (CSV with the 3 rows), trash + restore, anonymise (typed-name confirmation). CSV import: dry-run shows invalid IBAN and duplicate email, commit imports the 2 valid rows. Language switch EN <-> NL.

Fixed:

- Rejecting an application mailed "we received your application" -> new `member.rejected` template (en/nl, with reason).
- English contract validation messages (IBAN, password length, ...) now localised in `FieldError`.
- Import review issues (row messages, field names) and preset notes were English -> translated in the SPA (`admin-import/issue-message.ts`).
- Status history showed actor "anonymous" and English reasons ("Signed up via form", "Bulk status change") -> localised.
- Admin overview "recent activity" showed raw audit keys (`member.created_by_import`) -> readable nl labels.
- Bulk dialog said "will be changed" for export/trash -> "processed". Command palette sr-only title/description translated.
- Two nested `<main>` landmarks (SidebarInset) -> div.

Open: resignations tab keeps the "Aanmeldingen" page title; audit actor labels such as "Import imp.csv" are English; the two bulk-status dialog selects have no default placeholder.

## E2E dues & SEPA (2026-11-03)

Treasurer (`voorzitter@demo.test`) drove the whole yearly-dues job through the real UI (Playwright, 1280 and 390 px, no horizontal overflow on any finance page): billing settings, dues rule with age bracket, run preview + execute (3 new members billed EUR 325, the two 2026 runs before that bill nobody again), invoice mails with PDF in Mailpit (Dutch, number, amounts, IBAN, pay link; pay link itself needs a Mollie key), member signs a mandate on `/profile/mandate`, collection batch (pain.008.001.02 checked by hand: element order, CtrlSum/NbOfTxs per PmtInf and in header, FRST/RCUR split, mandate ids), submitted + processed, CAMT.053 upload (batch credit via PmtInfId, per-transaction end-to-end id, iDEAL-style transfer matched on invoice number, unknown line linked manually as a partial payment, outgoing line ignored), R-transaction file (invoice reopens), mark paid, void, credit, resend, debtors/overview totals, member `/payments` for open, overdue, partially paid, paid, credited and returned cases.

Bugs found and fixed:

- Payment reminders never fired: `processPaymentReminders` was not scheduled anywhere and had no cadence. New `packages/core/src/services/payment-reminder-service.ts` (first reminder 3 days after due, then weekly, max 3, skips void/credited, members without notification consent and charges in a pending direct-debit batch; history read from the `payment.reminder` mail log) plus a daily 09:00 Europe/Amsterdam `payment-reminders` maintenance job. Test: `packages/core/tests/payment-reminders.integration.test.ts`.
- Side sheets (invoice, batch, audit, groups) were stuck at 384 px because `sm:max-w-*` lost to the Sheet's `data-[side=right]:sm:max-w-sm`; the batch item table was cut off. Fixed in the four call sites.
- Sidebar highlighted two entries and the breadcrumb always said "Beheer > Overzicht" on every admin page (`/admin` prefix won). New `matchNavItem` (longest prefix) used by sidebar and header.
- New collection dialog showed "nothing to collect" right after a billing run (invoices fall due after the earliest collection date). Skips now carry `dueAt`; the dialog explains it and offers "Incasseer op <date>".
- Invoice sheet showed the raw payment status ("PAID"); added `invoices.paymentStatus.*` in nl/en.

Observations, not changed:

- A board-created member with a priced tier gets a PENDING membership and a first charge, so the dues run skips them ("no active membership") until paid; imports/`openCharge: false` give ACTIVE memberships that the run bills.
- After a returned FRST collection the mandate is already RCUR; a debtor with an active mandate still sees "we collect this automatically" on `/payments` after the debit bounced.
- Demo seed members carry an older "Contributie 2025/2026" charge, so they get two reminders (charge + invoice).
- Dev data touched: members "Import ..." / "Nieuw ..." (5), invoices 2026-0015..0017, batch COL-2026-0002, invoices 2026-0004/12/13/14/16/17 back-dated 9 days overdue; a SQL update by invoice number also back-dated same-numbered invoices in throwaway test tenants.

## Dues fixes (2026-11-03)

- Billing planner (`dues-service.ts`) only looked at ACTIVE/PAST_DUE memberships, so a member on a priced tier (membership PENDING until the opening charge is paid) was skipped as "no active membership". PENDING memberships are now included. To avoid double billing, a membership that already has a non-void opening charge (source MEMBERSHIP, no invoice) created inside the period is skipped as `already_billed`; the `dedupe_key` per (member, tier, period) is unchanged. Test: `finance.integration.test.ts` ("bills members on a PENDING membership once ...").
- SEPA sequence: `reverseCollectionItemInTx` now reverts the mandate RCUR -> FRST when a FRST item is returned/reversed/rejected and no other item under the mandate is COLLECTED or PENDING in a PROCESSED batch (imported "already collected" mandates are untouched). `InvoiceView.collectionFailed` (latest item REVERSED, or REJECTED other than a cancelled batch) turns `collectionMethod` into PAYMENT_LINK; `/payments` shows "the direct debit failed" plus the pay button and transfer hint (en + nl) instead of "we collect this automatically". Test: R-transactions case in `finance.integration.test.ts`.
- Audit actor labels (`system`, `anonymous`, `platform`, `Import <file>`) are localised via `auditActorLabel` (admin-board `lib.ts`, `audit.actorLabels.*`), used on the audit page and the admin overview.
- Not verified against the dev stack by hand; covered by integration tests on the real database.

## MVP status (2026-11-03)

All four adoption jobs are verified end to end through the UI (desktop + 390 px): intake (hosted form incl. SEPA
mandate on sign-up → approval → welcome mail → portal), keeping the register right (self-service profile/IBAN/consent,
resignation, filters, bulk, trash/restore, anonymise, CSV import), dues (run → invoice mail/PDF → pain.008 → CAMT
matching incl. returns → reminders → debtors), and board handover (slice 15). Backups with an encrypted daily dump,
a tested restore and a monthly drill are in `ops/backup` (`docs/deploy.md`). Full suite with DB: 247/247 tests pass.

Before the first real association: set up production per the go-live checklist in `docs/deploy.md`; test Mollie with
a real test key (pay link, pay-on-signup); validate one pain.008 against the bank's validator/XSD.
Known post-MVP: inline iDEAL at sign-up submit, mandate confirmation PDF, holiday calendar for collection dates,
board-created members with an unpaid opening charge get no run invoice (covered by the charge).

## pain.008 XSD + production smoke (2026-11-03)

**pain.008 validation.** Official ISO 20022 `pain.008.001.02.xsd` (SWIFTStandards-generated, targetNamespace verified) committed in `packages/core/src/finance/xsd/` with its source in a README. New `packages/core/tests/pain008-xsd.test.ts` builds batches (FRST+RCUR, accents/ampersands/over-long names and ids, cent amounts, 500 rows, amendments) and validates with `xmllint` (skipped if xmllint is missing; CI job now installs `libxml2-utils`) plus an EPC rule checker (character set, Nm 70 / EndToEndId 35 / MndtId 35 / Ustrd 140, EUR, SvcLvl SEPA, LclInstrm CORE, ChrgBr SLEV, SchmeNm SEPA, SeqTp, BIC or NOTPROVIDED, NbOfTxs/CtrlSum per PmtInf and file). Fixes in `pain008.ts`: empty remittance produced `<Ustrd></Ustrd>` (XSD violation, now `RmtInf` omitted); long message ids made FRST/RCUR `PmtInfId` collide (suffix now reserved); invalid BIC now falls back to NOTPROVIDED, IBAN normalised/validated; non-EUR, amount <= 0 or > 999999999.99 and duplicate sequence groups rejected; optional `amendment` (AmdmntInd, SMNDA for IBAN change, original mandate/creditor id). camt.053: new fixture `camt053-nl-banks.xml` (two statements, batch booking, iDEAL, structured ref, charges, reversed unpaid debit with AM04) and tests; parser needed no change.

**Production smoke** (compose project `maas-prodtest`, loopback ports, torn down with volumes and images). Bugs found and fixed: (1) the API/worker image did not build (`tsc` rootDir error) and could not have run (workspace packages are TS source): now esbuild bundles (`scripts/bundle.mjs`, `esbuild` devDependency), runtime copies only the generated Prisma client; (2) `openssl` added for Prisma on alpine; (3) compose host ports hardcoded (now `POSTGRES_PORT` etc., `WEB_PORT` also in `APP_URL_TEMPLATE`). Verified end to end with Playwright: `/start` -> provisioning -> magic link from Mailpit -> owner login -> bootstrap/branding (logo upload persisted) -> sign-up form -> public sign-up -> approval -> welcome mail; backup (age + local rclone remote) and restore into a throwaway DB (70 tables match, RLS checks OK). Steps documented in `docs/deploy.md` ("Clean-deploy walkthrough").

## Mollie verified (2026-11-03)

No real Mollie key exists, so Mollie is now exercised against a fake of the v2 API.

- **Base URL switch:** `MOLLIE_API_BASE` (already in env) now has a guard: `NODE_ENV=production` refuses anything but
  `https://api.mollie.com` unless `ALLOW_CUSTOM_MOLLIE_BASE=true`. Documented in `.env.example`.
- **Fake server:** `packages/core/tests/helpers/fake-mollie.ts` (`startFakeMollie`, loopback only) implements create/get payment,
  refunds and customers with Mollie's response shapes (`amount {currency,value "10.00"}`, `_links.checkout`, `metadata`, `paidAt`,
  `amountRefunded`, 404/422 error bodies, bearer-key check) and a hosted checkout page (paid / failed / canceled / expired) that
  POSTs `id=tr_...` to the `webhookUrl` and redirects. Dev tool: `npx tsx scripts/fake-mollie.ts [port]`, then run API and worker
  with `MOLLIE_API_BASE=http://127.0.0.1:58080/v2 MOLLIE_WEBHOOK_URL=http://127.0.0.1:3000/webhooks/mollie`.
  Control endpoints for browser tests: `/__fake/state`, `/__fake/finish/:id/:status`, `/__fake/webhook/:id`, `/__fake/fail-next-refund`.
- **Verified with Playwright** (`apps/web/e2e/mollie.spec.ts`, 12 tests): member pays from `/payments` (lands on the public
  `/pay/:token/return` page) -> paid, invoice PAID, debtors drop by the amount, receipt mail; failed / canceled / expired keep the
  invoice open with a retry; public `/pay/:token` without session; duplicate webhooks settle once (one payment, one receipt mail,
  one `provider_events` row); unknown id answers 200; pay link reuses the pending payment for 10 minutes.
- **Bugs fixed:** (1) a webhook for an unknown id called Mollie first, which 404s and made our webhook answer 500 (retry storm,
  and anyone could make us call Mollie); we now look the payment up locally first and answer 200. (2) the pay-link return page said
  "waiting for confirmation" for 40 s after a failed/canceled payment; `PayLinkInfo.lastPaymentStatus` lets it show "not received" + retry at once.
  Note: paying from `/payments` goes through the invoice pay link, so `/payments/:id/return` is only used by charge checkouts.
- **iDEAL on sign-up** (done, was post-MVP): see `docs/signup-forms.md` ("iDEAL at submit"). Migration `signup_payment`
  (`payments.application_id`, `membership_applications.pay_token`). `signUp` returns `checkoutUrl` + `payToken`; the SPA leaves
  the form for Mollie (top window when embedded), `/join/submitted?t=` shows paid / waiting / failed with a retry. Approval allocates the payment
  to the first invoice (PAID, membership ACTIVE); rejection refunds via Mollie, else the applicant is flagged "Terugbetaling nodig" in
  the approval queue (retry / mark as refunded manually); the queue shows an iDEAL badge per applicant. Mollie down at submit does not
  fail the sign-up. New services: `signup-payment-service.ts`, `payment-refund.ts` (refund logic moved out of `billing-service`).
- **Tests:** `packages/core/tests/mollie.integration.test.ts` (adapter vs fake, pay link, sign-up paid/failed/retry/reject/refund
  flagged/late payment/no approval/free tier/Mollie down, env guard) plus the Playwright specs above.
- Not done: a real Mollie test key run (webhook reachability from the internet, Mollie's own checkout, refund settlement timing);
  Mollie recurring mandates; the refund status is never updated from Mollie (refund rows stay PENDING).

## Refund sync (2026-11-03)

Refunds made through Mollie used to stay PENDING forever. Now their real status is synced.

- **Statuses:** `RefundStatus` gained QUEUED, PROCESSING, CANCELED (migration `refund_status`) next to PENDING/REFUNDED/FAILED, so the
  UI shows Mollie's own state. REFUNDED, FAILED and CANCELED are terminal. New port call `PaymentPort.listRefunds` (adapter: `GET /payments/{id}/refunds`).
- **Webhook:** `handlePaymentNotification` calls `syncPaymentRefunds` (`payment-refund.ts`) on every notification, including duplicates of an
  already seen payment state (refund changes arrive as the same `id=tr_...`). A FAILED/CANCELED refund gives its amount back to
  `payment.refundedCents` and sets a REFUNDED payment back to PAID, so the applicant reappears in "Terugbetaling nodig" (retry / mark manually
  work unchanged). Audit action `refund.status_changed`. Refunds created only in the Mollie dashboard (unknown id) are ignored.
- **Safety net:** maintenance job `sync-refunds` every 30 min (`cron:sync-refunds`) runs `pollPendingRefunds`: non-terminal refunds older than 5 min.
- **Fake Mollie:** refunds start `queued`; `fake.advanceRefunds(paymentId, to?)` steps queued -> pending -> refunded or jumps to
  failed/canceled and sends the payment webhook; `POST /__fake/refunds/:tr_id[/:status]` does the same for dev/browser tests;
  `GET /v2/payments/:id/refunds` added. Restart `scripts/fake-mollie.ts` (and API/worker) to pick this up.
- **UI (en + nl):** approvals badge/detail show the real refund status (queued, pending, processing, failed, cancelled); failed ones show in the
  refund queue; the invoice sheet lists each payment's refunds with status. `PaymentView.refunds`, `InvoiceDetail.payments[].refunds`,
  `ApplicationPaymentView.refundStatus` are new contract fields.
- **Tests:** `mollie.integration.test.ts` "refund sync": refunded via webhook, failed/canceled then retried, polling job.

## Importers verified (2026-11-03)

- Researched Congressus (import template headers and XLSX export, verified from support.congressus.nl) and Conscribo (configurable export, only a few header names verifiable); see `docs/import-formats.md` for sources and confidence.
- Fixtures in `packages/core/tests/fixtures/import/` (XLSX, UTF-8 BOM `;` CSV, Windows-1252 `;` CSV with split addresses, Selectienaam CSV) and `packages/core/tests/import-fixtures.test.ts` run parse -> map -> validate.
- Fixes: header normalisation of parentheses/slashes, Congressus header aliases, Conscribo Selectienaam, `[year]`/`Folder/` group syntax, bare-year join date.
- Ran each fixture through the real wizard (dry-run + commit) with Playwright and checked the created members via the API.

## SEPA pre-notification (2026-11-03)

Gap closed: SEPA Core requires a vooraankondiging (amount, date, mandate reference, creditor ID) to the debtor before every collection, normally 14 calendar days ahead unless a shorter period is agreed.

Design:

- Billing settings: `preNotificationDays` (default 14, 2..30) and optional `collectionOffsetDays` (planned collection = invoice date + N days, rolled to a weekday; null = unknown). UI on `/admin/settings/billing` with en/nl help text (a period shorter than 14 must be agreed and stated in the mandate/terms). The offset must be >= the pre-notification period. `collectionLeadDays` (bank processing lead) is unchanged.
- Migration `20261103230000_sepa_prenotification`: `billing_settings.pre_notification_days/collection_offset_days`, `invoices.planned_collection_date/pre_notified_at/pre_notified_cents`, `collection_items.pre_notified_at`.
- Invoice mail (`invoice.new`) for members with an active mandate: if the planned date is known and still >= today + period, the mail carries date, mandate reference, creditor name + ID, masked IBAN and counts as the pre-notification (stored on the invoice with the announced amount). Otherwise it says a separate notice follows at least N days before. A resend repeats the stored announcement while its date is in the future.
- Batch creation: an item is "covered" when its invoice was pre-notified, the batch date is >= the announced date and the amount is <= the announced amount. Uncovered items need `date >= today + preNotificationDays` (rolled to weekday), else a validation error (`collection.pre_notification_too_soon`, message names the earliest date); preview returns the blocker plus `earliestDate`, `preNotificationDays`, `toNotifyCount`. For uncovered items one `collection.prenotification` email (new system template, en + nl, editable via email-template overrides) is queued per debtor with total amount, invoice numbers, date, mandate, creditor name/ID, masked IBAN and dispute/pay-differently text. `collection_items.pre_notified_at` records when. The collection dialog default date and hint use the period.
- Invoice PDF (direct debit): "Incassodatum" (or "separate notice follows"), mandate reference and creditor ID.
- Limitation: coverage does not re-check that the mandate is the same one named in the invoice mail (a re-signed mandate keeps the old notice valid).
- Tests: `packages/core/tests/prenotification.integration.test.ts` (settings validation, too-early block, fields, one mail per debtor, override template, invoice mail as notice incl. resend and no second notice, no-date case). Existing finance test sets `preNotificationDays: 7`.
- Verified on the dev stack against Mailpit: preview blocked 9 days out, 14-day error message, batch +16 days sends the Dutch notice, invoice with offset 15 mails the announcement and the PDF shows date, mandate and creditor ID. Full vitest 301/301, typecheck and web tsc clean; eslint reports one existing error in another agent's `join/pages/signup-form.tsx`.

## Sign-up spam protection (2026-11-03)

- Public sign-up forms (`/join`, `/join/:slug`, embeds) now have honeypot, HMAC-signed form token (min 3 s, max 24 h),
  ALTCHA-style SHA-256 proof-of-work solved in a Web Worker (single-use, Redis replay protection) and tighter limits
  (per IP+form 6/h, per email 5/day, max 3 pending per address). No third party, CSP unchanged.
- Admin: per-form blocked counter (migration `20261103235000_signup_spam`) in the form list/editor; approvals queue got
  multi-select with silent bulk reject / move to trash (`POST /members/applications/dismiss`).
- Tests: `packages/core/tests/signup-protection.integration.test.ts`, `apps/api/tests/signup-protection.test.ts`,
  `apps/web/e2e/signup-protection.spec.ts`. Details in `docs/signup-forms.md`.

## Setup checklist (2026-11-03)

A freshly provisioned association used to land in an empty admin area. `/admin` now opens with a first-run checklist ("Klaar voor september") that takes the board from zero to a shareable sign-up form.

- **Steps (9):** branding, membership types, dues rule, billing (creditor ID + IBAN), import members, sign-up form (copy link + embed code once published), invite the board, processing agreement (DPA), email check (send a test mail to yourself or edit a template). Each has a Dutch-first one-line "why", a deep link and a state: done / skipped / to do.
- **Server-side status:** `GET /api/admin/setup-status` derives completion from real data on every call (nothing ticked is stored): branding = logo or any non-default colour; tiers/dues = a non-archived row; billing = creditor ID and encrypted IBAN; import = a COMPLETED import job; form = an active sign-up form; board = another member holding a role or a live/accepted invite; DPA = signature for the current version; email = a template override or a sent test mail. The response is permission-aware: only steps the caller may act on are returned and counted (a treasurer sees only billing).
- **Persisted state** (`tenant_setup_state`, migration `setup_state`): skipped steps (import, board, email, billing, dues are skippable; "Start fresh" for import), "hidden" per tenant, test-email timestamp. `PATCH /admin/setup {hidden}` (settings:manage), `PUT|DELETE /admin/setup/steps/:key/dismissed`, `POST /admin/setup/test-email` (queues `member.application-received` to the caller, rate limited, audited).
- **UI:** `SetupChecklist` (progress bar + "n van 9", next step highlighted, buttons are 44px high on phones) on the overview; collapses once everything is done or on demand; welcome panel for a brand-new tenant; "Checklist verbergen". New page `/admin/setup` + menu entry "Startchecklist" always shows it and can bring it back on the overview. Copy en + nl in `admin-settings` and `nav`.
- **Tests:** `packages/core/tests/setup-status.integration.test.ts` (zero state, per-step derivation, skip/reopen, test email, hide, permission filtering, tenant isolation); Playwright `apps/web/e2e/onboarding.spec.ts` (provision via /start, magic link from Mailpit, 0/9, complete branding + a tier, 2/9, skip import, hide/reopen, 390px no overflow; screenshots in `apps/web/e2e/.results/onboarding/`).
- Not done: steps do not live-update while a second tab changes data (refetch on mount/focus only); the older "Set up your association" link cards below remain.

## Public demo mode (2026-11-03)

Migration `public_demo` (`tenants.is_demo/demo_template_id/demo_expires_at`, `demo_mailbox_messages`). Core: `packages/core/src/demo/*`
(guard, guarded ports, sandbox seeder/service); API `/api/demo/{start,reset,mailbox}` + `demoGuard` middleware; worker purge job;
SPA `features/demo` (gate, banner with time left, reset-as-role menu, mailbox sheet; en + nl). Template `publicdemo` created in dev.
`ports.email/payments` now require a tenant id. Verified manually (screenshots 390/1280 px) that start as board works; details and
open todos (tests, Playwright, landing link) in REQUIREMENTS.md "Open todos". Note: seeding/purge use tenant-scoped transactions on purpose.

## Unpaid dues deactivate members (2026-11-04)

Opt-in per association (Billing settings -> "Onbetaalde contributie": switch + grace days, default off, 30 days, min 14). Migrations `unpaid_expiry` (billing_settings.expire_unpaid_enabled/grace_days) and `unpaid_expiry_member` (members.unpaid_expired_at/expiry_exempt).

- **Job** `expire-unpaid-memberships`, daily 06:00 Europe/Amsterdam (`processUnpaidDues`, `membership-expiry-service.ts`): an ACTIVE, non-exempt member with an OPEN dues invoice (billing-run invoice, so it has a tier; tier has an ACTIVE/PAST_DUE membership) is **warned** (`member.expiry-warning`, en/nl, editable) once `grace - 7` days overdue, with the date it will happen (>= 7 days away, stored on the mail log); from that date and `grace` days past due the member becomes INACTIVE (history reason "Unpaid contribution"), `unpaid_expired_at` is set, the membership EXPIRED, `membership.expired` is published. Skipped: partially paid invoices, invoices in a pending direct-debit batch, void/credited, invoices without tier, exempt members, members who are not ACTIVE. Days are local calendar days in the tenant timezone.
- **Reactivation** (`membership-reactivation.ts`), inside the payment transaction (`syncInvoiceFromCharge`, void, credit), so Mollie, CAMT matching and manual mark-paid all trigger it: only members with `unpaid_expired_at` set (never ones the board made inactive by hand), and only once no dues invoice is still overdue past the grace period (a partial payment does not count). Status INACTIVE -> ACTIVE (reason "Paid outstanding contribution"), EXPIRED memberships -> ACTIVE, audit `member.reactivated_after_payment`, `membership.renewed` event, `member.welcome-back` mail. Any other status change clears the mark (`recordStatusChange`).
- **Board:** member page banner with one-click "Nu heractiveren" (also restores the membership; the earlier warning is then stale, so the member gets a fresh warning and another week instead of being deactivated again), an exemption switch (`expiryExempt`), a "Deactivated automatically" card on the admin overview (only while count > 0) linking to the member list with the new filter field `autoDeactivated`.
- **Member:** a banner on every member page while inactive for unpaid dues: amount due and a pay button to `/payments`.
- Tests: `packages/core/tests/membership-expiry.integration.test.ts`.
- Not done: a mail at the moment of deactivation (the warning plus the banner cover it), INACTIVE still has no functional restrictions (members can sign in, sign up for activities), no automatic deactivation for activity/manual invoices.

## Session handoff (2026-11-06)

Done this session (uncommitted, see git status): sponsors admin page, membership expiry with auto-reactivation (opt-in, default off), custom domains incl. Caddy `ask` hook (demo tenants blocked).
Agents still running when this was written (check each one's output / the tree before continuing): teams, per-association sign-up field policy, tab-afterwards activity payments (+ bookkeeping CSV), sharing + PWA, QR check-in.
To do when all have landed: run the full test suite and typecheck with the dev env (`scratchpad/env.sh`), regenerate `docs/openapi.json`, check migration order and merge conflicts in `app/routes.tsx`, `app/navigation.ts`, `worker/src/index.ts`, `contracts/members.ts`, `schema.prisma`; then mark off REQUIREMENTS.md.
Not started: bulk scheduling route/UI (F9), smoelenboek, documents, ALV, OIDC/OAuth2, WYSIWYG email. Open: friendlier demo_restricted message on the domains page; nl audit labels for tenant.domain_*; real Caddy/DNS test; sign-up spam e2e spec still failing.

## Field policy: "Gegevens die we vragen" (2026-11-04)

Per association, each personal detail is REQUIRED / OPTIONAL / HIDDEN_AT_SIGNUP / OFF (`packages/contracts/src/field-policy.ts`: registry, defaults = previous behaviour, pure helpers). Stored as JSON on `tenants.member_field_policy` (migration `20261104130000_member_field_policy`, only non-default states). Configurable: namePrefix, preferredName, pronouns, phone, dateOfBirth, address (block), studentNumber, institution, emergencyContact (block). Locked: first/last name, email; IBAN follows the form's mandate setting.

- Enforcement (`field-policy-service.ts`, `enforceFieldPolicy`): sign-up (drops OFF/HIDDEN, rejects missing REQUIRED), profile self-edit and board edit/public API update (drops OFF, refuses to empty a REQUIRED value that exists, never demands unfilled old fields), board create/API create/import create (drops OFF, REQUIRED enforced for new people only). Import: OFF columns reported once as warning `field_off`, missing REQUIRED = row error `field_required`, catalog hides OFF targets. Sign-up now also accepts preferredName, pronouns, address and emergency contact (extra optional fields in `memberSignupSchema`, so `docs/openapi.json` should be regenerated with `npm run openapi`).
- API: `GET/PUT /settings/member-fields` (settings:manage, audited as `tenant.member_fields_updated`); bootstrap carries `memberFields`.
- UI: `/admin/settings/member-fields` (4-state control per field, existing-value counts, warnings, live sign-up preview, 390 px); sign-up form, profile, admin member details, quick-add dialog and import mapping render from `useFieldPolicy()`.
- Tests: `field-policy.test.ts` (21), `field-policy.integration.test.ts` (8), all passing; Playwright `apps/web/e2e/member-fields.spec.ts` (admin page + 390 px pass; the public-form assertions were still being debugged when the session ended).
- Not done: per-form override, role-based visibility, setup-checklist step, OpenAPI regeneration, `docs/signup-forms.md` section, public API docs note (OFF fields are silently ignored on create/update).

## Teams (2026-11-04)

Daily-use item 5. A team = member group (roster with dates) + season + staff; trainings are activities with `teamId`, restricted to the team's group, answered via availability (no signup: `createSignup` refuses with `activity.team_event`).

- Migration `20261104120000_teams`: `team_seasons`, `teams`, `team_staff` (TRAINER/CAPTAIN), `team_attendance` (PRESENT/ABSENT/EXCUSED), `activities.team_id`, `activity_series.team_id`. No new permission: a team role gives team-scoped rights (`team-service.ts` `resolveAccess`); GROUPS_WRITE administers, ACTIVITIES_WRITE/SIGNUPS_MANAGE keep working as before. A group that is a team cannot be deleted.
- API `/api/teams` (seasons, teams, staff, roster, candidates search by name only, trainings, availability, attendance sheet, overview, `attendance.csv`, rollover). Moved/cancelled trainings email the team (`team.training-moved`, reuses `activity.cancelled`). Photos only with photoConsent; contact details only for staff, trainers' contacts for the whole team.
- UI: `/teams` (my teams), `/teams/:id` (Trainings / Team / Season), `/teams/:id/trainings/:id` (pitch-side attendance: big targets, "everyone's here", auto-save), `/admin/teams` (seasons, new team, rollover, warnings); "Mijn team" nav + mobile tab only for people on a team. nl + en.
- Tests: `packages/core/tests/teams.integration.test.ts` (10, pass); Playwright `apps/web/e2e/teams.spec.ts` (first test fails on a React console warning from `TeamPage`, the other four did not run yet).
- Not done: a team's attendance does not feed `ActivitySignup`; no offline attendance; home page quick-answer card (`QuickAnswerCard`) is built but not placed on the dashboard; no web push.

## QR check-in (2026-11-04) - backend done, UI not built

Backend (tested: `packages/core/tests/checkin-token.test.ts`, `checkin.integration.test.ts`, 22 tests):

- Migration `20261104140000_qr_checkin`: `activity_signups.arrived_count/checked_in_by/check_in_method` (QR | MANUAL | WALKIN), `activities.walk_in_guest_count`. A check-in is the existing `ATTENDED` status plus who/when/how many, so the run page and exports keep working.
- One QR per signup. Token = 65 bytes (`version|tenant|activity|signup|mac`), 87 base64url chars, HMAC key derived from `ENCRYPTION_KEY`, no personal data (`checkin-token.ts`). The QR encodes `<tenant url>/ticket/<token>`.
- `checkin-service.ts` + `apps/api/src/modules/checkin.routes.ts` (`/api/checkin/...`): idempotent scan (conditional UPDATE, concurrent scans yield one check-in), results instead of errors (CHECKED_IN, ALREADY_CHECKED_IN, NOT_REGISTERED, WAITLISTED, WRONG_ACTIVITY, ACTIVITY_CANCELLED, INVALID_CODE; payment is informational only), headcount correction (never above booking), undo, manual check-in by name, walk-ups without signup (WALKIN, charged like a normal signup, undo cancels them again), relative walk-in guest counter, name search, "activities I can run" list, own tickets, public ticket page endpoint (first name only).
- Who may check in: `signups:manage`, `activities:write`, members of the activity's committee (current seat), and the activity's creator. Everyone else gets 404. Team trainings are refused (they use the team attendance sheet).
- Signup confirmation mail (`signup.confirmed`, en+nl, editable) with a ticket link, queued from `createSignup` when a seat is held.
- Dependency `qr-scanner@1.4.2` added to `apps/web` (not used yet).

Not done: all web UI (member ticket page + `/ticket/:token`, `/scan` + full-screen scanner, run-page live counter and link, nav entry), the offline scan queue, Playwright spec.

## Activity tab: paid afterwards (2026-11-04)

Daily-use item 3, tab model only (no prepaid credit; iDEAL pay-on-signup still open). Migration `20261104140000_activity_tab`.

- **Setting** (`billing_settings`): `tabMode` OFF (default, old behaviour: a paid signup is a loose charge to pay now) / MONTHLY / QUARTERLY / MANUAL, `tabBillingDay` (1..28), `tabMinimumCents` (below it the tab rolls over). Contract fields live in `updateBillingSettingsSchema`; **the settings UI is not built yet**.
- **Model:** a paid signup (guests included) creates an `ON_TAB` activity charge (not a debt: debtors, reminders and pay views ignore it). A tab run makes ONE invoice per member; the invoice owns a `TAB` charge, items flip `ON_TAB -> INVOICED` and point at it (`rolled_up_into_id`), invoice lines are per activity. The status flip is the idempotency guard (stronger than a dedupe key: an item is billable once whatever happens to the run). Void an invoice -> items return to the tab; credit it -> items are voided. Cancelling an already-invoiced signup/activity adds a negative credit item to the next run (a credit alone is carried over, never invoiced).
- **Billable** = activity has started (credits always). Skipped with reason: below minimum (not for members who left), credit balance, trashed, anonymised (the treasurer can write the tab off).
- **Code:** `services/tab-items.ts` (create/retract/release, used by signup, activity and invoice services), `services/tab-service.ts` (reads, plan, runs, scheduler, final tab, write-off), `finance/tab-schedule.ts` (pure period maths). Runs reuse `billing_runs` (`params.kind = 'TAB'`, `BillingRunView.kind`) and the `billing` queue. Worker job `tab-billing` (daily 07:00 Europe/Amsterdam) starts the run of the period once the billing day has passed; the period key (`tab-2026-11`, `tab-2026-Q4`) allows one scheduled run per period and catches up missed days. Resignation applied -> `queueFinalTab` bills what the leaver owes for activities that took place.
- **API:** `GET /billing/tab/me`, `/overview`, `/members/:id`, `/activities/:id`; `POST /billing/tab/preview` (dry run), `/runs` (bill now, idempotent), `/members/:id/write-off`. `createSignup` returns `onTab`.
- **Also fixed:** a waitlisted member promoted into a paid activity never got a charge; now they do (tab or loose charge).
- **Bookkeeping journal:** `GET /api/billing/journal?from=&to=` (CSV; invoices, credit notes, voids, payments, refunds; `;` and decimal comma for Dutch associations, UTF-8 BOM, max one year). Columns: date, type, reference, invoice_number, member, description, amount, currency, method, status; INVOICE/PAYMENT positive, CREDIT_NOTE/VOID/REFUND negative.
- **Tests:** `packages/core/tests/activity-tab.integration.test.ts` (16 cases; 15 passed on the last full run, the 16th was an assertion fix re-run that did not finish because the machine was loaded: re-run it).
- **Not done:** all frontend (member "Open tab" card on `/payments` and dashboard, signup confirmation wording using `onTab`, resign page note, admin tab overview with bill-now/preview/who-owes-per-activity, settings section on `/admin/settings/billing`, journal download button, status labels `ON_TAB`/`INVOICED`/source `TAB` in nl+en), Playwright check, OpenAPI is unaffected. Known edge: voiding an invoice whose item was already credited on a later invoice leaves that credit standing. The membership-expiry job may treat an overdue tab invoice like a dues invoice; check `membership-expiry-service.ts`.

## Sharing and PWA (2026-11-06)

- **PWA:** per-tenant manifest `/api/pwa/manifest.webmanifest`, PNG icons rendered from the logo with `sharp` (`/api/pwa/icon/{192,512,maskable-512,apple-180}.png`, calendar glyph when there is no logo), hand-written `apps/web/sw/sw.js` emitted by `vite/sw-plugin.ts` (precache = entry chunks + CSS; `/assets/*` cache-first; API GETs only when the call passes `offline: true`, network-first with a 3.5 s timeout then the saved copy). Page side in `lib/pwa.ts`: update toast (waiting worker, reload only after "Refresh"), install prompt capture, `clearOfflineData()` on sign-out/401 and owner change (`bindOfflineData`). Query client uses `networkMode: "offlineFirst"`. "Install app" item in the account menu (iOS gets Add-to-Home-Screen steps), `OfflineBanner` in both layouts. Helpers for the QR scanner: `hooks/use-online-status.ts`, `lib/offline-queue.ts` (IndexedDB queue, replay on `online`/30 s, `isRetryable`).
- **Sharing:** `GET /api/pwa/shell/{home,activities,activities/:id}` returns the SPA's `index.html` with escaped OG/Twitter tags. Only PUBLISHED + PUBLIC non-team activities (via `visibilityFilter` for an anonymous actor); everything else gets the association's generic tags. No cookie is forwarded by nginx. Image = banner, else logo (raster, public files only). nginx routes `/`, `/activities`, `/activities/<uuid>` through it and falls back to the plain SPA on any error (`snippets/shell-proxy.conf`, `@spa`). Needs `SPA_INDEX_URL=http://web:8080/index.html` on the API. Share button (Web Share API, copy fallback) and "Add to calendar" (.ics via `GET /api/activities/:id/calendar.ics`, Google, Outlook; builders in `contracts/calendar-links.ts`) on the activity page; the `signup.confirmed` mail (from the check-in work) now attaches the event as .ics.
- **Not done / open:** Playwright specs (share, manifest at 390/1280) and an integration test for the shell route are not written (unit tests in `packages/core/tests/pwa-shell.test.ts`); `npm run check:bundle` and a production `vite build` of the service worker not run; `docs/deploy.md` and `docs/frontend-architecture.md` not updated (the notes here are the reference); REQUIREMENTS.md items 4 and 8 not ticked until verified in a browser. The QR scanner needs `Permissions-Policy: camera=(self)` in `snippets/security-headers.conf` (currently `camera=()`).

## Privacy mode (2026-11-12)

REQUIREMENTS association-scan item 8. Plan, surface inventory (28 rows) and decisions: `docs/privacy-mode.md`.

- **Setting:** `tenants.privacy_mode` JSONB (migration `20261112200000_privacy_mode`, null = off): `{enabled, strictConsent, changedAt, changedById}`. Contracts `privacy.ts`. `GET/PUT /api/settings/privacy` (`settings:manage`; `confirm: true` required when `enabled` changes; audited `tenant.privacy_mode_updated`). Bootstrap carries `privacy: {mode, strictConsent}`. `strictConsent` follows `enabled` unless set.
- **Rule** (`services/privacy-service.ts`: `loadPrivacyMode`, `canSeeMembers`, `privacyRestricts`, error `privacy_mode.restricted`): with the mode on, only `members:read` (plus per-surface permissions) sees other members. Enforced in the services: committee detail (`members: []`, `membersHidden`; seat holders and `committees:write` still see), team detail (players see staff + self, `rosterHidden`; staff and `groups:write` see all), team candidate search (403 without `members:read`/`groups:write`), check-in for delegated door staff (committee/creator without sign-up permissions: no name search, empty recent list, no `checkedInByName`), public ticket page (`firstName: null`), invitation mail (`inviter_name` = "het bestuur"/"the board"), share shell (`robots noindex`). Mail: every send path is already one message per recipient; now guaranteed by `email/recipients.ts` (`queueEmail` and the SMTP adapter refuse multi-address `to`, the adapter strips To/Cc/Bcc headers). Notifications, ICS feeds, OG tags and activity detail were verified to carry no other member's identity (tested).
- **UI:** "Privacymodus" card on `/admin/settings` (what changes, strict-wording switch, confirm dialog, last change), committee page and team roster notices, strict terms/privacy wording on `/join`. nl + en.
- **Tests:** `packages/core/tests/privacy-mode.integration.test.ts` (11, pass; each surface off vs on), related suites still pass (teams, checkin, campaign-send, email-board, pwa-shell, email-engine, password-login: 66). Playwright `apps/web/e2e/privacy-mode.spec.ts` (390 px; toggle + member committee view) passes.
- **Not done:** the terms text the applicant saw is not snapshotted server-side (only `termsAcceptedAt`); duty rosters / bar tablet / resource bookings must apply `canSeeMembers` when built; exports, webhooks and API keys with `members:read` are deliberately unchanged (board tools). OpenAPI unaffected (`/api/v1` shape unchanged).

## QR check-in UI (2026-11-12)

Web UI for the check-in backend; plan and details in `docs/checkin-ui.md`. Code in `apps/web/src/features/checkin/`.

- **Member:** "Show ticket" on the activity page (dialog with QR, once signed up and not waitlisted), `/tickets` (own tickets, saved for offline via the `offline` API flag), `/ticket/:token` signed out (first name only, "Your ticket" in privacy mode, state banner, screen kept awake). QR rendered locally with `qrcode`.
- **Door:** `/scan` (activities I can run; one goes straight in) and `/scan/:id`, full screen without the shell: `qr-scanner` camera (back camera, paused while a result shows, torch, clear no-camera/denied states), full-screen green/amber/red result for every outcome incl. the new `TICKET_NOT_PAID`/`TICKET_CANCELLED` (rendered generically from `outcome`/`tone`/name fields, so public-ticket results work), party-size correction, undo, "type code" fallback, check-in by name with walk-ins (party size), walk-in guest counter, latest check-ins with correction/undo, live totals polled every 10 s.
- **Offline:** IndexedDB queue (`lib/offline-queue.ts`) for scans and guest +/-; pending count in the top bar, replay on reconnect/30 s/tap, replay results as toasts; items are bound to the member who made them.
- **Run page:** live counter card + "Scan tickets" while the activity is live, hidden when the API refuses (404/409).
- **Nav:** "Tickets" (has a ticket) and "Scan tickets" (`GET /checkin/activities` non-empty) in the member section via `showWhen`; the API decides, no role names. Routes `/tickets`, `/ticket`, `/scan` belong to the `activities` module.
- **Fixed:** nginx `Permissions-Policy` was `camera=()`, which blocks the scanner in production; now `camera=(self)`.
- **Tests:** `apps/web/e2e/checkin.spec.ts`, 7/7 passed (ticket page 390+1280, activity-page ticket, nav visibility and 404 for a plain member, scanner at 390 with typed code/correction/repeat/invalid/by name/guests/undo, offline queue and replay, 1280 walk-in by name and undo, run-page counter link).
- **Not done:** real-camera check on a phone; Permissions-Policy for the dev Vite server/other ingress not checked; guest-counter deltas can double count when a request reached the server just before the connection dropped; the scanner bottom bar is not in the member bottom nav (reach it via the sidebar, the run page or `/scan`).

## Activity tab UI (2026-11-12)

association-scan item 1 (tab part) and daily-use item 3: the web UI on top of the tab backend from 2026-11-04. Plan: `docs/tab-ui.md`.

- **Settings:** "Activity tab (pay afterwards)" card on `/admin/settings/billing` (`billing-settings-page.tsx`): mode as four explained radio cards (OFF / MONTHLY / QUARTERLY / MANUAL), billing day (monthly/quarterly only), minimum per invoice (euro input, `parseMoney`), how collection works, and what switching off does.
- **Member:** shared `features/billing/components/open-tab-card.tsx` (new `billing` namespace, nl + en): items (date, guests, "after the activity" / credit), total, next billing date or "the board decides", the part billed then, below-minimum roll-over, direct debit vs pay link (+ mandate link). Full on `/payments`, compact on the dashboard (hidden when empty). Activity page price note says "goes on your tab" when the association uses one (`signup-price-note.tsx`, reads `GET /billing/tab/me`); the signup toast uses `onTab` from `createSignup`. `/profile/resign` gets a final-tab note (`resign-tab-note.tsx`). Tab invoices carry an "Activity tab" badge on `/payments`.
- **Treasurer:** `/admin/finance/tab` (nav "Activity tab", `payments:read`; preview, bill now and write-off need `payments:manage` via `<Can>`): totals, per member / per activity lists (`ResponsiveList`), member sheet (items + write-off with reason), activity sheet (debtors with ON_TAB / OPEN / PAID), bill-now card (include below minimum, send emails, dry-run preview with skip reasons, confirm dialog stating count, total and emails), live run progress, tab run history (`kind = 'TAB'`). "Activity tab" badge on tab runs in `/admin/finance/runs`, on the invoice list and the invoice sheet. Labels `chargeStatus.*` (incl. ON_TAB, INVOICED) and `chargeSource.*` (incl. TAB) in `admin-finance` and `billing`, nl + en.
- **Journal:** "Bookkeeping journal" card on `/admin/finance` (date range, at most a year, checked client-side too; fetched as a blob so a refused range shows a message).
- **Backend changes (minimal):** `InvoiceView.source` (optional, the invoice's own charge source, so a TAB invoice can be labelled). Expiry edge checked: tab invoices have no `tierId`, so `membership-expiry-service` never warned/expired over them; but a _partly paid_ tab or manual invoice made the job skip the member's dues entirely. Now only a partly paid dues invoice holds it off. Test added in `membership-expiry.integration.test.ts` (verified failing without the fix).
- **Tests:** `activity-tab.integration.test.ts` 16/16 pass (the unconfirmed 16th case included), `membership-expiry.integration.test.ts` 9/9. Playwright `apps/web/e2e/tab.spec.ts` 6/6 on `testalfa` (settings at 390 + 1280, paid signup -> `onTab`, member card on payments + dashboard at 390 + 1280, admin per-activity sheet, preview + bill now at 390, run history + journal download at 1280, member sees the TAB invoice; no horizontal scroll at 390). Web `tsc -b` and `vite build` pass.
- **Open:** `GET /billing/runs` has no `kind` filter (the tab page filters the latest 50 runs client-side); activity dates on tab items use the association timezone (`TabItemView` has no activity timezone); the admin member detail page does not show the member's tab (use the tab page); known edge from 2026-11-04 (voiding an invoice whose item was already credited on a later invoice) unchanged.

## Public ticketing (2026-11-12)

REQUIREMENTS.md association-scan item 2. Plan, data model, flows (hold expiry, webhook races), API, scanner result shape and open questions: `docs/public-ticketing.md`.

- **Model:** migration `20261112190000_public_ticketing` (applied with `db:deploy` on the env.sh DB): `ticket_types`, `ticket_orders` (tenant composite FKs, RLS via `apply-rls.ts`), `payments.ticket_order_id`. One order = one type x quantity = one QR for the party. The order is the receivable (buyers are not members, so no `Charge`); payments/refunds stay separate rows. Holds and sales add to `activities.registered_count` and `ticket_types.taken_count` under the activity row lock that `createSignup` also takes, so tickets and member signups share the capacity. Optional module `ticketing` (requires activities + onlinePayments, default off).
- **Core:** `ticket-service.ts` (offer, PoW-protected checkout reusing `signup-protection`, 15 min hold, Mollie payment without buyer data, order page, retry, `settleTicketPaymentInTx` called from `handlePaymentNotification`: PENDING->PAID, EXPIRED->revived if a seat is left else cancelled+refunded, CANCELLED or duplicate payment -> refunded after commit; board types CRUD/archive, sales, CSV, board refund; activity cancel -> `cancelTicketOrdersForActivity` (refunds paid buyers); purge), `ticket-jobs.ts` (`expire-ticket-holds` every minute, asks Mollie before releasing), `ticket-checkin.ts` (scan, adjust, undo). Version-2 tokens in `checkin-token.ts`; `scanCheckIn` accepts them (`ticket` block, new outcomes `TICKET_NOT_PAID`, `TICKET_CANCELLED`, totals include paid orders + `totals.tickets`). Emails `ticket.confirmed` (.ics attached) and `ticket.cancelled`, en + nl, editable. Journal: `TICKET_SALE` / `TICKET_CANCELLED` rows, ticket payments/refunds carry the order reference; fixed: fully refunded payments used to vanish from the `PAYMENT` rows. Worker `purge-ticket-buyers` (daily): name/email cleared 30 days after the activity, 7 days for unpaid orders, their emails redacted.
- **API:** `/api/tickets/...` (public offer/protection/checkout/order/pay; board under `/admin`), `PATCH|DELETE /api/checkin/activities/:id/ticket-orders/:orderId`. Permissions: types `activities:write`, sales/CSV `signups:read` (or `payments:read`), refund `payments:manage`; no new permission.
- **UI (en + nl):** checkout card on `/activities/:id` (390 px first, type radio cards, quantity stepper, honeypot + PoW worker, Mollie redirect), `/tickets/:orderToken` (polling return page, retry, QR via the check-in `TicketQr`, cancelled/refund states), ticket types editor below the form on `/admin/activities/:id/edit`, `/admin/activities/:id/tickets` sales page (sold/quota per type, revenue, refunds-needed banner, refund / retry / mark refunded, CSV), "Kaartverkoop" button on the run page. The scanner (check-in UI agent) already renders `ticket.holderFirstName` / `ticketTypeName` and has labels for the new outcomes.
- **Also fixed:** `tenantBaseUrl` dropped the dev port when the verified primary hostname is the canonical subdomain (`demo.localhost`), so every Mollie redirect in dev went to port 80.
- **Tests:** `packages/core/tests/public-ticketing.integration.test.ts` 14/14 (quota + capacity under concurrency with signups, Mollie pay + duplicate webhook, hold expiry by worker and lazily at checkout, late payment revived / refunded, activity cancel refunds incl. money arriving afterwards + journal rows, board refund + permission, members-only + per-member limit, free tickets + archive, protection, scan/undo/wrong activity/not paid/cancelled/forged, RLS + composite FK, purge). `modules.test.ts` updated for the new module. Playwright `apps/web/e2e/ticketing.spec.ts` 3/3 at 390 px against the fake Mollie (screenshots in `apps/web/e2e/.results/ticketing/`). `npm run openapi` regenerated: no change (public API untouched).
- **Open:** partial refunds, buyer waiting list, retention as a per-association setting, ticket buyers in the manual check-in search, ticket outbox events/webhooks, the scanner's adjust/undo buttons only work for signups (the ticket endpoints exist). `activity-tab.integration.test.ts`: all 16 tests pass but its `afterAll` tenant purge fails on a charges/invoices FK (not touched by this work).

## Expense claims / declaraties (2026-12-10)

Plan, decisions and deviations: `docs/expense-claims.md`; REQUIREMENTS.md "Expense claims (2026-12-10)".

- **Model:** migration `20261210120000_expense_claims`: `expense_categories`, `expense_claims`, `expense_claim_lines`, `payout_batches`, `payout_items` (tenant composite FKs, RLS via `apply-rls.ts`, amount CHECKs), `FilePurpose.RECEIPT`; system roles get `expenses:submit` (member) / `expenses:submit` + `expenses:manage` (board, treasurer). Optional module `expenses` (requires `invoicing`, default off). `purge.ts` deletes claims before files.
- **Core:** `expense-service.ts` (claims D<year>-NNNN, edit/withdraw/resubmit, approve/reject/return/mark-paid with own-claim guard and conditional status updates, categories, history from the audit log, `notifyExpenseClaimPaid`), `payout-service.ts` + `finance/pain001.ts` (pain.001.001.03, XSD-validated, byte-identical re-download), `bank-service.ts` matches outgoing CAMT lines by EndToEndId or batch ref and returned transfers, `journal-export.ts` rows `EXPENSE` / `EXPENSE_PAYOUT` + columns `category`, `ledger_code` at the end. Receipt access: uploader, claimant, `expenses:manage`. Emails `expense.*`, attention count `pendingExpenseClaims`.
- **Also changed:** billing settings can be edited with `payments:manage` (treasurer) as well as `settings:manage` (`requireAnyPermission` middleware); CSP `script-src` gains `'wasm-unsafe-eval'` for the receipt reader; `check-bundle.mjs` ignores the `settings-2` icon chunk (was a false positive at HEAD); journal BOM written as `﻿`.
- **UI:** member `features/expenses` (`/expenses`, `/expenses/new`, `/expenses/$id`, `/expenses/$id/edit`; receipt pre-fill with Tesseract.js / pdf.js, self-hosted via `vite/ocr-assets-plugin.ts`, lazy), admin `/admin/finance/expenses`, `/admin/finance/payouts`, `/admin/finance/expenses/categories`, admin overview card.
- **Tests:** vitest 63 files / 609 tests (expenses, payouts, pain001 XSD, transitions, receipt parser). Playwright `apps/web/e2e/expenses.spec.ts` 9/9 against the dev Docker stack (env overrides `E2E_WEB_PORT`, `E2E_API_URL`, `E2E_MAILPIT` in `e2e/helpers/env.ts`).
- **Open:** retention of claims when a member is deleted (follows invoices); unattached receipt files are not cleaned up; claims paid before the history change lack per-claim payout entries; English audit labels exist only for expense/payout actions.

## Production mode (2026-12-12)

Plan and decisions: `docs/production-mode.md`. Merged no longer means live: every module and feature has a maturity level (`stable` / `beta` / `experimental`).

- **Contracts:** `release.ts` (`Maturity`, `Release`, `isAvailable`), `maturity` required on every `ModuleDef`, new `features.ts` (`importCongressus`, `importConscribo`, `receiptReader`, `pwaInstall`, `privacyMode` beta; `publicDemo` experimental; `FEATURE_ROUTES` for `/demo` and `/settings/privacy`), release-aware `resolveModules(stored, release)` with the hidden-prerequisite cascade (`isModuleAvailable`), `resolveFeatures`, `EVENT_MODULES`. Classification as proposed in the plan.
- **Core/API:** env `PRODUCTION_MODE` (defaults to true with `NODE_ENV=production`), migration `20261212180000_tenant_beta_keys` (`tenants.beta_keys`), release applied once in `toContext` (tenant cache keyed per production mode, invalidated on beta changes), `assertFeature`, route guard also refuses feature routes (404 `feature_disabled`), bootstrap and `GET /settings/modules` leave hidden keys out, `PUT /settings/modules` merges into the stored set (hidden keys kept, switching one on is 409 `module_unavailable`), import presets, email templates (`TEMPLATE_MODULES`) and webhook events filtered (no fan-out at all while `publicApi` is hidden), every maintenance job annotated gated/always (retention keeps running). Startup log line on API and worker.
- **SPA:** `useFeature` / `<Feature>`, bootstrap keys missing = off, route map moved to `app/route-modules.ts` with fixes (`/scan`, `/tickets`, `/ticket` -> checkin, `/tickets/:orderToken` and `/admin/activities/:id/tickets` -> ticketing, `/admin/finance/tab` -> tab), modules page lists only available modules, webhooks page offers only available events, install menu item, privacy card, receipt OCR and the demo entry gated. Also fixed the command palette (it crashed on open: `CommandDialog` lacked the cmdk `Command` wrapper; items used `onClick`, which cmdk ignores).
- **Operator:** `npm run tenant:beta -- <slug> add|remove <key...> | list` (audit `tenant.beta_changed`), `npm run release:surface`.
- **Tests:** `packages/contracts/tests/release.test.ts` (truth table, cascade, surface snapshot), `apps/api/tests/production-mode.integration.test.ts` (9 cases), production-mode block in `e2e/smoke.spec.ts` (run with `E2E_PRODUCTION_MODE=1` against an API with `PRODUCTION_MODE=true`).
- **Open:** offline caching (service worker) is not gated by `pwaInstall`, only the visible install entry points; a privacy mode already switched on stays enforced when the card is hidden; system emails of hidden modules are not blocked at send time (their triggers sit behind the module).

## Money ledger fixes (2026-12-12)

From a review of the money features (REQUIREMENTS.md "Study association finance (2026-12-12)" lists the product gaps it found: academic-year billing, invoicing companies, VAT).

- **Model:** migration `20261212200000_finance_ledger_fixes`: `credit_notes` (C<year>-NNNN, counter `credit:<year>`), `invoices.credited_cents`, `payments.reversed_at` and `payments.bank_line_id`, `payout_items.paid_at` / `returned_at`, `refunds.released_allocations`, `bank_lines.in_journal`, `billing_settings.ledger_codes`. Removed the unused Mollie mandate model (`payment_mandates`, `MandateStatus`, `payments.mandate_id`, `memberships.provider_subscription_id`). Backfill: chargeback dates, payout paid dates, bank-line links, and a numbered credit note for every invoice that was already credited.
- **Credit notes:** `creditInvoice(ctx, id, { amountCents?, reason? })` credits all or part of an invoice; the invoice never changes, the charge owes what is left. Still owed everywhere = total - credited - paid (`finance/invoice-amounts.ts`). Crediting a paid invoice no longer marks its charge REFUNDED: the money shows as `overpaidCents` until refunded. PDF lists the credit notes.
- **Refunds:** a refund takes money back off the charges it settled (unallocated money first, then the overpaid part of credited charges, then the rest, which reopens the invoice). A failed or cancelled Mollie refund gives it back.
- **Journal:** append-only. New rows `PAYMENT_REVERSED`, `EXPENSE_PAYOUT_RETURNED`, `BANK` (unmatched lines, and ignored lines the treasurer marks as other income or cost); credit notes come from their own table; chargebacks and returned payouts no longer remove earlier rows. INVOICE / CREDIT_NOTE / VOID / TICKET rows carry the income category (DUES, ACTIVITIES, TICKETS, OTHER) and its ledger code from the billing settings.
- **UI:** credit dialog with an amount, credit notes and "to refund" on the invoice sheet, ledger accounts card in billing settings, ignore dialog on the bank page that asks whether the line is already booked elsewhere.
- **Tests:** vitest 68 files / 656 tests (new: `invoice-amounts.test.ts`; credit notes, refunds, chargeback and bank rows in `finance.integration.test.ts`; payout return rows in `payouts.integration.test.ts`). Playwright not re-run for these changes.
- **Not changed:** `ChargeStatus` still mixes tab states (`ON_TAB`, `INVOICED`) with payment states; splitting it touches every finance query for little gain. Mollie chargebacks are still not detected (the webhook only sees payment status; chargebacks are a separate Mollie resource). There is no separate credit-note PDF yet; the credit notes appear on the invoice PDF.

## Root domain at run time (2026-12-14)

The SPA no longer bakes in `VITE_ROOT_DOMAIN`; one web image runs on any domain.

- **API:** `GET /api/tenant/bootstrap` on the root domain (or `www.`) answers `{ kind: 'platform', rootDomain }`, mounted before tenant resolution (`platformBootstrap()` in `tenant.routes.ts`, `isPlatformHostname()` in core). The association bootstrap gained `kind: 'association'` and `rootDomain`. Contracts: `PlatformBootstrap`, `HostBootstrap`.
- **SPA:** `<HostGate>` (`app/tenant.tsx`) makes the one bootstrap request, stores the root domain in `lib/platform.ts` and renders the platform app or, on an association host, seeds `bootstrapQuery` with the same response (still one request in a production build; the dev server shows two because of StrictMode, as before).
- **Removed:** the `VITE_ROOT_DOMAIN` build arg (web Dockerfile, compose files, CI). Upgrade order: API before web.
- **Tests:** `apps/api/tests/platform-bootstrap.integration.test.ts`; checked in Chromium against a dev API: root host shows the landing page and `/start` shows `<slug>.localhost`, `demo.localhost` the association, an unknown host the "can't find this association" page.
