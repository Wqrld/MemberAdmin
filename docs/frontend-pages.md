# Frontend page inventory

Part 1 of the frontend plan (`plan.md`): every screen the SPA needs, grouped by
persona, each with what it shows, its primary actions, the permission that gates
it, and the endpoints it calls.

Companion documents: [architecture](./frontend-architecture.md),
[component shortlist](./frontend-components.md),
[build order](./frontend-build-order.md),
[gaps and decisions](./frontend-open-questions.md).

Every page here works down to 360px — mobile is a first-class constraint, not a
degradation. The pages where that shapes the design rather than just the layout
are called out individually.

Two rules this inventory follows:

- **Nav and guards are keyed on `PERMISSIONS`, never on a role name.** Every
  admin route below names the exact permission string from
  `packages/contracts/src/permissions.ts`. A treasurer sees §6 and part of §4; a
  trainer sees §5 and part of §4; a custom role sees whatever intersection its
  permission set produces.
- **Every page maps to routes that exist today.** Where a screen the requirements
  ask for has no endpoint behind it, it is listed anyway and marked
  **⚠ BLOCKED** with what is missing. Those are collected in
  [`docs/frontend-open-questions.md`](./frontend-open-questions.md) — they are
  flags for you, not things to work around client-side.

Path prefix conventions: `/api/...` is the tenant-scoped API on the association's
own hostname; `/provisioning` and `/webhooks` sit outside it.

---

## 0. Shell & system screens

These are not "pages" a user navigates to on purpose, but they need designing
once and reusing everywhere.

### Bootstrap gate (renders before any route)

Blocks first paint on `GET /api/tenant/bootstrap`, applies the association's
colours, logo, favicon and locale as CSS variables, then renders the router. A
branded skeleton (neutral tokens, no flash of the wrong blue) covers the ~50ms
fetch; the response is `Cache-Control: public, max-age=60` so warm loads are
instant.

### Unknown association

Terminal state when bootstrap 404s — the hostname is not a tenant. Explains that
this address doesn't belong to an association and links to the platform root
domain. Deliberately unbranded, because there is no branding to apply.

### 403 / not permitted

Shown when a route's permission guard fails, or when the API returns
`forbidden`. Names the permission that would be needed in plain language ("you
need permission to manage payments") and offers a link back to the last page the
user could see rather than dumping them at the root.

### 404 and error boundary

Standard not-found, plus a route-level error boundary that shows the API error
`code`, `message` and `requestId` from `apiErrorSchema` with a retry button.
`requestId` is displayed in small print — it is the only thing that makes a
board member's bug report actionable.

---

## 1. Anonymous visitor (association subdomain, no session)

### `/` — Association landing page

**Gate:** none · **Endpoints:** `GET /api/tenant/bootstrap`, `GET /api/activities`

The association's public face: banner, logo, `welcomeText`, sponsor slots in
their configured `header`/`sidebar`/`footer` placements, and the next handful of
public activities. Primary actions are "become a member" (→ `/join`) and "sign
in". This is the page an association will judge the whole product by, so it gets
the most design attention of anything in §1.

### `/activities` — Public agenda

**Gate:** none · **Endpoints:** `GET /api/activities?from&to&category&cursor`

List and month view of activities an anonymous caller may see — the service's
visibility filter returns only `PUBLISHED` + `PUBLIC` ones, so no client-side
filtering is needed or trusted. Filters on date range and `category`; infinite
scroll on `nextCursor`. Each row links to detail; signing up prompts login.

### `/activities/:id` — Public activity detail

**Gate:** none · **Endpoints:** `GET /api/activities/:id`

Title, description, when/where (formatted in the activity's own `timezone`, not
the browser's), capacity and remaining spots, price if `requiresPayment`. The
only action is "sign in to sign up", which routes through `/login` with a
`redirectTo` back here so the signup completes in one hop after the magic link.

### `/join` — Membership signup form

**Gate:** none · **Endpoints:** `POST /api/members/signup`, tiers from
`bootstrap.signupTiers`

The public application form: `memberSignupSchema` fields (name, email, phone,
date of birth, student number, institution, motivation, accept terms) plus a
tier picker rendered as cards from `signupTiers` with price and billing interval.
Validation reuses the contract schema directly, so the client rejects exactly
what the server would. **⚠ Partially blocked:** custom fields marked
`onSignupForm` cannot be rendered — the bootstrap payload doesn't include custom
field definitions and `GET /api/custom-fields` requires `settings:manage`.

### `/join/submitted` — Application received

**Gate:** none · **Endpoints:** none (state from the signup response)

Confirmation screen that branches on `bootstrap.requiresApproval`: either "the
board will review your application, you'll get an email" or "you're in — check
your email for a sign-in link". If the chosen tier has a price, it explains that
the first charge appears under Payments after approval.

---

## 2. Authentication

All five are unbranded-shell pages (logo + card) that work on a phone, because
half of these arrive from an email client.

### `/login` — Sign in

**Gate:** none · **Endpoints:** `POST /api/auth/login/link`,
`POST /api/auth/login/password`

Email field with a primary "email me a sign-in link" action, and a password tab
shown only when `bootstrap.features.passwordLogin` is true. The magic-link path
always shows the same "check your inbox" state regardless of whether the address
exists (the API always 202s), and passes `redirectTo` so a deep link survives the
round trip. Links to `/forgot-password`.

### `/auth/callback` — Magic-link redemption

**Gate:** none · **Endpoints:** `POST /api/auth/login/token`

Invisible page: reads `?token` from the URL, redeems it, and forwards to the
server-supplied `redirectTo` (falling back to `/dashboard`). Handles the three
failure modes explicitly — expired, already used, wrong association — each with a
"send me a new link" action rather than a generic error.

### `/login/mfa` — Second factor

**Gate:** half-open session (`mfaEnabled && !mfaSatisfied`) ·
**Endpoints:** `POST /api/auth/mfa/verify`, `POST /api/auth/mfa/recovery`

Where the session lands when the API answers `mfa_required`. Six-digit OTP input
with auto-submit on the sixth character, plus a "use a recovery code" toggle. The
router must treat a half-open session as *not* authenticated for every other
route while still allowing logout.

### `/forgot-password` — Request a reset

**Gate:** none · **Endpoints:** `POST /api/auth/password-reset/request`

Single email field; always resolves to the same "if that address is known, a
link is on its way" state. Rate-limit rejections (429) are surfaced as "try again
in a few minutes", not as a validation error on the field.

### `/reset-password` — Set a new password

**Gate:** none (token in URL) · **Endpoints:**
`POST /api/auth/password-reset/redeem`

New-password field with the contract's 12-character minimum and a strength hint,
confirming the token before showing the form where possible. On success it
explains that other devices were signed out and routes to `/login`.

---

## 3. Member self-service (any authenticated member)

Nav for this section is always visible to a signed-in member; nothing here needs
a permission.

### `/dashboard` — Member home

**Gate:** session · **Endpoints:** `GET /api/activities?mine=true&from=now`,
`GET /api/billing/charges/me`, `GET /api/auth/me`

The one screen a member actually visits: their next few activities with waitlist
position where relevant, an "amount due" card listing open charges with a pay
button, and a nudge if their profile is incomplete. Actions are inline — cancel a
signup, answer an availability question, start a payment — so the common cases
never require a second page.

### `/agenda` — Activities

**Gate:** session · **Endpoints:** `GET /api/activities?from&to&category&mine`

The member-visible agenda (list + month toggle), which now includes `MEMBERS`
and any `RESTRICTED` activities their groups/committees/roles qualify for. A
"only mine" switch maps to `mine=true`. Signing up and cancelling happen inline
from the row; the detail page is for the full description.

### `/activities/:id` — Activity detail (member view)

**Gate:** session · **Endpoints:** `GET /api/activities/:id`,
`POST /api/activities/:id/signups`, `DELETE /api/activities/:id/signups/me`,
`PUT /api/activities/:id/availability`

Same layout as the public detail plus the member's own state: registered,
waitlisted at position *n*, or cancelled. Actions are sign up (with `guestCount`
and a comment when the activity allows it), cancel — disabled with an explanation
past `cancellationDeadline` — and the yes/no/maybe availability control when
`collectAvailability` is set. Paid activities say plainly that signing up creates
a charge.

### `/payments` — My payments

**Gate:** session · **Endpoints:** `GET /api/billing/charges/me`,
`POST /api/billing/checkout`

Open charges with description, amount, due date and an overdue marker; several
can be selected and paid in one checkout, which is exactly what
`startCheckoutSchema.chargeIds` is for. `returnPath` points back at
`/payments/return`, and `saveMandate` is offered as a plain-language "remember my
details for next year's fee" checkbox. **Phase 2:** a history tab answering "what
have I already paid?" — `listOpenCharges` returns open charges only, so this
needs gap #2 (`GET /api/billing/payments`), which is the first backend item
scheduled after MVP.

### `/payments/return` — Back from the payment provider

**Gate:** session · **Endpoints:** `GET /api/billing/charges/me` (polled)

Landing page after Mollie redirects back. Because settlement arrives by webhook,
this page polls charges for a few seconds and shows paid / still processing /
failed, with a retry that starts a fresh checkout. It must never claim success
from the redirect alone.

### `/profile` — My details

**Gate:** session · **Endpoints:** `GET /api/members/me`, `PATCH /api/members/me`

Self-service edit of everything in `memberSelfEditableSchema`: names and
pronouns, contact details, address, student number and institution, emergency
contact, photo consent, locale. Grouped into three cards (identity, contact,
association) rather than one 20-field wall, saving per card. **⚠ Partially
blocked:** custom fields marked `memberEditable` can't be rendered (definitions
are `settings:manage`-only), and although `MEMBER_PHOTO` uploads are allowed for
any member, no member field references the uploaded file — `MemberSummary.photoUrl`
is in the contract but nothing produces it.

### `/profile/security` — Security

**Gate:** session · **Endpoints:** `POST /api/auth/password`,
`POST /api/auth/mfa/enroll`, `POST /api/auth/mfa/confirm`, `DELETE /api/auth/mfa`

Set or change a password (warning up front that it signs out other devices,
because the API revokes all sessions), and enrol in TOTP: QR code from
`otpauthUrl`, manual base32 fallback, then a confirm step, then a
download/print-once list of recovery codes. Disabling 2FA is a destructive
confirm. **⚠ Blocked:** "sign out other devices" / active session list —
`sessionSchema` exists in contracts and `revokeSession` exists in core, but
there is no route listing a member's own sessions.

### `/profile/notifications` — Email preferences

**Gate:** session · **Endpoints:** `GET /api/me/notifications`,
`PUT /api/me/notifications`

Four switches — newsletters, activity reminders, payment reminders, waitlist
alerts — saved optimistically with a toast. Worth a sentence per switch
explaining what actually stops arriving, since "newsletters off" and "payment
reminders off" have very different consequences.

### `/profile/calendar` — Calendar subscription

**Gate:** session · **Endpoints:** `GET /api/calendar/links`, `POST /api/calendar/links/:scope/reset`

Every member has two fixed ICS links, created on first visit and always shown with
copy-to-clipboard: `mine` (their signups) and `all` (every published activity),
plus per-client instructions for Google/Apple/Outlook. "Nieuwe link" replaces one
link's token; the old URL stops working. No labels, no list: the token is stored
hashed (feed lookup) and encrypted (so the page can show it again).

### `/committees` and `/committees/:id` — Committees (member view)

**Gate:** `committees:read` (the seeded member role has it) ·
**Endpoints:** `GET /api/committees`, `GET /api/committees/:id`

Directory of committees with description and contact email, and a detail page
listing members with their committee role (chair/secretary/treasurer/member).
Read-only here; the same data is editable in §7 for anyone with
`committees:write`.

---

## 4. Admin — members

Everything from here down lives under `/admin` and renders in the admin shell:
persistent sidebar, breadcrumb, and a `⌘K` command palette. The sidebar is built
from the permission list in `GET /api/auth/me`, so a treasurer's sidebar and a
trainer's sidebar are genuinely different, not the same list with dead links.

### `/admin` — Admin overview

**Gate:** any admin-ish permission · **Endpoints:** small `limit=5` calls to
`GET /api/members?status=PENDING_APPROVAL`, `GET /api/members?overdue=true`,
`GET /api/activities?status=DRAFT`, `GET /api/audit`

A permission-filtered grid of "what needs me": applications waiting for a
decision, members with overdue charges, unpublished activities whose start date
is near, and the last few audit entries. Each card is a link into the list it
summarises; cards the user lacks permission for are absent, not greyed out.

### `/admin/members` — Member list

**Gate:** `members:read` · **Endpoints:** `GET /api/members`,
`GET /api/groups`, `GET /api/committees`, `POST /api/exports`

The workhorse table: search across name/email/student number, status filter
(multi-select over the seven `MemberStatus` values), group and committee
filters, an "overdue" toggle, sortable on last name / created / status, cursor
pagination. Actions are open detail, and "export CSV" which creates an export job
and links to §4.4. **⚠ Partially blocked:** no admin-side "add member" endpoint —
`POST /api/members/signup` is the public form and always produces an application,
so a board adding someone by hand goes through the same flow.

### `/admin/members/:id` — Member detail

**Gate:** `members:read`; edits `members:write`; erasure `members:delete` ·
**Endpoints:** `GET /api/members/:id`, `PATCH /api/members/:id`,
`DELETE /api/members/:id`, `GET /api/members/:id/verifications`,
`POST /api/members/:id/verifications`, `GET /api/audit?entityId=`

Tabbed record: profile (all admin-editable fields plus status and internal
notes), membership & finance, activity signups, student verification history with
a "re-run check" action, and this member's audit trail. Status changes go through
a dedicated control that only offers transitions the state machine allows, and
"anonymise" is a typed-confirmation destructive action that explains financial
records are retained. **⚠ Partially blocked:** `getMember` returns only base
member columns — no `roleIds`, `groupIds`, `internalNotes`, `customFields`,
memberships or photo — yet `memberAdminEditableSchema` accepts all of them, so
the form cannot prefill the very fields it can write.

### `/admin/members/approvals` — Application queue

**Gate:** `members:approve` · **Endpoints:**
`GET /api/members?status=PENDING_APPROVAL`, `GET /api/members/:id/verifications`,
`POST /api/members/:id/verifications`, `POST /api/members/:id/decision`

A focused review queue rather than a filtered table: one applicant at a time with
their motivation, requested tier, and student-verification result, with
approve/reject as the two primary buttons and keyboard shortcuts for both.
Approving optionally sets the tier (which starts the membership and opens the
first charge); rejecting takes a reason that goes into the email.

### `/admin/exports` — CSV exports

**Gate:** `members:export` · **Endpoints:** `GET /api/exports`,
`POST /api/exports`, `GET /api/exports/:id`

List of export jobs with kind, status, row count and a signed download link once
`COMPLETED`, polling the ones still running. New exports (`MEMBERS`, `CHARGES`,
`SIGNUPS`) can be started here as well as from the list pages. **⚠ Flag:**
`createExport` gates per kind (e.g. `signups:read` for a signups export) but
`listExports`/`getExport` both require `members:export`, so a trainer can start
an export they can never see or download.

---

## 5. Admin — activities

### `/admin/activities` — Activity management

**Gate:** `activities:read` · **Endpoints:** `GET /api/activities` (with
`status`, `committeeId`, `category`, `from`/`to`)

All activities including drafts and cancelled ones, as a table or a month
calendar — trainers think in weeks, so the calendar view is not decoration.
Shows registered/capacity and waitlist count per row with a capacity bar. Create
buttons (single, series) appear only with `activities:write`.

### `/admin/activities/new` · `/admin/activities/:id/edit` — Activity form

**Gate:** `activities:write` · **Endpoints:** `POST /api/activities`,
`PATCH /api/activities/:id`, plus `GET /api/groups`, `GET /api/committees`,
`GET /api/roles` for the audience picker

One form covering `activityBaseSchema`: what/when/where with an explicit
timezone, capacity and waitlist, signup window and cancellation deadline, price
and `requiresPayment`, visibility, availability collection, organising committee.
The contract's `superRefine` invariants are reused verbatim, so "end before
start", "paid without a price" and "restricted without an audience" fail the same
way client- and server-side. Audience selection only appears for `RESTRICTED`.

### `/admin/activities/series/new` — Recurring series

**Gate:** `activities:write` · **Endpoints:** `POST /api/activities/series`

The activity form plus a recurrence builder that composes an RFC 5545 `RRULE`
(frequency, interval, weekdays, until date) with a live preview of the first
~10 generated occurrences and a total count — nobody should have to imagine what
`FREQ=WEEKLY;BYDAY=TU,TH` produces. Duration is entered in minutes rather than an
end time, matching `createActivitySeriesSchema`. **⚠ Blocked:** bulk scheduling
of arbitrary dates (`bulkCreateActivitiesSchema`) has a contract but no route,
so "these six Saturdays" must be entered as six activities.

### `/admin/activities/:id` — Run an activity

**Gate:** `signups:read`; mutations `signups:manage`; publish
`activities:publish` · **Endpoints:** `GET /api/activities/:id`,
`GET /api/activities/:id/signups`, `POST /api/activities/:id/signups`,
`DELETE /api/activities/:id/signups/:memberId`,
`POST /api/activities/:id/attendance`, `POST /api/activities/:id/publish`,
`POST /api/activities/:id/cancel`

The trainer's page at the event itself: participant list split into registered
and waitlisted (in position order), availability responses, add-a-member search,
remove a signup, and an attendance mode with big touch targets that batches
present/absent into one `POST /attendance`. Publish and cancel live here too —
cancel takes a reason and a `notifyParticipants` toggle, and states how many
people will be emailed before confirming. **This page must be designed
mobile-first**; it is the only admin screen used standing up in a sports hall.

---

## 6. Admin — finance

This is the thinnest area against the current API, and the gap is structural
rather than cosmetic: `chargeListQuerySchema`, `paymentListQuerySchema` and
`createChargeSchema` all exist in `packages/contracts/src/billing.ts`, but no
service or route implements them. Everything below is scoped accordingly.

### `/admin/finance` — Finance overview

**Gate:** `payments:read` · **Endpoints:** `GET /api/members?overdue=true`

What is buildable today: a list of members with at least one overdue charge, with
a link into each member's record, plus shortcuts to record a manual payment and
to export charges. **⚠ Blocked:** totals (outstanding, collected this period),
recent payments, and any figure that needs to aggregate charges across members —
there is no endpoint that lists charges or payments tenant-wide.

### `/admin/finance/charges` — Charges

**Gate:** `payments:read` · **⚠ BLOCKED**

The treasurer's core screen — all charges with status, member, amount, due date,
filters for `overdueOnly` and status, and the ability to raise an ad-hoc charge —
has no data source. Needs `GET /api/billing/charges` and
`POST /api/billing/charges`, both of which already have contracts.

### `/admin/finance/payments` — Payments

**Gate:** `payments:read` · **Endpoints:**
`POST /api/billing/payments/manual`, `POST /api/billing/payments/:id/refund`
(both `payments:manage`)

Recording a bank transfer or cash payment is possible: pick the member, pick the
charges it settles, enter amount/method/date/note. Refunding is possible if you
already hold the payment id. **⚠ Blocked:** the list itself, and the charge
picker inside the manual-payment dialog — there is no way to fetch another
member's open charges (`GET /api/billing/charges/me` is self-only).

### `/admin/finance/tiers` — Membership tiers

**Gate:** `memberships:manage` · **Endpoints:** `GET /api/tiers`,
`POST /api/tiers`, `PATCH /api/tiers/:id`, `DELETE /api/tiers/:id`

CRUD over membership tiers: name, description, price and currency, billing
interval, whether it is self-serve on the signup form, whether it needs approval
or student verification, which group it grants, and display order (drag to
reorder writes `position`). Deleting archives rather than removes. **⚠ Blocked:**
assigning or renewing a member's tier after approval — `startMembership` exists in
core but has no route, so a tier can only ever be set at the approval decision.

---

## 7. Admin — organisation structure

Five small CRUD screens that share one layout: a list on the left, a
sheet/dialog editor on the right. Deliberately boring and deliberately included —
these are where an association actually configures itself.

### `/admin/committees` · `/admin/committees/:id`

**Gate:** read `committees:read`, write `committees:write` · **Endpoints:**
`GET|POST /api/committees`, `GET|PATCH|DELETE /api/committees/:id`,
`POST /api/committees/:id/members`,
`DELETE /api/committees/:id/members/:memberId`

List of committees (with an "include archived" toggle) and a detail page where
members are added with a committee role and removed. Name, slug, description and
contact email are editable; delete archives. Committees also feed the activity
audience picker and campaign audience builder, which is worth surfacing in the
copy.

### `/admin/groups` — Groups & tags

**Gate:** read `members:read`, write `groups:write` · **Endpoints:**
`GET /api/groups`, `POST /api/groups`, `PATCH /api/groups/:id`,
`DELETE /api/groups/:id`

Manage the `GROUP`/`TAG` vocabulary an association filters members by ("active
member", "sport level A"), each with a name, kind and colour that renders as the
badge used in the member table. Kind is explained inline, since group-vs-tag is
this system's distinction, not a universal one.

### `/admin/roles` — Roles & permissions

**Gate:** `roles:manage` · **Endpoints:** `GET /api/roles`, `POST /api/roles`,
`PATCH /api/roles/:id`, `DELETE /api/roles/:id`

The permission matrix: a role list, and an editor with all 21 permissions grouped
by domain (members, structure, activities, finance, communication, platform),
each with a one-line description of what it actually unlocks. System roles show
their permissions but cannot be deleted; one role is flagged `isDefault` for new
signups. This screen is the reason the whole app is permission-gated rather than
role-gated, so it needs to explain itself well.

### `/admin/custom-fields` — Custom fields

**Gate:** `settings:manage` · **Endpoints:** `GET /api/custom-fields`,
`POST /api/custom-fields`, `PATCH /api/custom-fields/:id`,
`DELETE /api/custom-fields/:id`

Define the extra member fields every association eventually needs: key (snake
case, immutable after creation in practice), label, type, options for
select types, required, whether it appears on the public signup form, whether
members may edit it, and order. A live preview of the rendered input removes the
guesswork. **⚠ See §1 and §3:** definitions are only readable with
`settings:manage`, so nothing else can currently render these fields.

### `/admin/sponsors` — Sponsors

**Gate:** `settings:manage` · **Endpoints:** `GET /api/sponsors`,
`POST /api/sponsors`, `PATCH /api/sponsors/:id`, `DELETE /api/sponsors/:id`,
`POST /api/files?purpose=SPONSOR&isPublic=true`

Sponsor slots with image upload, target URL, placement (header/sidebar/footer),
weight for rotation order, and an optional start/end window for a contract
period. Preview shows each sponsor in its actual placement against the current
branding, because a logo that looks fine on white may vanish on the association's
primary colour.

---

## 8. Admin — communication

### `/admin/campaigns` — Campaigns

**Gate:** `communications:send` · **Endpoints:** `GET /api/campaigns`

List of newsletters and announcements with status (draft, scheduled, sending,
sent, failed), recipient count and send time. Actions are new campaign, edit a
draft, and open a sent one.

### `/admin/campaigns/new` · `/admin/campaigns/:id/edit` — Compose

**Gate:** `communications:send` · **Endpoints:** `POST /api/campaigns`,
`PATCH /api/campaigns/:id`, `POST /api/campaigns/preview`,
`POST /api/campaigns/:id/send`, `POST /api/campaigns/:id/schedule`,
`POST /api/files?purpose=EMAIL_ATTACHMENT`

Subject, WYSIWYG body (with a plain-text alternative), attachments, and an
audience builder combining member statuses, groups and committees — with an
explicit note that an explicit `memberIds` list overrides every other filter.
"Preview" calls the preview endpoint and shows the exact recipient count plus
masked sample addresses before anything is sent; send and schedule are both
confirm-first, since neither can be undone. **⚠ Blocked:** there is no
`GET /api/campaigns/:id` and `CampaignView` carries no body, so a saved draft
cannot be reopened in the editor.

### `/admin/campaigns/:id` — Campaign detail

**Gate:** `communications:send` · **Endpoints:** `GET /api/campaigns` (filtered)

Read-only summary of a sent campaign: subject, status, recipient count, scheduled
and sent timestamps. Per-recipient delivery state exists in `email_messages` in
the schema but is not exposed, so this page stays a summary for now.

---

## 9. Admin — settings, integrations, audit

### `/admin/settings` — Association settings

**Gate:** `settings:manage` · **Endpoints:** `PATCH /api/settings`, current
values from `GET /api/tenant/bootstrap`

Name, legal name, contact email, timezone, locale, and the `requiresApproval`
switch that decides whether signups queue for the board. **⚠ Partially blocked:**
there is no `GET /api/settings`, and bootstrap omits `legalName` and
`contactEmail`, so those two fields cannot be prefilled with their current
values.

### `/admin/settings/branding` — Branding

**Gate:** `settings:manage` · **Endpoints:** `PATCH /api/settings/branding`,
`POST /api/files?purpose=LOGO|BANNER&isPublic=true`

The customisation surface the requirements treat as a hard requirement: primary,
secondary and accent colour pickers, logo, banner and favicon upload, and
`welcomeText`. Changes apply live to a side-by-side preview of the landing page
and the admin shell, with a contrast check that warns when a chosen colour fails
WCAG against the surfaces it will be used on. **⚠ Flag:** `faviconUrl` is
hard-coded `null` in `getTenantBootstrap` despite `faviconFileId` existing on the
branding schema, so an uploaded favicon never reaches the SPA.

### `/admin/settings/domains` — Custom domain

**Gate:** `settings:manage` · **⚠ BLOCKED**

Phase 2 asks for custom domains and `addCustomDomainSchema` exists in
`contracts/tenant.ts`, but no route mounts it and there is no verification-status
field to display. Needs endpoints before it can be designed.

### `/admin/settings/api-keys` — API keys

**Gate:** `apikeys:manage` · **Endpoints:** `GET /api/api-keys`,
`POST /api/api-keys`, `DELETE /api/api-keys/:id`

Keys for the public `/api/v1` API: name, prefix, scopes, rate limit, expiry, last
used, revoked state, with an "include revoked" toggle. Creation is a two-step
dialog — scopes are picked from `API_KEY_SCOPES` only (narrower than roles, and
the UI should say why) — and the raw key is shown exactly once behind a
copy-to-clipboard with an explicit "this will not be shown again" warning.

### `/admin/settings/webhooks` — Webhook endpoints

**Gate:** `webhooks:manage` · **Endpoints:** `GET /api/webhooks`,
`POST /api/webhooks`, `PATCH /api/webhooks/:id`, `DELETE /api/webhooks/:id`

Endpoint URLs with a multi-select of event types from `EVENT_TYPES`, an active
toggle, and health signals (`failureStreak`, `disabledAt`) shown as a warning
badge rather than buried in a column. The signing secret is revealed once on
creation, alongside a copyable HMAC-SHA256 verification snippet. **⚠ Blocked:**
delivery history — `WebhookDelivery` rows exist in the schema but no route reads
them, so "why did my endpoint stop receiving events?" is unanswerable in the UI.

### `/admin/audit` — Audit log

**Gate:** `audit:read` · **Endpoints:** `GET /api/audit`

Append-only trail with filters for action, entity type, entity id, actor and date
range, sorted newest first, cursor-paginated. Expanding a row shows a
before/after field diff rendered from the `before`/`after` JSON rather than raw
blobs. Actor, action and entity are each clickable to re-filter, which is what
makes this usable during an actual investigation.

---

## 10. Root domain (not the association subdomain)

### `/` and `/start` — Self-service association creation

**Gate:** none · **Endpoints:** `GET /provisioning/slug-availability`,
`POST /provisioning`

A two-step form: association name and desired subdomain with live availability
checking (debounced against the slug endpoint, showing
`slug.yourdomain.com` as you type), then contact and first board member details.
On success it explains that a sign-in link has been emailed to the owner and
links to the new subdomain. This lives in **this** SPA: the bundle boots in
"platform mode" when the hostname is the root domain — no tenant, no bootstrap,
neutral theme — and in tenant mode everywhere else.

---

## 11. MVP additions for adoption (2026-11-02)

New pages from the adoption scope and the API surface in `REQUIREMENTS.md`.
Existing pages that gain scope are listed under **Extended pages** below rather
than rewritten above. Gap numbers refer to section A2 of
[gaps and decisions](./frontend-open-questions.md).

### `/join/:form` — Sign-up form per membership type

**Gate:** public · **⚠ BLOCKED** on #28, #29

One hosted form per membership type with its custom questions and consent
checkboxes, and an optional payment step: sign a SEPA mandate first (#33),
iDEAL once Mollie is live (#35). The same form renders inside the embed snippet,
so it must look right at narrow widths inside someone else's site. `/join` stays
as the picker when there is more than one form.

### `/admin/settings/signup-forms` — Sign-up forms

**Gate:** `settings:manage` · **⚠ BLOCKED** on #28

List and edit forms: membership type, questions, consents, payment step,
approval needed. Each form shows its shareable link and a copy-able embed
snippet, with a live preview of the embed.

### `/admin/members/import` — Import

**Gate:** `members:write` · **⚠ BLOCKED** on #17, #20, #21

A four-step flow: upload (CSV, XLSX, or a Congressus/Conscribo export, which
pre-fills the mapping), map columns to fields, review validation results (IBAN,
postcode, email, duplicates against existing members) as a dry run, then commit
as a job. Errors are fixable or skippable per row, and nothing is written before
the commit.

### `/admin/members/trash` — Trash

**Gate:** `members:delete` · **⚠ BLOCKED** on #26

Deleted members with who deleted them and when, and a restore action. Copy
makes clear this is different from anonymisation, which cannot be undone.

### `/profile/consent` — Consent preferences

**Gate:** authenticated · **⚠ BLOCKED** on #29

Every consent the member has given, when and through which form, each
withdrawable. Newsletter consent here and the switch on `/profile/notifications`
must be the same setting.

### `/profile/mandate` — Direct debit mandate

**Gate:** authenticated · **⚠ BLOCKED** on #21, #33

Sign a SEPA mandate online (IBAN, account holder, explicit agreement text with
the association's creditor ID), view the active mandate, revoke it.

### `/profile/resign` — Resign membership

**Gate:** authenticated · **⚠ BLOCKED** on #30

Choose an end date and an optional reason, and submit a request. The page then
shows the pending request until the board confirms it. Open invoices are shown
here, because resigning doesn't cancel them.

### `/admin/finance/dues` — Dues rules

**Gate:** `memberships:manage` · **⚠ BLOCKED** on #31

Per membership type: amount, period, age-based discounts with their reference
date. A worked example ("a 17-year-old on 1 September pays €…") under each rule.

### `/admin/finance/runs` — Billing runs

**Gate:** `payments:manage` · **⚠ BLOCKED** on #31, #32

Start a run for a period: the preview lists who will be billed, who is skipped
because they already were, and the total. Executing creates invoices and sends
them. Past runs list their invoices and how much is still open.

### `/admin/finance/invoices` — Invoices

**Gate:** `payments:read` · **⚠ BLOCKED** on #1, #32

All invoices with number, member, amount, status and collection method, the PDF,
and mark-as-paid. Replaces the planned `/admin/finance/charges` list for dues.

### `/admin/finance/mandates` — Mandates

**Gate:** `payments:read`; changes `payments:manage` · **⚠ BLOCKED** on #33

All mandates with status, signing date, sequence type (first/recurring), and
which members with open dues have no mandate yet.

### `/admin/finance/collections` — Direct debit batches

**Gate:** `payments:manage` · **⚠ BLOCKED** on #33

Create a collection batch from open invoices with a valid mandate, review it,
and download the pain.008 file for the bank. Batch status and reversals
(storno) are tracked per batch.

### `/admin/finance/bank` — Bank statements

**Gate:** `payments:manage` · **⚠ BLOCKED** on #34

Upload a CAMT.053 file. Matched lines settle invoices automatically. Unmatched
lines go to a queue where the treasurer picks the invoice or marks the line
unrelated. Designed for a treasurer doing this monthly on a laptop, but usable
on a phone.

### `/admin/finance/debtors` — Debtors

**Gate:** `payments:read` · **⚠ BLOCKED** on #1, #2, #36

Who owes what, ageing buckets (0–30, 31–60, 60+ days), last reminder sent, and
bulk "send reminder". This is the screen the treasurer opens most.

### `/admin/settings/email-templates` — System emails

**Gate:** `settings:manage` · **⚠ BLOCKED** on #38, #39

Each system email (welcome, invoice, reminder, mandate confirmation, …) in en
and nl, with the placeholders it supports and a preview against a real member.

### `/admin/settings/board` — Board and handover

**Gate:** `roles:manage` · **⚠ BLOCKED** on #41

Current board members and their roles, pending invites, and a handover flow:
invite the new board, choose a date, and revoke the old board's access on that
date.

### `/admin/settings/data` — Your data

**Gate:** `settings:manage` · **⚠ BLOCKED** on #42, #43

Full export of everything (CSV or XLSX archive), where the data is hosted and
backed up, and the processing agreement: read, sign, download the signed copy.

### `/oauth/authorize` and `/admin/settings/connected-apps` — OIDC / OAuth2 *(Phase 2)*

**Gate:** authenticated / `settings:manage` · **⚠ BLOCKED** on #52, #53

The consent screen a member sees when a bar system or wiki asks to log them in,
and the board's list of connected apps with revoke.

### Extended pages

- **`/admin/members`:** saved filters (#23) and bulk actions (#24); campaign and
  export actions take the current filter.
- **`/admin/members/:id`:** notes log (#25), status history (#22), groups and
  committees with dates (#27), IBAN and mandate (#21, #33), invoices.
- **`/profile`:** IBAN and account holder (#21).
- **`/payments`:** invoices with PDF instead of bare charges (#32); "pay with
  iDEAL" once Mollie lands (#35).
- **`/admin/campaigns/new`:** audience from a saved filter or a selection (#37),
  placeholders (#38), consent respected and shown in the recipient count (#29).
- **`/admin/campaigns/:id`:** delivered, bounced and unsubscribed counts (#40).
- **`/admin/settings/api-keys`:** key tied to a role, optional membership-type
  limit, API version pin (#49, #50). Now MVP.
- **`/admin/settings/webhooks`:** delivery log (#51, formerly #11). Now MVP.
- **`/admin/roles`, `/admin/audit`, `/admin/exports`, `/admin/groups`,
  `/admin/committees`, `/committees`, `/profile/security`:** unchanged in
  content, moved from Phase 3 into the MVP.

---

## Page count summary

| Section                        | Pages  |
| ------------------------------ | ------ |
| 0. Shell & system              | 4      |
| 1. Anonymous visitor           | 5      |
| 2. Authentication              | 5      |
| 3. Member self-service         | 10     |
| 4. Admin — members             | 5      |
| 5. Admin — activities          | 4      |
| 6. Admin — finance             | 4      |
| 7. Admin — organisation        | 5      |
| 8. Admin — communication       | 3      |
| 9. Admin — settings & audit    | 6      |
| 10. Root domain                | 1      |
| 11. MVP additions (2026-11-02) | 18     |
| **Total**                      | **70** |

Of the original 52, 3 are fully blocked on missing endpoints (`/admin/finance/charges`,
`/admin/settings/domains`, and the finance overview's aggregates) and 8 more are
partially blocked. All 18 pages in §11 are blocked on new backend work.
The original 19 gaps plus #20–#54 are itemised, with the cheapest-to-close ordering,
in [`docs/frontend-open-questions.md`](./frontend-open-questions.md); the
[build order](./frontend-build-order.md) says which phase each one gates.
