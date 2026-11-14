# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Four audiences inside one association, **weighted equally** — no single one leads
when their needs conflict, and each surface is judged on its own terms.

- **Members.** Students. They sign up for the association, pay a fee, sign up for
  activities, keep their own details current. Low frequency, high volume, almost
  always on a phone.
- **Board (`Bestuur`).** Volunteer students who run the association alongside a
  degree. They approve applications, publish activities, configure the
  association, send announcements. High frequency, often in short bursts between
  other things.
- **Treasurer (`Penningmeester`).** Owns fees, charges, payments and who is
  overdue.
- **Trainer.** Schedules sessions and manages who attends them, frequently while
  standing in a sports hall.

These are **permission sets, not job titles.** Access is decided by the 21-entry
`PERMISSIONS` vocabulary in `packages/contracts/src/permissions.ts`; the four
above are seeded presets a board may edit, and a fully custom role holding an
arbitrary subset must produce a coherent experience without anyone writing new
code for it.

## Product Purpose

Run a university sports or culture association end to end: the membership
register and its application/approval flow, activities with capacity and waiting
lists, membership fees and activity payments, and the email that goes with all of
it — for many associations at once, each on its own hostname with its own
branding.

Success is a board that stops maintaining a spreadsheet, and a member who can
join, pay and sign up without asking anyone how.

## Positioning

Two claims, both confirmed, and the product should be recognisable as each:

1. **Built for student associations specifically.** Annual board turnover,
   applications the board approves, student verification, committees, tiered
   membership and academic-year cycles are modelled natively — not bolted onto a
   generic CRM or association package.
2. **One tool instead of five.** Members, activities, payments and email in one
   place, replacing the usual spreadsheet + Google Form + Tikkie + mailing-list
   stack.

Deliberately **not** the positioning, though both are true of the
implementation: self-hosting/data ownership, and the public API with webhooks.
They are capabilities to support, not the claim to lead with.

## Operating Context

- **Annual board handover.** Every function is learned by someone new roughly
  every year. Nothing may depend on institutional memory, and destructive actions
  meet a newcomer who has never seen them before.
- **The academic year is the billing cycle.** Membership runs in periods; fees
  are charged per period; "overdue" is a normal state, not an exception.
- **Board work happens in gaps.** Between lectures, after a meeting, on a tram.
- **Trainer work happens standing up**, one-handed, on hall wifi.
- **Email is the channel.** Magic-link sign-in, reminders, announcements and
  campaigns all arrive by email; there is no push and no chat integration.
- **Money moves through Mollie**, plus manual bank transfers and cash the
  treasurer records by hand.
- **Members live in their own calendar app**, subscribing via ICS rather than
  visiting the agenda.

## Capabilities and Constraints

Confirmed by the implementation; these are facts future work must respect, not
preferences.

- **The hostname is the association.** Tenants resolve from `req.hostname`
  (`<slug>.<ROOT_DOMAIN>` or a custom domain). No endpoint accepts a tenant id,
  so there is no tenant in any URL, no tenant switcher, and switching
  associations is a full page load.
- **Isolation is enforced in Postgres** by row-level security, with composite
  foreign keys so a cross-tenant reference is rejected by the database.
- **Per-association branding is a hard requirement**, not a nice-to-have:
  `primaryColor`, `secondaryColor`, `accentColor`, logo, banner, favicon and
  `welcomeText` arrive from `GET /api/tenant/bootstrap` before first paint.
- **Sponsors are contractual.** Associations sell placements; the product must
  give them a real, legible slot.
- **Deletion is erasure, not removal.** Members are anonymised, committees
  archived, activities cancelled — financial history has a statutory retention
  period.
- **Money is integer minor units plus an ISO currency code**, and charges,
  payments and allocations are three separate things so partial payments and
  refunds can be represented honestly.
- **Activities carry their own IANA timezone**; the viewer's zone must never
  silently reinterpret a time a trainer typed.
- **Lists are cursor-paginated with no total count** — "page 7 of 23" is
  unrepresentable.
- **Auth is passwordless-first** (magic link), with optional passwords and
  optional TOTP. A second factor produces a half-open session that the API
  rejects with `403 mfa_required` until it is satisfied.
- **Language: English is the default, Dutch is first-class.** Both from the
  start. Server-side strings (validation messages, emails) are currently English
  only.
- **Backend is feature-complete for everything planned**; 19 specific API gaps
  are catalogued in `docs/frontend-open-questions.md`. A missing endpoint is a
  flag to raise, never something to work around client-side. The largest: no
  endpoint lists charges or payments, so the treasurer has permissions and a
  navigation section with no data behind them.

## Brand Commitments

- **The product's own identity stays deliberately quiet.** The app wears the
  association's colours, logo and words; anything that competes with them is
  wrong. `MemberAdmin` is the internal/operational name (it appears in outgoing
  mail configuration); there is no consumer-facing brand to promote.
- Every colour decision must survive an arbitrary tenant hex — including the
  yellow an association will eventually choose — so foregrounds and contrast are
  computed, never assumed.

## Evidence on Hand

Real:

- Feature-complete backend (`apps/api`, `apps/worker`, `packages/core`), 45
  tenant-owned tables, 61 passing tests.
- Shared contracts in `packages/contracts` — the permission vocabulary, seeded
  roles, and every request/response schema, reusable directly by the SPA.
- A seed script creating a demo tenant.
- Planning record: `docs/frontend-pages.md` (52-page inventory),
  `frontend-architecture.md`, `frontend-components.md`, `frontend-build-order.md`,
  `frontend-open-questions.md`.
- Built so far in `apps/web`: the signed-in shell (permission-built sidebar,
  header, ⌘K palette, mobile bottom bar) and the member home page, on stub data.

Absent — future work must not fabricate any of it:

- No real association data, member data, logos, banners or sponsor artwork.
- No customers, testimonials, case studies, usage numbers or press.
- No pricing, plans or licensing.
- No live deployment; nothing may claim uptime, scale or adoption.

## Product Principles

1. **Permissions decide what a person sees — never role names.** A custom role
   with an odd subset is a first-class case, not an edge case.
2. **The association's identity outranks the product's.** Branding is applied
   before first paint and every surface must survive an arbitrary palette.
3. **Every surface is a phone surface.** Equal-weight audiences, and the two
   hardest jobs (running an activity, reviewing applications) happen away from a
   desk.
4. **Assume the operator is new.** Yearly turnover means labels, consequences and
   destructive confirmations explain themselves in place.
5. **Never invent what the API cannot answer.** A gap is surfaced honestly and
   raised, not filled with a client-side approximation.

## Accessibility & Inclusion

- Contrast is **computed against tenant-chosen colours** at runtime, and the
  branding editor warns before a board ships an unreadable palette.
- Dutch and English speakers are both first-class; member locale overrides
  association locale.
- Must remain usable on mid-range phones over venue wifi — no dependence on fast
  networks or large downloads.

## Open Decisions

- **Operating model: run for a few known associations** (the user's own and
  friendly ones), not a self-service SaaS and not an open-source distribution.
  Consequences: onboarding is a conversation, so no marketing site, pricing page
  or public funnel is in scope. `POST /provisioning` and the `/start` form remain
  as an operator convenience, not a growth surface.
