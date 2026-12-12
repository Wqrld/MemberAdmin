---
# Platform & Architecture Requirements

## Multi-Tenancy & Hosting
- Multi-tenant SaaS application (separate associations as isolated tenants)
- Subdomain support (associations.domain.com, sports.domain.com, etc.)
- Custom domain support (associations can use their own domain)
- Tenant-specific database isolation

## Customization & Branding
- Per-association color scheme/theming
- Logo upload and display
- Banner/header customization
- Sponsor/ad integration (per-association sponsor ads on site)

## Hosting & Compliance
- EU/NL hosting
- Daily backups, with a tested restore
- A processing agreement (verwerkersovereenkomst) the board can sign in the app
---

# Adoption principle

*Added 2026-11-02. Extends the plan below; nothing earlier was removed.*

An MVP people actually adopt isn't the smallest feature set. It is the smallest
set that **fully replaces what a board does today with Excel, Google Forms and
chasing bank transfers**. If they still need the spreadsheet next to it, they
won't switch.

The MVP has to fully own four jobs:

1. **Intake.** New people sign up online, the board approves them, they pay, and
   they're in. For student associations this happens in a burst in September,
   which makes September intake the launch moment.
2. **Keeping the member list right.** Members fix their own address and IBAN,
   statuses change over time, and the board can answer "who are our members?"
   instantly.
3. **Collecting dues once a year without chasing.** Invoices go out, people pay
   by direct debit or iDEAL, and the board sees who hasn't paid.
4. **Board handover.** When the new board takes over, everything is already
   there. This is also when associations switch tools, so a clean handover is
   a selling point.

**Payment order: direct debit first, then Mollie.** Annual dues are collected
by SEPA direct debit (incasso) through the association's own bank: mandates
signed in the app, a pain.008 batch export and CAMT.053 bank statement matching.
This ships first. Mollie (iDEAL payment links on invoices, and pay-on-signup)
follows it as the second collection channel, for members without a mandate
and for one-off payments.

---

# Prioritization for University Sports/Culture Associations

## MVP (Minimum Viable Product)

**Core features needed to launch and be useful:**

**Platform:**

- Multi-tenant SaaS architecture with subdomain routing (assocname.domain.com)
- Per-association customization (logo, colors, banner)

**Functionality:**

- Member signup/onboarding with optional board approval
- Basic roles (board, trainer, regular member)
- Self-edit profile and password reset
- Activities with capacity limits
- Member signup for activities
- Basic payment handling (Mollie integration). Now the second payment channel,
  after SEPA direct debit (see Dues below)
- Direct email communication for announcements
- Member dashboard (upcoming activities, payment status)

### MVP additions for adoption (2026-11-02)

These come from the adoption principle above and are added to the MVP list.
Items marked *(from Phase N)* were already planned and are pulled forward; they
stay listed in their original phase with a pointer back here.

**Members**

- Import from Excel/CSV: column mapping, validation (IBAN, postcode, email,
  duplicates) and a dry-run preview before anything is written
- Importers for Congressus and Conscribo exports, as the migration path
- Profile: core fields plus custom fields, membership type, and **status history
  with dates** *(member history, from Phase 4)*
- IBAN (with account holder) on the member record, editable by the member
- Groups and committees with simple start and end dates *(from Phase 3)*
- List view with filters, **saved filters**, and **bulk actions**: change status,
  add to group, email, invoice, export
- Notes on members (dated, by author), and a **trash with restore**, separate
  from GDPR anonymisation

**Sign-up**

- A hosted sign-up form per membership type with custom questions, consent
  checkboxes, and optional payment on sign-up (a direct debit mandate first,
  iDEAL once Mollie lands)
- A shareable link and an embed snippet for the association's existing website
- Approval queue, a welcome email, and portal access on approval

**Member portal**

- Login with magic link or password
- View and edit own details, following the per-field rules
- See own invoices and pay them (iDEAL via Mollie)
- Sign a SEPA mandate online
- Change consent preferences
- Resign membership: a status-change request the board confirms

**Dues** (direct debit first, then Mollie)

1. Dues rules per membership type: amount, period, age-based discounts
2. A billing run that bills only people not yet billed for the period
3. Invoice PDF and email, and automatic reminders *(from Phase 2)*
4. SEPA mandate management and pain.008 batch export
5. Manual "mark as paid", plus CAMT.053 upload with automatic matching
6. A debtors overview of what is open and who is late *(payment status
   tracking, from Phase 2)*
7. A Mollie payment link on every invoice, for members without a mandate

Treasurers will forgive manual work in the first months, but not missing
payment visibility.

**Email**

- Send to a filter or selection, with placeholders like `{{first_name}}` and
  `{{open_amount}}`
- Editable templates for system emails
- Delivery, bounce and unsubscribe handling, and respect for consent

**Board and trust basics**

- Roles (admin, treasurer, read-only), invites, 2FA *(from Phase 3)*, and an
  audit log of who changed what *(from Phase 3)*
- Board handover: invite the new board, transfer roles, revoke the old board's
  access in one flow
- Full export of everything to CSV/Excel at any time *(CSV exports, from Phase
  3)*. "You can always leave" builds trust
- Dutch interface, EU/NL hosting, daily backups, and an in-app processing
  agreement (verwerkersovereenkomst)
- Works well on a phone. Board members do admin on their phones far more than
  software vendors assume

**Public API** (pulled forward from Phase 2; full spec under "API Surface" below)

- Read and write: persons, memberships, groups, applications (with approve and
  reject)
- Read-only: invoices and payments
- API keys per association, each tied to a role
- Webhooks driven by the outbox, with a delivery log in the UI
- Embeds: the sign-up form (see Sign-up above)

### Open todos (2026-11-03)

- Before the first association: one real Mollie test-key payment and refund
  (dev API/worker currently point at the fake Mollie on 127.0.0.1:58080);
  production deploy per `docs/deploy.md`; store `ENCRYPTION_KEY` separately
  from backups; run one pain.008 through the bank's validator.
- Verify the Congressus and Conscribo presets against one real export each
  (confidence medium / low, see `docs/import-formats.md`).
- Refunds made only in the Mollie dashboard are ignored by the sync.
- A re-signed SEPA mandate keeps an earlier pre-notification valid.
- Phone import: with both landline and mobile columns, the first non-empty wins.
- Bookkeeping export of invoices and payments (journal CSV, later
  e-Boekhouden/Exact), so treasurers don't need Conscribo next to it.
- Smaller: mandate confirmation PDF, bank-holiday calendar for collection
  dates, `membership.expired` job, refund status for dashboard-only refunds.
- Run the full test suite once with no agents active (one flaky
  `public-api.integration.test.ts` failure seen during concurrent runs).

- Public demo: integration tests (clone isolation, mail sink, simulated Mollie, purge incl. files, cross-sandbox RLS) and the Playwright spec (390/1280 px: start as board, billing action, member edit, reset) are not written yet; only manual screenshots were checked.
- Public demo: add a "Probeer de demo" link on the platform landing page; confirm bundle budget (`npm run check:bundle`) after a fresh vite build.
- Sign-up spam protection: the Playwright spec `apps/web/e2e/signup-protection.spec.ts` fails, the submit button spins and no `POST /members/signup` is sent (`useSignupProtection` `getProof` / `preparing` state in `features/join/pages/signup-form.tsx`). Debug before relying on the form; the API side is covered by passing integration tests.
- Sign-up spam protection: re-run `e2e/intake.spec.ts` after the fix; per-IP+form limit of 6/h can 429 repeated e2e runs (clear `ratelimit:signup*` in Redis).
- Sign-up spam protection: no UI test yet for the bulk-dismiss dialog in the approvals queue.
- Setup checklist: `apps/web/e2e/onboarding.spec.ts` (provision via /start, checklist 0/9 -> 2/9, 1280/390 screenshots) has not completed a full green run (it was slow/hung in the last runs; debug the magic-link redirect timing); run it once with a quiet stack. Bundle budget not re-checked after the change.

### Daily-use additions (2026-11-03)

The MVP covers what the board needs. These items make members and boards use
the app every day, not just the treasurer once a year. Not started yet.

1. **Member directory (smoelenboek).** Members see photo, name, committees and
   groups of other members, plus a birthday list. Each member controls what
   is visible to whom (field-level privacy, respecting photo consent);
   alumni and trashed/anonymised members are excluded by default.
2. **QR check-in at activities.** Every signup (and guest) gets a QR code in
   the app and the confirmation email. A board member or trainer scans it on
   a phone at the door; attendance is recorded live, with a manual fallback
   and an offline-tolerant scanner for poor reception.
3. **Paying for activities.** Today a paid signup only creates a loose charge
   the member pays from `/payments`; nothing collects it by direct debit.
   Support both models, chosen per association:
   - **Tab paid afterwards (rekening / incasso achteraf)**, the recommended
     default: activity costs (and later bar/streeplijst items) collect on the
     member's account; periodically (e.g. monthly) everything open becomes
     one invoice, collected by SEPA direct debit for members with a mandate
     and by pay link otherwise. Reuses invoices, pain.008, CAMT matching and
     reminders.
   - **Prepaid credit (tegoed)**: members top up via iDEAL; signing up deducts
     the price immediately. Needs a balance ledger, a low-balance rule,
     refund of remaining credit on resignation, and an export for the books
     (credit is a liability).
   - Per activity, optional **pay on signup via iDEAL** (for one-off events,
     deposits and guests/non-members), the seat held for a short time until
     payment completes.
4. **Install as an app (PWA).** Web app manifest with the association's name,
   icon and colours, so members can add it to their home screen; works
   offline for the agenda and own QR codes.
5. **Teams (sports associations)** *(built 2026-11-04, see docs/mvp-progress.md).* A team with a fixed roster, trainer(s)
   and season; a "my team" view; training attendance per team and season
   overviews for trainers.
6. **General assembly (ALV).** Agenda with attached documents, attendance
   registration, proxies (machtigingen) with a per-member limit, quorum
   check, and digital voting on motions (open and secret ballot), with
   results and a record for the minutes.
7. **Documents.** A members-only library (statutes, internal regulations/HR,
   minutes, budget, annual report) with access per role, group or committee,
   so it stays with the association instead of leaving with each board's
   Google Drive.
8. **Easy sharing of activities.** Public activity links with a rich preview
   (Open Graph) for WhatsApp and Instagram, a share button, and "add to
   calendar" (ICS / Google) per activity.

### Additions from the association scan (2026-11-12)

From a scan of the student associations at a typical Dutch university: mostly
sports, study, international and culture associations, plus student teams,
business, social and religious groups. Sports and culture fit best; these items close the gaps they
would otherwise keep a spreadsheet for. Not started unless noted.

1. **Finish what has no UI yet.** QR check-in (member ticket page,
   `/ticket/:token`, `/scan` scanner, live counter on the run page, offline
   scan queue) and the activity tab (billing settings section, member "open
   tab" card, admin tab overview with preview and bill-now, journal download).
   Backends are done; see `docs/mvp-progress.md`.
2. **Public ticketing for non-members.** Concerts, theatre productions, conferences
   and the open events of international associations sell tickets to
   outsiders. Per activity: public ticket types (member / non-member /
   student, each with a price and quota), pay by iDEAL at checkout with the
   seat held until payment completes, a QR ticket by email (reuses check-in),
   no account needed for the buyer, and refunds on cancellation. Buyers'
   data is kept minimal and purged after a set retention period.
3. **Duty rosters (taken).** Bar shifts, refereeing and scoring, driving,
   setting up and clearing away. Define duty types and slots (per match,
   activity or week), let members claim slots or let the board assign them
   fairly (with a per-member quota per season), allow swaps, send reminders,
   and give an overview of who has done how much. Teams can be assigned as a
   whole.
4. **Qualifications that gate signup.** Dated qualifications on a member
   (rowing permit, belay certificate, sailing licence, martial-arts grade),
   with an optional expiry date and who granted them. An activity or resource
   can require one or more of them; members without them are refused or put
   on a request list. Trainers can grant qualifications in their own
   discipline.
5. **Booking resources.** Boats, gear and rooms as bookable items with time
   slots, booking rules (max duration, how far in advance, qualification
   required), conflict checks, damage/defect reports that take an item out
   of use, and an overview per item. Members book themselves; the board or
   a committee manages the items.
6. **Federation registration.** Per association, the national sports federation it
   belongs to (football, volleyball, hockey, korfball, rowing and others); per member, the federation
   number and registration status, with a filter on "plays competition but
   not registered" and an export in the format the federation asks for.
7. **Bar tablet (streeplijst).** A shared tablet at the bar: find a member by
   name or photo, tap products, done. Items go on the member's tab (see
   daily-use item 3), with product and price management, an offline queue,
   and a shift summary of stock and turnover. Builds on the tab.
8. **Privacy mode for sensitive associations.** For associations where just
   being a member reveals special-category data (religion, sexual
   orientation; GDPR art. 9). Turning it on hides the member directory and
   committee membership from other members, sends all bulk mail by BCC, sends
   no member names in notifications, excludes members from public activity
   lists, and makes the stricter consent wording the default. Settings stay
   per association.

### One person, several associations (2026-11-12)

Being a member of several associations is the norm, not an edge case: a
student in one association is often in three (for example a study
association, a sports club and a cultural one). Each association having its
own account means three logins, three profiles to keep up to date and three
signup forms with the same data. That friction is a reason for students and
boards not to adopt the product.

- **One platform account per person**, across all associations on the
  platform. One login (magic link, password, 2FA) for all of them.
- **A "My associations" overview** after login: every association the person
  is a member of, with links to each one. Activities, open invoices and tabs
  from all of them in one combined view and one ICS feed.
- **Fast joining.** Signing up for another association pre-fills the form
  from the person's profile; the person confirms which details are shared.
- **Profile sync with consent.** The person decides which core details
  (name, address, phone, IBAN) stay in sync across their associations. A
  change is offered to each association, never silently pushed.
- **Associations stay isolated.** An association only sees its own
  membership, payments, notes and consents, and never sees which other
  associations a person belongs to. Board data, roles and audit logs stay
  per association.
- **This changes a current constraint.** Today a hostname is an association,
  there is no switcher and accounts are per association (`PRODUCT.md`,
  `docs/frontend-architecture.md`). The tenant can still come from the
  hostname for association pages; the platform account and the overview
  live on the platform domain, with single sign-on into each association's
  hostname (and custom domains).

### Expense claims (2026-12-10)

Members submit declaraties with a receipt per line (photo or PDF; amount and
date pre-filled from the receipt in the browser). The treasurer approves,
rejects or sends back, then pays out with a pain.001 batch or marks a claim
paid. A CAMT.053 import confirms the transfers, and the journal export carries
the claims with their cost category. Optional module `expenses`. Spec and
decisions: `docs/expense-claims.md`. Later: committee budgets, mileage,
offsetting against open invoices, public API/webhooks.

### Study association finance (2026-12-12)

From a review of the money features against what a study association needs.
Not started.

1. **Academic-year billing.** A configurable start month for the financial
   year and the dues periods (study associations bill September to August,
   and the board year usually follows it). Today `YEARLY` is January to
   December and the semesters are January to June and July to December
   (`packages/core/src/finance/dues-period.ts`).
2. **Invoicing companies.** Invoices to debtors that are not members:
   sponsors, career-day partners, advertisers in the association magazine.
   Today `Invoice.memberId` is required. Needs a debtor (company) record with
   name, address, contact, VAT and KvK number, the same numbering, PDF, pay
   link, reminders and bank matching, and a place in the debtors overview.
3. **VAT.** An optional VAT rate per invoice line (21%, 9%, 0%, exempt), totals
   excluding and including VAT on the invoice and PDF, the association's VAT
   number in the billing settings, and VAT columns in the journal export.
   Most member invoices stay VAT-free, so off by default.

## Phase 2 (High Priority - Launch within 2-3 months)

**Features that unlock real value for university associations:**

- Repeating/recurring activities (weekly classes, recurring events)
- Waiting lists for full activities
- Bulk scheduling of events
- Passwordless login (reduce signup friction)
- Payment status tracking (→ pulled into MVP as the debtors overview)
- Automated reminders (activity, payment) (→ payment reminders pulled into MVP)
- ICS subscription links (calendar integration)
- Custom domain support (associations can use their own domain)
- Sponsor/ad integration system (per-association sponsor ads)
- Public API for third-party integrations (→ core resources, API keys and
  webhooks pulled into MVP)
  - Read/write access to members, activities, signups, payments
  - API key authentication per association
  - Rate limiting to prevent abuse
  - Webhook support for event notifications (member created, activity signed up, payment received, etc.)
- OIDC provider: "log in with <product>" for bar/POS systems, wikis, Discord
  bots and association websites. First item after the MVP
- OAuth2 for third-party apps, on the same authorization server as OIDC
- Embeds: member login widget, then an events widget

## Phase 3 (Medium Priority)

**Nice-to-have features that improve experience:**

- Two-factor authentication (2FA) (→ pulled into MVP)
- Committees/working groups (→ pulled into MVP)
- Audit logs (→ pulled into MVP)
- Self-service password reset (may include in MVP)
- CSV data exports (→ pulled into MVP as full export)
- Member groups/tags (can start simple) (→ pulled into MVP)
- Activity availability tracking/RSVP for events

## Phase 4+ (Polish & Scale)

**Advanced features for mature usage:**

- Recurring payment automation (monthly fees)
- WYSIWYG email newsletters
- Member pictures/profiles
- Activity templates
- Financial reports
- Document storage
- Member history/activity records (→ status history pulled into MVP; the
  full timeline stays here)

---

## Member Management

- Manage a list of active members, ex members, potential members, and their data
- Manage signup flow for association (optionally with approval by board)
- Roles so board can manage members
- Committees (groups of members with specific responsibilities)
- Members can self-edit their information
- Self-service password reset
- Members can have a picture
- Member groups/tags (Active member, Sport level A, Recreational sport)
- CSV data exports for member lists
- Member dashboard (personalized view of upcoming activities, payments, profile)
- Import from Excel/CSV with column mapping, validation and dry-run; Congressus
  and Conscribo importers
- IBAN and account holder on the member record
- Status history with effective dates
- Saved filters and bulk actions on the member list
- Dated notes on members; trash with restore
- Resignation as a member-initiated request the board confirms
- Consent records (what was agreed, when, and through which form)
- Board invites and a handover flow

## Sign-up Forms

- One hosted form per membership type, with custom questions and consent
  checkboxes
- Optional payment on sign-up (mandate, or iDEAL once Mollie is live)
- Shareable link and an embed snippet for the association's own website
- Welcome email and portal access on approval

## Authentication & Security

- Passwordless login with email token
- Two-factor authentication (2FA)
- Audit logs for all actions taken in the system
- External student verification via custom script (e.g., LDAP query to check if user is a valid student)
- Per-association script configuration for student status validation

## Membership & Payments

- Membership fee handling with tiered options
- Monthly recurring payments via Mollie or external platform
- Payment status tracking (who's paid, who's overdue)
- Dues rules per membership type: amount, period, age-based discounts
- Idempotent billing runs: bill only members not yet billed for the period
- Invoices with sequential numbering, PDF, email and automatic reminders
- **SEPA direct debit first:** creditor ID (incassant-ID) per association,
  online mandate signing, mandate management, pain.008 batch export, and
  handling of reversals (storno)
- CAMT.053 bank statement upload with automatic matching, plus a manual match
  queue for what doesn't match
- Manual "mark as paid"
- **Mollie second:** a payment link on every invoice, and iDEAL on sign-up
- Debtors overview: open amounts and ageing per member

## Activities & Events

- Activities system where members can sign up and indicate they will pay
- Limited spaces for activities (capacity management)
- Waiting lists when activities reach capacity
- Repeating/recurring activities
- Bulk scheduling of events
- Board or association trainers can set up events
- Members can indicate availability for upcoming events via simple menu
- Board/trainers can view availability responses
- ICS subscription link for members to subscribe to activities in their calendar app

## Communication

- WYSIWYG email creation for newsletters with attachments
- Direct member communication by email for announcements
- Email-based notifications for activities and updates
- Send to a saved filter or an explicit selection
- Placeholders such as `{{first_name}}` and `{{open_amount}}`
- Editable system email templates (en/nl)
- Delivery, bounce and complaint handling; unsubscribe links; sending respects
  consent

## API Surface

*Added 2026-11-02.*

**Principle: the public API is the product, not an afterthought.** The web app
is built on the same API (or a superset of it), so the API can't fall behind
the UI. Every call goes through the same service layer as the UI, so
permissions, field rules, validation and the audit log apply identically.

**Style.** REST + JSON, described with OpenAPI. No GraphQL: field-level privacy
(sensitive fields, per-role field rules), rate limiting and cost control are all
harder there, and the consumers are volunteers writing small scripts and
integrators, not front-end teams.

**Resources** mirror the schema:

- persons, with nested memberships, group-memberships, consents and mandates
- membership-types, groups, group-folders
- applications, with approve and reject actions
- invoices, invoice-lines, payments, products
- selections and filters: read them and run them
- mailings, read-only at first

**Conventions**

- **One filter language everywhere.** The same JSON filter definition the UI
  saves is accepted by `GET /persons?filter=…`, including `as_of=2026-01-01`
  for "members on date X". Integrators get the UI's full segmentation for free.
- Cursor pagination, plus `fields=` to choose fields and `expand=` to include
  related records
- Idempotency keys on writes; required for anything touching payments and
  invoices
- Date-based API versioning (Stripe-style), so the schema can evolve without
  breaking scripts
- Async bulk jobs for large exports and imports: return a job ID, then a file

**Auth, three flavours**

- **API keys** per association, each tied to a role, so a key can be read-only
  or limited to certain membership types. This covers volunteer scripts.
- **OAuth2** for third-party apps: a bar system, a Socie/Youmie-style app or an
  accountant tool asks the association for permission.
- **OIDC** "log in with <product>": the bar/POS system, wiki, Discord bot or
  website login uses the member account and checks "is this person a current
  member?". Cheap on standard libraries, and good lock-in. Congressus offers it
  too.

**Webhooks**

- Events such as `person.created`, `person.updated`, `membership.changed`,
  `application.submitted`, `invoice.paid`
- Signed payloads, retries with backoff, and a delivery log in the UI
- Driven from an outbox table written in the same transaction as the change,
  so no event is lost

**Embeds.** The sign-up form, member login and later an events widget, as
embeddable scripts. For non-developers, embeds are the API they will actually
use.

**Scope by phase**

- **MVP:** read and write on persons, memberships, groups and applications;
  read-only on invoices and payments; API keys; webhooks; the sign-up embed
- **Soon after MVP:** the OIDC provider (especially for student associations
  with bar systems), then OAuth2, then the login and events embeds

## Data Ownership & Trust

- Full export of everything to CSV/Excel at any time
- Dutch interface
- EU/NL hosting and daily backups
- Processing agreement (verwerkersovereenkomst) signed in the app
- Works well on a phone, including admin tasks

## Security review
Before we deploy, a thorough security review should be done

## UX
Before we deploy, a thorough UI/UX review should be done.
