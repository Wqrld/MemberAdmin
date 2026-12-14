# Privacy mode (2026-11-12)

REQUIREMENTS.md, "Additions from the association scan", item 8. For associations where
just being a member reveals special-category data (GDPR art. 9: religion, sexual
orientation). Privacy mode is one switch per association; it changes what one member can
learn about another. The board keeps working as before.

## The rule

With privacy mode on, **a member never learns another member's identity (name, photo,
contact details) or which committee, group or team someone is in**, unless they hold a
permission that already makes them responsible for that data:

| Who                                                                       | Sees other members                                   |
| ------------------------------------------------------------------------- | ---------------------------------------------------- |
| `members:read` (board, treasurer, seeded trainer)                         | yes, everywhere they could before                    |
| `committees:write`                                                        | committee rosters                                    |
| `groups:write`                                                            | team rosters, candidate search                       |
| `signups:read` / `signups:manage` / `activities:write`                    | sign-up lists, check-in search and names             |
| current seat holders of a committee                                       | that committee's roster (they work together)         |
| team staff (trainer, captain)                                             | their team's roster (they take attendance)           |
| everyone else (the seeded `Lid` role: `activities:read, committees:read`) | themselves, the team staff of their own team; counts |

The check is `canSeeMembers(ctx)` / `privacyRestricts(ctx)` in
`packages/core/src/services/privacy-service.ts`, applied **in the service layer** next to the
data. Routes, the public API, workers and the ICS feed all reach the same services, so they
all behave the same. The SPA only adapts its wording; hiding in the UI is never the control.

With the mode off, behaviour is exactly as before (the tests assert both states).

## Surface inventory

Found by grepping every service for `firstName|lastName|displayName|email|phone|photo` and
every route for what a member without `members:read` can call, plus the web features that
render names. "Today" is the state before this change.

| #   | Surface                                                                                                                                      | Who can reach it today                                                   | Today                                                           | Privacy mode                                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Member directory `GET /api/members`, `/members/:id`, `/api/v1/persons`                                                                       | `members:read` only (self for `/me`, `/:id` of self)                     | no member-facing directory exists                               | Unchanged: it is already board-only. A board that grants `members:read` to a role makes that role "board" for this purpose. Tested: a member gets 403.                                                                                                                                                                                     |
| 2   | Committee detail `GET /api/committees/:id` (`committees:read`, every member has it)                                                          | every member                                                             | full roster: names, role, since                                 | `members: []` and `membersHidden: true` unless the caller has `members:read` / `committees:write` or holds a current seat in that committee. `memberCount` stays. UI: "Who is on this committee is only visible to the board."                                                                                                             |
| 3   | Committee list `GET /api/committees`                                                                                                         | every member                                                             | names + member counts                                           | Unchanged (counts only).                                                                                                                                                                                                                                                                                                                   |
| 4   | Groups and group members `GET /api/groups[/:id/members]`, `/api/v1/groups`                                                                   | `members:read`                                                           | board-only                                                      | Unchanged. Tested.                                                                                                                                                                                                                                                                                                                         |
| 5   | Role members `GET /api/roles/:id/members`                                                                                                    | `roles:manage` or `members:read`                                         | board-only                                                      | Unchanged.                                                                                                                                                                                                                                                                                                                                 |
| 6   | Team detail `GET /api/teams/:id` roster                                                                                                      | players on the team, staff, board                                        | players see every teammate (name, photo; contacts hidden)       | Players see the staff and themselves only, `rosterHidden: true`; `rosterCount` stays. Staff (trainer, captain) and `members:read`/`groups:write` see the full roster as before.                                                                                                                                                            |
| 7   | Team staff contacts (`contacts`, `staff` in summaries)                                                                                       | the team                                                                 | trainer/captain name, photo, email, phone                       | Unchanged, deliberately: staff opted in by taking the role, and players must be able to reach their trainer. Documented in the settings explanation. A board that wants this hidden assigns no staff and runs the team itself.                                                                                                             |
| 8   | Team candidate search `GET /api/teams/:id/candidates` (trainer by team role)                                                                 | team trainers, board                                                     | name search over all active members                             | Needs `members:read` or `groups:write`; a trainer who only holds the team role gets 403 `privacy_mode.restricted` (it is a directory probe). The board adds players.                                                                                                                                                                       |
| 9   | Team trainings, availability, attendance, overview, `attendance.csv`                                                                         | team (counts) / staff (names)                                            | players see counts; names only for staff                        | Unchanged (counts only for players).                                                                                                                                                                                                                                                                                                       |
| 10  | Activity list and detail `GET /api/activities[/:id]`, `/api/v1/activities`                                                                   | every member, anonymous for PUBLIC                                       | counts (`registeredCount`, `waitlistCount`), own signup only    | Unchanged: no attendee list exists for members. Tested that the detail carries no other member's id or name.                                                                                                                                                                                                                               |
| 11  | Sign-up list / availability `GET /api/activities/:id/signups`, `/availability`                                                               | `signups:read`                                                           | board/trainer                                                   | Unchanged. Tested: member gets 403.                                                                                                                                                                                                                                                                                                        |
| 12  | Check-in: scan / manual / recent list / name search (`/api/checkin/...`)                                                                     | `signups:manage`, `activities:write`, **committee members, the creator** | delegated door staff can search every member by name            | Delegated door staff (no `signups:read`/`members:read`/`signups:manage`/`activities:write`): name search refused (403 `privacy_mode.restricted`), the "recent" list is empty, `checkedInByName` is null. A QR scan still shows the scanned person's name: they are standing at the door with their own ticket. Privileged staff unchanged. |
| 13  | Public ticket page `GET /api/checkin/tickets/public/:token` (no login)                                                                       | anyone with the link                                                     | first name                                                      | `firstName: null` (the page says "Your ticket"). Contract field became `string \| null`.                                                                                                                                                                                                                                                   |
| 14  | Public ticketing for non-members (other agent, in progress)                                                                                  | anonymous buyers                                                         | n/a                                                             | Ticket buyers are **non-members**; their pages must show only the buyer's own order and never member names or attendee lists. Checked: see "Ticketing" below.                                                                                                                                                                              |
| 15  | Mail: campaigns (bulk)                                                                                                                       | board sends, members receive                                             | one `email_messages` row and one SMTP message per recipient     | Holds already in every path. Made a hard guarantee: the SMTP adapter refuses a `to` with more than one address and strips `Cc`/`Bcc`/`To` from extra headers; `queueEmail` refuses a multi-address `toEmail`. One mail per recipient is stricter than BCC (no shared envelope, per-member unsubscribe).                                    |
| 16  | Mail: campaign test send (up to 5 addresses)                                                                                                 | board                                                                    | one message per address                                         | Unchanged; covered by the same guard.                                                                                                                                                                                                                                                                                                      |
| 17  | Notifications: waitlist promotion, activity cancelled, team training moved/cancelled, signup confirmation (ticket), reminders, payment mails | the recipient                                                            | only the recipient's own first name                             | Unchanged (verified per template: no template variable names another member). Regression test asserts the queued payloads contain no other member's name.                                                                                                                                                                                  |
| 18  | Notification: board invitation (`invite.created`, `inviter_name`)                                                                            | invitee (may not be a member yet)                                        | names the board member who sent it                              | `inviter_name` becomes "het bestuur" / "the board".                                                                                                                                                                                                                                                                                        |
| 19  | Open Graph / share previews (`/api/pwa/shell/...`)                                                                                           | anyone (crawlers)                                                        | association + public activity title/when/where/description      | Never contained member data (tested). In privacy mode the shell also carries `<meta name="robots" content="noindex">`, so a sensitive association is not indexed.                                                                                                                                                                          |
| 20  | Public activities page (anonymous)                                                                                                           | anyone                                                                   | public activities with counts                                   | Unchanged (no names; counts only).                                                                                                                                                                                                                                                                                                         |
| 21  | Public sign-up form `/join`                                                                                                                  | anyone                                                                   | association data only                                           | Consent wording switches to the strict variant (below). No member data.                                                                                                                                                                                                                                                                    |
| 22  | ICS feeds (`/api/calendar/:token.ics`, `/api/activities/:id/calendar.ics`)                                                                   | token holder                                                             | activity title, time, place, description; no ATTENDEE/ORGANIZER | Unchanged (tested: no member names in the feed).                                                                                                                                                                                                                                                                                           |
| 23  | Exports (member export, full export, journal, sign-up CSV, attendance CSV)                                                                   | `members:export`, `settings:manage`, `payments:*`, team staff            | board/staff                                                     | Unchanged: these are board tools. Privacy mode is not a reason to stop the board doing its job; the DPA covers the board's processing.                                                                                                                                                                                                     |
| 24  | Public API `/api/v1` (API keys)                                                                                                              | integrations configured by the board                                     | board-level scopes                                              | Same service rule. A key with `members:read` sees members as before; a key with only `committees:read` gets committee rosters hidden, like a member would. Documented in `docs/public-api.md`.                                                                                                                                             |
| 25  | Webhooks                                                                                                                                     | endpoints configured by the board (`webhooks:manage`)                    | person payloads                                                 | Unchanged: they go to the board's own systems. Documented: an endpoint receiving `person.*` is a processor the association must cover in its DPA.                                                                                                                                                                                          |
| 26  | Tab, invoices, payments (`/me` endpoints)                                                                                                    | the member                                                               | own data only                                                   | Unchanged.                                                                                                                                                                                                                                                                                                                                 |
| 27  | Member photos (public storage URLs)                                                                                                          | whoever gets the URL                                                     | shown on team roster / check-in when photo consent              | The roster no longer hands players other members' photo URLs (row 6); check-in unchanged for privileged staff.                                                                                                                                                                                                                             |
| 28  | Dashboard, profile, payments, sidebar (web)                                                                                                  | the member                                                               | own name only                                                   | Unchanged.                                                                                                                                                                                                                                                                                                                                 |

Not built yet, and so not covered: duty rosters (item 3), bar tablet "find a member by name or
photo" (item 7, will need the same `canSeeMembers` check), resource bookings (item 5). The doc
for each must apply this rule.

### Ticketing

Ticket buyers (REQUIREMENTS item 2) are non-members and anonymous. The buyer pages and the
buyer's QR ticket may show the buyer's own name/email from their own order; they must never
list other buyers or members, and the public activity page keeps showing counts only. Members
who buy through the member route get the member ticket (row 13).

## Consent wording

The sign-up form's terms checkbox has two variants (`join` namespace):

- standard: "I agree that {{name}} stores my details to run my membership."
- strict: explicit consent under art. 9(2)(a): "I explicitly consent to {{name}} processing my
  details, including the fact that I am a member. I understand that membership may reveal
  sensitive information about me, that only the board can see who the members are, and that
  I can withdraw by resigning."

Plus a matching privacy line under the form. `strictConsent` defaults to **on** when privacy
mode is switched on (and off when it is switched off), and the board can set it separately.

## Data model

`tenants.privacy_mode JSONB NULL` (migration `20261112200000_privacy_mode`), like
`member_field_policy` and `modules`: null = off and standard wording.

```json
{
  "enabled": true,
  "strictConsent": true,
  "changedAt": "2026-11-12T10:00:00.000Z",
  "changedById": "<member uuid>"
}
```

Read by `loadPrivacyMode(tenantId)` (one primary-key lookup through the system client; not
cached, so switching it on takes effect on the next request in every process).

## API

| Method | Path                    | Permission        | Body / result                                                                                                                                                                                       |
| ------ | ----------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/settings/privacy` | `settings:manage` | `PrivacyModeView { enabled, strictConsent, changedAt, changedByName }`                                                                                                                              |
| PUT    | `/api/settings/privacy` | `settings:manage` | `{ enabled, strictConsent?, confirm? }`; `confirm: true` is required whenever `enabled` changes (`privacy_mode.confirmation_required`). Audited as `tenant.privacy_mode_updated` with before/after. |

Bootstrap (`GET /api/tenant/bootstrap`) gains `privacy: { mode, strictConsent }` so the SPA
can adapt wording before login. New error code `privacy_mode.restricted` (403).

Other response changes (additive): committee detail `membersHidden`, team detail
`rosterHidden`, public ticket `firstName: string | null`. The public API (`/api/v1`) shape does
not change, so `docs/openapi.json` is unaffected.

## UI

- `/admin/settings`: a "Privacy" card under the existing cards with the current state, an
  explanation of what changes (list of the surfaces above in plain words), the strict-wording
  switch, and a turn on/off button that opens a confirmation dialog (on: "I understand that
  members will no longer see each other"; off: warns that rosters become visible again). Shows
  who changed it and when. 390 px: the card stacks, buttons full width.
- Committee page: "Who is on this committee is only visible to the board." when hidden.
- Team page roster: "Teammates are only visible to the staff in this association." when hidden.
- Sign-up form: strict wording when `bootstrap.privacy.strictConsent`.
- nl + en strings in `admin-settings`, `committees`, `teams`, `join`.

## Test plan

`packages/core/tests/privacy-mode.integration.test.ts`, one tenant, each surface asserted
with the mode **off** (member sees the other member) and **on** (they do not), board always:

1. settings: toggle needs confirmation, is audited, bootstrap reflects it, strict default.
2. committee roster (member, seat holder, board).
3. team roster (player vs captain vs board) and candidate search (team-only trainer).
4. activity detail and sign-up list carry no other member.
5. check-in: delegated committee door staff search / recent / public ticket name.
6. groups and member directory refuse a member.
7. ICS feed and share shell contain no member names; shell is `noindex` when on.
8. mail: a campaign to N members yields N messages with one recipient each; the SMTP
   adapter refuses multi-recipient `to` and strips Cc/Bcc headers; notification payloads
   (waitlist promotion, cancellation, team mail, signup confirmation) carry no other name;
   invite mail says "the board".
9. public API: a `committees:read`-only key gets the roster hidden; a `members:read` key not.

Playwright `apps/web/e2e/privacy-mode.spec.ts` (390 px): the board turns the mode on through
the confirmation dialog; a member opens a committee page and sees the hidden notice instead of
names; the board turns it off again.
