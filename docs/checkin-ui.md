# QR check-in: web UI

Plan written before building (2026-11-12). The backend is described in
`docs/mvp-progress.md` ("QR check-in (2026-11-04)"); contracts in
`packages/contracts/src/checkin.ts`, routes in
`apps/api/src/modules/checkin.routes.ts`.

## Plan

### Pages

| Route            | Shell                    | Who                                          | What                                                                                                                                                                                 |
| ---------------- | ------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/ticket/$token` | none (bare, full height) | anyone with the link, signed out too         | First name, activity, when/where, party size, big QR, state banner (valid / checked in / waitlisted / cancelled / activity cancelled).                                               |
| `/tickets`       | member                   | signed-in member                             | Own tickets (`GET /checkin/tickets/me`, cached for offline), one card per ticket with the QR, "open full screen" link to `/ticket/...`.                                              |
| `/scan`          | full screen, no shell    | signed-in; list decides                      | "Activities I can run" (`GET /checkin/activities`). One item opens it directly. Empty state explains why.                                                                            |
| `/scan/$id`      | full screen, no shell    | signed-in; the API decides (404 = not yours) | Camera scanner, result overlay, counters, manual code entry, name search / walk-in, walk-in guest counter, recent check-ins with headcount correction and undo, offline queue badge. |

Activity page (`/activities/$id`): "Show ticket" button (dialog with QR) once
signed up and not on the waitlist. Run page (`/admin/activities/$id`): live
counter card (polls `GET /checkin/activities/:id` every 10 s) with a "Scan
tickets" button; hidden when the API says this person cannot check in there.

Navigation: "Tickets" (member section) shown when the member holds a ticket,
"Scan tickets" shown when `GET /checkin/activities` returns at least one
activity. Both are API answers, so permissions and committee seats decide,
never role names.

### Components (all in `apps/web/src/features/checkin/`)

- `api.ts`: query keys under `['t', tenant, 'checkin', ...]`, queries and
  mutations for every endpoint; `useCheckInNavFlags()` for the shell.
- `lib/result.ts`: generic reading of a scan result (`personName`, `tone`,
  outcome label with fallback for unknown outcomes, `canAdjust`/`canUndo`
  only when a `signupId` is present). Never assumes `member` is set, so
  public-ticket results from the ticketing work render as well.
- `lib/scan-queue.ts`: the offline queue (`lib/offline-queue.ts`, IndexedDB),
  one queue per activity, replayed on `online` and every 30 s.
- `components/ticket-qr.tsx`: QR as inline SVG via `qrcode` (rendered locally).
- `components/camera-scanner.tsx`: `qr-scanner` wrapper (back camera, pause
  while a result is on screen, same-code debounce, torch toggle when present,
  clear error when there is no camera or permission is denied).
- `components/scan-result.tsx`: the big full-screen result (green / amber /
  red), name, outcome, party size with -/+ correction, payment note, undo,
  "Next" (auto-dismisses a green result after 2.5 s).
- `components/counter-bar.tsx`, `manual-checkin-sheet.tsx`, `walk-in-guests.tsx`,
  `recent-list.tsx`, `ticket-button.tsx`, `live-checkin-card.tsx`.
- `locales/{en,nl}.json`: own `checkin` namespace (nav labels are the only
  strings added to the shared `nav` files).

### API calls

`GET /checkin/tickets/me[?activityId]`, `GET /checkin/tickets/public/:token`,
`GET /checkin/activities`, `GET /checkin/activities/:id`,
`GET /checkin/activities/:id/search?q`, `POST .../scan`, `POST .../manual`,
`PATCH .../signups/:signupId`, `DELETE .../signups/:signupId`,
`POST .../walk-in-guests`.

### Offline

A scan that fails with a network error, 5xx or 429 goes into the queue and the
screen says "Saved, will be sent" (amber, no name: the server has not checked
the code). The top bar shows the pending count; replays happen on reconnect
and every 30 s, and each replayed result is reported as a toast. Scans are
idempotent server-side, so a replay of a scan that did reach the server is
harmless. Walk-in guest +/- is queued too (relative deltas); a delta whose
request reached the server before the network died would be counted twice,
which is accepted for a head count. Manual search needs the network and says so.

### Open gaps found while planning

1. `apps/web/nginx/snippets/security-headers.conf` sends
   `Permissions-Policy: camera=()`, which blocks the scanner in production.
   Fix: `camera=(self)`.
2. No endpoint tells the run page whether the viewer may check in; the summary
   endpoint answering 404 is used as that signal (no backend change).
3. Headcount correction and undo need a `signupId`; results without one
   (future public tickets) show the result only.

## Status (2026-11-12, built)

Built as planned, in `apps/web/src/features/checkin/` (routes, api, pages,
components, `lib/`, `locales/{en,nl}.json`). Differences from the plan:

- The contracts gained `TICKET_NOT_PAID` / `TICKET_CANCELLED` outcomes,
  `CheckInResult.ticket` (`holderFirstName`, `ticketTypeName`) and a nullable
  `PublicTicketView.firstName` (privacy mode) while this was being built. The
  scanner shows the ticket holder's name and ticket type; unknown outcomes
  fall back to the server's `tone` and a readable label; the ticket page says
  "Your ticket" when the first name is withheld.
- The scanner has a "type code" fallback (also what the Playwright spec uses,
  since headless Chromium has no camera).
- A plain green for one person closes itself after 2.5 s; parties and
  anything amber/red wait for "Next".
- Run page: the live card shows only in the run page's "live" window (2 h
  before start to 3 h after the end); the scanner list itself covers -6 h to
  +36 h.

Not done: camera scanning is verified only by build, not in a real browser
with a camera (headless has none); the walk-in guest delta can double count
when a request reached the server before the connection dropped (accepted);
a queued scan is sent only while the app is open somewhere on that phone.
