# Activity tab: web UI plan (2026-11-12)

REQUIREMENTS.md "association scan" item 1 (tab part) and "Daily-use additions" item 3.
Backend: `services/tab-service.ts`, `tab-items.ts`, `finance/tab-schedule.ts`,
contracts `tab.ts`, API `/api/billing/tab/*`, `GET /api/billing/journal`.

## Pages and where they live

| Surface                | Route                                     | Feature folder                                  | Gate                                                                       |
| ---------------------- | ----------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------- |
| Tab settings card      | `/admin/settings/billing` (existing page) | `admin-finance/pages/billing-settings-page.tsx` | `settings:manage` (route)                                                  |
| Admin tab overview     | `/admin/finance/tab` (new)                | `admin-finance/pages/tab-page.tsx`              | `payments:read` to see; `payments:manage` for preview, bill now, write-off |
| Journal download       | card on `/admin/finance` (overview)       | `admin-finance/components/journal-download.tsx` | `payments:read`                                                            |
| Member "Open tab" card | `/payments` and `/` (dashboard)           | `billing/components/open-tab-card.tsx` (shared) | own data; hidden when `tabMode = OFF` and nothing is on the tab            |
| Signup wording         | activity detail + signup toast            | `activities`                                    | uses `onTab` from `createSignup`, and the member's tab mode before signup  |
| Resign note            | `/profile/resign`                         | `profile/pages/resign-page.tsx`                 | own data; only when the tab is on or not empty                             |

Visibility is decided by permissions (`<Can>`, nav `permission`), and the
`invoicing` module (route prefix `/admin/finance` already maps to it).

## Components

- `billing/api.ts`: `useMyTab()` (`GET /billing/tab/me`).
- `billing/components/open-tab-card.tsx`: items (activity, date, guests, amount,
  "billed in next run" vs "after the activity"), total, next billing date or
  "billed by the board" (MANUAL), collection method (direct debit / pay link),
  below-minimum note. Compact variant for the dashboard.
- `billing/locales/{en,nl}.json`: new `billing` namespace, loaded by the
  payments, home, profile and activities routes (shared member strings).
- `admin-finance/api.ts`: `useTabOverview`, `useMemberTab`, `useActivityTab`,
  `useTabPreview`, `useCreateTabRun`, `useWriteOffTab`, `useDownloadJournal`.
- `admin-finance/pages/tab-page.tsx`: stats, two views (per member / per
  activity) via `ResponsiveList`, member sheet (items + write-off with
  `ConfirmDialog`), activity sheet (debtors with ON_TAB / OPEN / PAID),
  bill-now card (options: include below minimum, send emails; preview first,
  then `ConfirmDialog` stating count, total and emails), run progress (reuses
  `useRun`), run history (`useRuns` filtered on `kind = 'TAB'`).
- Labels: `chargeStatus.*` (incl. `ON_TAB`, `INVOICED`) and `chargeSource.*`
  (incl. `TAB`) in `admin-finance` and `billing` namespaces, both languages;
  a "Tab" badge on tab runs in the dues runs history and on tab invoices.

## API calls

`GET /billing/tab/me`, `GET /billing/tab/overview`, `GET /billing/tab/members/:id`,
`GET /billing/tab/activities/:id`, `POST /billing/tab/preview`,
`POST /billing/tab/runs`, `POST /billing/tab/members/:id/write-off`,
`GET /billing/runs` (history, `kind`), `GET /billing/runs/:id` (progress),
`GET /settings/billing` + `PUT /settings/billing` (tab fields),
`GET /billing/journal?from&to` (CSV as a blob so errors can be shown).

## Gaps found

1. Invoices do not say where they came from, so a tab invoice cannot be labelled
   on `/payments` or the invoice list. Minimal fix: optional `source` (the
   invoice's own charge source) on `InvoiceView`.
2. `GET /billing/runs` has no `kind` filter; the tab page filters the latest 50
   runs client-side. Fine at association scale; noted.
3. The member's tab mode is only readable via `GET /billing/tab/me`, so the
   activity page reads it there before signup (no bootstrap field).
4. Expiry edge (from mvp-progress): tab invoices have no `tierId`, so
   `membership-expiry-service` never warns or expires over them; but a
   partly-paid tab (or manual) invoice made the job skip the member's dues
   entirely. Fixed to only count partly-paid _dues_ invoices, with a test.
