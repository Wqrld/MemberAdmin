# Frontend build order

Part 4 of the frontend plan. Phases follow `REQUIREMENTS.md` exactly — MVP,
Phase 2, Phase 3, Phase 4. The backend is feature-complete for the original
plan. The MVP additions for adoption (2026-11-02) need new backend work, listed
as gaps #20–#54 in [gaps and decisions](./frontend-open-questions.md). Those
slices are marked with what blocks them.

Companion documents: [page inventory](./frontend-pages.md),
[architecture](./frontend-architecture.md),
[component shortlist](./frontend-components.md),
[gaps and decisions](./frontend-open-questions.md).

Each slice is a vertical: route + `features/<x>/api.ts` + components + i18n
namespace (en/nl) + tests. Nothing is left half-wired between slices, so the app
is deployable at every commit.

---

## Phase 0 — Foundations

Not in `REQUIREMENTS.md` because it is not a feature, but everything else
depends on it and it is where the risk is concentrated. Roughly the first
increment; if any of it is wrong, every later page inherits the mistake.

1. `apps/web` workspace: Vite + React 19 + TS, `tsconfig` overriding `lib` and
   `types` (architecture §10), Tailwind v4, `shadcn init` (Radix base) plus the
   foundation components.
2. Dev hosting: Vite proxy with `changeOrigin: false`, verified against
   `demo.localhost:5173` → tenant `demo`. **Do this first** — it is the one
   piece where getting it wrong is invisible until sessions mysteriously fail.
3. `@memberadmin/contracts` alias + `optimizeDeps.exclude` + the ESLint
   `no-restricted-imports` guard against `core`/`database`.
4. `lib/api-client.ts` with `ApiError` normalisation and the status/code
   interception table (architecture §5).
5. QueryClient, tenant-rooted key factory, query defaults.
6. Bootstrap gate + `lib/theme.ts` (hex → OKLCH → tokens, dark mode, contrast
   helper). Prove it with two seeded tenants that look genuinely different.
7. i18n scaffold: `en` + `nl`, resolution order, `z.setErrorMap()`.
8. Layouts: public, auth, member (with mobile bottom nav), admin (sidebar from
   `me.permissions`).
9. Auth plumbing: `me` query, `beforeLoad` guards, `<Can>`, 403/404/error routes.
10. Shared conventions as actual components: `DataTable`, `ResponsiveList`,
    `EmptyState`, `ErrorState`, `PageHeader`, `ConfirmDialog`.

**Exit criterion:** a signed-in member on `demo.localhost:5173` sees a branded,
permission-correct empty shell in both languages and both colour schemes.

---

## MVP

Matches the `REQUIREMENTS.md` MVP list: subdomain routing and per-association
customisation; signup with optional board approval; basic roles; self-edit
profile and password reset; activities with capacity; member signup for
activities; Mollie payments; direct email announcements; member dashboard.

It now also includes the **MVP additions for adoption** (2026-11-02): the
four jobs (intake, keeping the member list right, collecting dues, board
handover) that have to fully replace the board's spreadsheet. Those additions
extend the original ten slices; none of the original ones were dropped. Slices
marked _(ext)_ are original slices with new scope; slices marked _(new)_ are new.

### Original slices

| #   | Slice                                                             | Pages                                                                                               |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | Public face — proves branding end to end                          | `/`, `/activities`, `/activities/:id` (anonymous)                                                   |
| 2   | Authentication                                                    | `/login`, `/auth/callback`, `/forgot-password`, `/reset-password`                                   |
| 3   | Joining _(ext → 3b)_                                              | `/join`, `/join/submitted`                                                                          |
| 4   | Member core _(ext → 4b)_                                          | `/dashboard`, `/agenda`, `/activities/:id` (member), `/profile`                                     |
| 5   | Payments _(Mollie; now after slice 13)_                           | `/payments`, `/payments/return`                                                                     |
| 6   | Member management _(ext → 6b)_                                    | `/admin/members`, `/admin/members/:id`, `/admin/members/approvals`                                  |
| 7   | Activity management                                               | `/admin/activities`, `/admin/activities/new`, `/admin/activities/:id/edit`, `/admin/activities/:id` |
| 8   | Association settings                                              | `/admin`, `/admin/settings`, `/admin/settings/branding`                                             |
| 9   | Announcements (plain compose + send, no WYSIWYG yet) _(ext → 9b)_ | `/admin/campaigns`, `/admin/campaigns/new`                                                          |
| 10  | Platform entry                                                    | root-domain `/` and `/start`                                                                        |

### Adoption slices

| #   | Slice                                                    | Pages / work                                                                                                                                                          | Blocked by              |
| --- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 3b  | Sign-up forms _(ext)_                                    | `/join/:form` per membership type, consent checkboxes, mandate on sign-up; `/admin/settings/signup-forms` with share link + embed snippet                             | #5, #28, #29, #33       |
| 4b  | Portal self-service _(ext)_                              | IBAN on `/profile`, `/profile/consent`, `/profile/mandate`, `/profile/resign`, own invoices on `/payments`                                                            | #21, #29, #30, #32, #33 |
| 6b  | Member register _(ext)_                                  | saved filters + bulk actions on `/admin/members`; notes, status history, groups/committees tabs on `/admin/members/:id`; `/admin/members/trash`                       | #4, #22–#26             |
| 11  | Import _(new)_                                           | `/admin/members/import`: upload, column mapping, validation, dry-run, commit; Congressus/Conscribo presets                                                            | #17, #20, #21           |
| 12  | Dues & invoices _(new)_                                  | `/admin/finance/dues` (rules per tier), `/admin/finance/runs` (billing run preview + execute), invoice list with PDF                                                  | #1, #3, #31, #32        |
| 13  | **SEPA direct debit** _(new)_                            | `/admin/finance/mandates`, `/admin/finance/collections` (pain.008 batches), `/admin/finance/bank` (CAMT.053 upload, match queue), mark-as-paid                        | #33, #34                |
| 5   | Payments via Mollie _(original slice, moved here)_       | `/payments` + `/payments/return`, Mollie link on each invoice                                                                                                         | #35                     |
| 14  | Debtors _(new; was Phase 2 finance)_                     | `/admin/finance` overview + `/admin/finance/debtors` with ageing                                                                                                      | #1, #2, #36             |
| 9b  | Email _(ext)_                                            | audience from saved filter or selection, placeholders, `/admin/settings/email-templates`, bounce + unsubscribe states                                                 | #6, #18, #37–#40        |
| 15  | Board & trust _(new; pulls Phase 3 items forward)_       | `/admin/roles`, `/admin/settings/board` (invites + handover), `/profile/security` (2FA), `/admin/audit`, `/admin/exports` (full export), `/admin/settings/data` (DPA) | #16, #41–#43            |
| 16  | Groups & committees _(new; pulls Phase 3 items forward)_ | `/admin/groups`, `/admin/committees`, `/committees`, with start/end dates                                                                                             | #27                     |
| 17  | Integrations _(new; pulls Phase 2 public API forward)_   | `/admin/settings/api-keys` (key tied to a role, optional membership-type limit), `/admin/settings/webhooks` with delivery log                                         | #11, #44–#51            |

Slice 17 is mostly backend: the MVP public API (read/write persons,
memberships, groups, applications; read-only invoices and payments) and its
OpenAPI description. The frontend part is the two settings pages. Following
the "API is the product" principle in `REQUIREMENTS.md`, every new endpoint the
adoption slices need is designed so it can be exposed publicly. The saved-filter
format from slice 6b **is** the public `filter=` language (#46), so settle it
before 6b ships.

### Recommended order

The critical path is the **September intake** and the **first dues run** after
it. Build in this order:

1. **Slice 1** (public face). It exercises bootstrap, theming and the anonymous
   visibility filter with almost no business logic, so it is the cheapest proof
   that the foundation is right.
2. **Slice 2, then 15 (invites + roles only).** The board has to be able to
   get in before anything else is useful.
3. **Slices 6 + 6b, 11, 16.** The register and the import. An association
   can't evaluate the product until its own members are in it.
4. **Slices 3 + 3b, 4 + 4b.** Intake and the portal, ready before September.
5. **Slices 12, 13, then 5, then 14.** Direct debit first, then Mollie, then
   the debtors view on top of both. The debtors view can start earlier on manual
   payments alone if the treasurer needs it.
6. **Slices 8, 9 + 9b, rest of 15, 17.** Settings, email, the trust features
   and integrations.
7. **Slice 7, then 10.** Activities stay in the MVP. Slice 7 contains the
   mobile-first "run an activity" page, the hardest UX problem in the MVP, so
   start its design early even though it ships after the intake and dues work.

**Two gaps to close before shipping member management** (neither hard-blocks, both
visibly degrade slices 3 and 6). Both are now hard blockers for 3b and 6b:

- **gap #4** — `getMember` returns no `roleIds`, `groupIds`, `internalNotes` or
  `customFields`, so `/admin/members/:id` cannot prefill fields it is allowed to
  write. A board editing a member will silently clear nothing but will see an
  incomplete record.
- **gap #5** — custom field definitions are `settings:manage`-gated and absent
  from bootstrap, so `onSignupForm` fields cannot render on `/join`. An
  association that configures custom fields gets a signup form that ignores them.

---

## Phase 2

`REQUIREMENTS.md` Phase 2: recurring activities, waiting lists, bulk scheduling,
passwordless login (already MVP — it is the primary flow), payment status
tracking, automated reminders, ICS subscriptions, custom domains, sponsors, and
the public API.

| Slice                               | Pages                                                                                                                                                                    | Blocked by      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| Recurring series                    | `/admin/activities/series/new`                                                                                                                                           | —               |
| Waitlist surfacing                  | positions, promotion notices, capacity states across §3/§5 pages                                                                                                         | —               |
| **Payment history**                 | `/payments` history tab, `/admin/finance/payments`                                                                                                                       | **gap #2**      |
| Finance for treasurers              | → moved to MVP: `/admin/finance` and charges to slices 12 and 14, `/admin/finance/tiers` (membership types) to slice 12, since sign-up forms and dues rules are per type | **gaps #1, #3** |
| Reminder preferences                | `/profile/notifications`                                                                                                                                                 | —               |
| Calendar subscriptions              | `/profile/calendar`                                                                                                                                                      | partly #12      |
| Sponsors                            | `/admin/sponsors`                                                                                                                                                        | —               |
| Public API surfaces                 | → moved to MVP slice 17                                                                                                                                                  | —               |
| **OIDC provider** (first after MVP) | consent screen at `/oauth/authorize`, `/admin/settings/connected-apps`                                                                                                   | **gap #52**     |
| OAuth2 third-party apps             | app registration + per-association consent, same pages as OIDC                                                                                                           | **gap #53**     |
| Login + events embeds               | embeddable login widget, events widget                                                                                                                                   | **gap #54**     |
| Bulk scheduling                     | bulk occurrence entry in the activity form                                                                                                                               | **gap #9**      |
| Custom domains                      | `/admin/settings/domains`                                                                                                                                                | **gap #8**      |

~~Per your decision, member payment history is Phase 2 rather than MVP.~~
**Superseded 2026-11-02:** the debtors overview and own invoices on `/payments`
are now MVP (slices 4b, 12, 14), so gaps #1–#3 are MVP backend work rather than
the first post-MVP items. The full payment _history_ tab on `/payments` can
still land here.

---

## Phase 3

`REQUIREMENTS.md` Phase 3: 2FA, committees, audit logs, CSV exports, member
groups/tags, availability tracking.

| Slice                   | Pages                                                                       |
| ----------------------- | --------------------------------------------------------------------------- |
| Two-factor              | → moved to MVP slice 15                                                     |
| Committees              | → moved to MVP slice 16                                                     |
| Audit log               | → moved to MVP slice 15                                                     |
| CSV exports             | → moved to MVP slice 15 (as full export)                                    |
| Groups and tags         | → moved to MVP slice 16                                                     |
| Availability RSVP       | availability controls on activity pages, responses tab in "run an activity" |
| Roles and custom fields | `/admin/roles` → moved to MVP slice 15; `/admin/custom-fields` stays here   |

What remains of Phase 3 after the 2026-11-02 additions is availability RSVP
and the custom-field editor. The original reasoning is kept below for context.

Roles and custom fields land here rather than in the MVP because the seeded
`SYSTEM_ROLES` cover the MVP personas without an editor — but note that
permission-aware navigation is MVP from day one, so this slice adds the editor,
not the mechanism. Gap #16 (a trainer can create a signups export they cannot
download) should be resolved with the exports slice.

---

## Phase 4

`REQUIREMENTS.md` Phase 4: recurring payments, WYSIWYG newsletters, member
pictures, activity templates, financial reports, document storage, member
history.

| Slice               | Pages / work                                                                                                          | Blocked by                                                         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Recurring payments  | monthly fees on Mollie mandates (SEPA mandate management itself moved to MVP slice 13), renewal view in member detail | partly #7                                                          |
| WYSIWYG newsletters | TipTap editor + attachments in the campaign composer                                                                  | **gap #6** (no `GET /campaigns/:id`, so drafts cannot be reopened) |
| Member pictures     | avatar upload on `/profile`, avatars throughout                                                                       | **gap #15**                                                        |
| Activity templates  | "save as template" / "create from template"                                                                           | needs backend                                                      |
| Financial reports   | `chart` dashboards on `/admin/finance`                                                                                | **gaps #1–#3** (MVP)                                               |
| Document storage    | a files/media library                                                                                                 | needs `GET /api/files`                                             |
| Member history      | full timeline tab on `/admin/members/:id` (status history alone moved to MVP slice 6b)                                | — (audit-derived)                                                  |

---

## Continuous track

Not a phase; runs alongside from Phase 0 and never finishes.

- **Accessibility** — keyboard paths through every admin flow, focus management
  in overlays, contrast enforced by the theme pipeline rather than by review.
- **Playwright E2E across two tenant hostnames** — tenant isolation is the
  property most worth proving from outside the API.
- **Bundle discipline** — route-level splitting, per-feature i18n namespaces,
  and a size budget checked in CI. The member-facing bundle should never carry
  admin code.
- **Command palette** (_suggestion_) — worth adding as soon as there are more
  than ~10 admin routes, i.e. late MVP. Board members repeat the same four
  navigations all day.
- **Print stylesheet for participant lists** (_suggestion_) — one CSS file,
  disproportionate goodwill from trainers.
- **PWA manifest** (_suggestion_) — cheap, and makes the member app feel native
  on a phone. Offline data sync is explicitly not proposed.
