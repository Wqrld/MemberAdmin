# shadcn/ui component shortlist

Part 3 of the frontend plan: which shadcn components cover which page families.
Names verified against the live registry (`npx shadcn@latest search @shadcn -t
ui`), not from memory — this is the current generation with `Field`, `Empty`,
`Spinner`, `Combobox`, `InputGroup` and `ButtonGroup`, where toasts come from
`sonner` and there is no `toast` item.

Companion documents: [page inventory](./frontend-pages.md),
[architecture](./frontend-architecture.md), [build order](./frontend-build-order.md).

---

## 0. Two setup decisions

**Base: Radix.** The registry ships both a Radix and a Base UI variant; they
differ in real API (`asChild` vs `render`, and a few component shapes). Radix has
the larger body of examples and community registries, and it is what `sonner`
pairs with. Pick it once at `init` — switching later means re-adding every
component.

**Style/preset:** any of the named presets (`nova`, `vega`, …) works, because
every brand colour is overridden at runtime by the theme pipeline
(architecture §6). Choose on the neutral/radius/typography feel, not the accent
colour — the accent will never be seen.

---

## 1. Foundation — add at scaffold time

`button` · `card` · `badge` · `separator` · `skeleton` · `spinner` · `alert` ·
`empty` · `sonner` · `tooltip` · `dropdown-menu` · `avatar` · `scroll-area` ·
`tabs` · `item` · `kbd`

These appear on essentially every page. `empty` and `spinner` are what make the
conventions in architecture §9 real components rather than a written intention,
and `item` is the primitive the mobile card-list degradation is built from.

---

## 2. App shell and navigation

| Need                        | Components                                                                    |
| --------------------------- | ----------------------------------------------------------------------------- |
| Admin sidebar               | `sidebar` (start from block `sidebar-07`, icon-collapsible)                   |
| Mobile nav                  | `sheet` (admin) — member bottom bar is a small custom component over `button` |
| Location                    | `breadcrumb`                                                                  |
| Public site header          | `navigation-menu`                                                             |
| User menu, row actions      | `dropdown-menu`, `avatar` (always with `AvatarFallback`)                      |
| Command palette             | `command` inside `dialog`, `kbd` for shortcut hints                           |
| Section switching in a page | `tabs`                                                                        |

The sidebar is generated from `me.permissions`, so the same component renders a
genuinely different tree for a treasurer and a trainer.

---

## 3. List-heavy admin pages

Covers `/admin/members`, `/admin/activities`, `/admin/campaigns`,
`/admin/audit`, `/admin/exports`, `/admin/settings/api-keys`,
`/admin/settings/webhooks`, `/admin/sponsors`, `/admin/finance/tiers`,
`/admin/groups`, `/admin/roles`, `/admin/custom-fields`.

| Need                          | Components                                                                                                                                                             |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The table itself              | `table` + `@tanstack/react-table` (the shadcn "data table" is a documented pattern, not a registry item — build `<DataTable>` once)                                    |
| Mobile degradation            | `item` inside the shared `<ResponsiveList>`                                                                                                                            |
| Status, counts, tags          | `badge`                                                                                                                                                                |
| Row selection                 | `checkbox`                                                                                                                                                             |
| Row actions                   | `dropdown-menu`                                                                                                                                                        |
| Search box                    | `input-group` (`InputGroupInput` + icon addon + clear button)                                                                                                          |
| Enum filters                  | `toggle-group` for 2–5 options (activity status), `combobox` above that (member status is seven values, groups and committees are unbounded)                           |
| Date-range filter             | `calendar` inside `popover`                                                                                                                                            |
| View switches (list/calendar) | `button-group`                                                                                                                                                         |
| Loading                       | `skeleton` rows matching the real column widths                                                                                                                        |
| Nothing to show               | `empty` — with the two variants from architecture §9                                                                                                                   |
| Paging                        | **Not `pagination`.** The API is cursor-paginated (`nextCursor`), so numbered pages are unrepresentable. Two `button`s, or infinite scroll on the member-facing lists. |

That last row is a genuine constraint people get wrong: `paginationSchema` has
`cursor` and `limit`, no offset and no total count, so any UI implying "page 7 of
23" cannot be built.

---

## 4. Every create/edit form

The forms rule from the shadcn guidance applies throughout: layout is
`FieldGroup` + `Field`, never a `div` with `space-y-*`.

| Need                      | Components                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| Form wiring               | `form` + `field` (react-hook-form + `zodResolver` over the contract schema)                        |
| Text, long text           | `input`, `textarea`                                                                                |
| Choice                    | `select` / `native-select` (mobile-friendly), `radio-group`, `checkbox`, `switch`                  |
| 2–7 options               | `toggle-group`                                                                                     |
| Searchable entity picking | `combobox` (member picker, committee, group, tier)                                                 |
| Money, URLs, slugs        | `input-group` with an addon (`€`, `https://`, `.yourdomain.com`)                                   |
| Dates and datetimes       | `calendar` in `popover`                                                                            |
| Grouped booleans          | `field` → `FieldSet` + `FieldLegend` (role permissions, webhook event types, custom-field options) |
| Ordering                  | `slider` only where a number is meant; drag-reorder is custom (`dnd-kit`) for `position` fields    |
| Validation state          | `data-invalid` on `Field`, `aria-invalid` on the control                                           |

---

## 5. Screen-specific picks

**`/login/mfa` and MFA enrolment** — `input-otp` is exactly the six-digit control
this needs, with auto-submit on completion. Enrolment adds `card` for the QR
panel, `input-group` for the copyable base32 secret, and `alert` for the
"recovery codes are shown once" warning.

**`/admin/roles` permission matrix** — `collapsible` per permission domain,
`FieldSet` + `checkbox` per permission, `badge` showing the count per role, and
`tooltip` carrying the one-line explanation of what each permission unlocks. This
screen justifies the whole permission-gated design, so it should be the most
carefully built of the CRUD pages.

**Activity form** — `tabs` (details / signup rules / audience), `calendar` +
`popover` for the four datetime fields, `input-group` for the price,
`toggle-group` for visibility, `combobox` for committee and audiences. The
audience section only mounts for `RESTRICTED`.

**Series builder** — `select` for frequency, `toggle-group` (multiple) for
weekdays, `calendar` for the until date, and a `card` listing the first ~10
generated occurrences with a total count. Uses the `rrule` package to build and
preview the string that `createActivitySeriesSchema` demands.

**Run an activity (`/admin/activities/:id`)** — `tabs` (registered / waitlist /
availability), `item` rows with a large `checkbox` for attendance, `progress` for
capacity, `drawer` for a member quick-view on mobile, `alert-dialog` for cancel
(stating how many people will be emailed). Mobile-first, per architecture §8.

**Approvals queue** — `card` per applicant, `badge` for verification state,
`button-group` for approve/reject, `alert-dialog` capturing the rejection reason,
`kbd` hints for keyboard-driven review.

**Branding editor** — `resizable` (controls | live preview), `aspect-ratio` for
logo and banner previews, `alert` for the computed contrast warning, and a small
custom colour control (`input[type=color]` + hex `input-group`) since the
registry has no colour picker.

**Campaign composer** — `tabs` (compose / audience / preview), `attachment` for
the attachment chips, `alert-dialog` before send showing the exact recipient
count from `POST /campaigns/preview`. The WYSIWYG itself is **not** a shadcn
component: TipTap is the recommendation, and it is a real added dependency — flag
it, and note that MVP only needs plain-ish announcements, so the rich editor can
wait for Phase 4.

**Audit log** — `table` with `collapsible` rows expanding into a custom
`<FieldDiff>` built from `item` + `badge`, rendering the `before`/`after` JSON as
changed fields rather than raw blobs.

**Payments and finance** — `card` summaries, `table`, `badge` for charge status,
`alert-dialog` for refunds, `chart` (Recharts) for the Phase 4 financial
reports. Charts stay parked until the aggregate endpoints exist (gaps #1–#3).

**Public landing** — `aspect-ratio` for the banner, `card` for activity previews,
`carousel` for sponsors if there are several, `navigation-menu` for the header.

**Provisioning (`/start`)** — `card`, `field`, `input-group` with a
`.yourdomain.com` suffix addon and a live availability indicator, `spinner`
inline while the slug check debounces.

---

## 6. Overlays: which one, when

- `dialog` — create something small, from a list page.
- `sheet` — edit in context without losing the list (desktop).
- `drawer` — the same, below `md`.
- `alert-dialog` — anything destructive or irreversible, at every breakpoint.
- `popover` — pickers and secondary controls.
- `hover-card` — member preview on hover in tables (desktop only; it has no touch
  equivalent, so never put anything essential in one).

---

## 7. Non-shadcn dependencies this implies

Each one is a deliberate addition, listed so none of them arrives by accident:

| Package                                    | For                                         | Phase |
| ------------------------------------------ | ------------------------------------------- | ----- |
| `@tanstack/react-router`                   | routing, typed search params                | 0     |
| `@tanstack/react-table`                    | the data table                              | 0     |
| `react-hook-form`, `@hookform/resolvers@3` | forms against the zod v3 contracts          | 0     |
| `react-i18next`, `i18next`                 | en/nl                                       | 0     |
| `culori`                                   | hex → OKLCH theme derivation, contrast math | 0     |
| `lucide-react`                             | icons (shadcn default)                      | 0     |
| `qrcode`                                   | TOTP QR rendered locally, never remotely    | 3     |
| `rrule`                                    | recurrence build + occurrence preview       | 2     |
| `dnd-kit`                                  | drag-reorder for `position` fields          | 2     |
| `@tiptap/*`                                | campaign WYSIWYG                            | 4     |
| `recharts`                                 | via `chart`, financial reports              | 4     |

Deliberately **not** included: a date library (`Intl` plus the activity's own
`timezone` covers it), a state manager (TanStack Query plus router search params
is the state), and a form-state library beyond react-hook-form.

---

## 8. Blocks worth starting from

- `sidebar-07` — icon-collapsible admin shell, closest to what the admin area
  needs.
- `login-05` — email-only login page, which is precisely the magic-link flow.
- `dashboard-01` — reference for wiring sidebar + cards + data table together.

Treat these as references: they are written for Next.js, so imports and any
server-component assumptions need adapting for the Vite SPA, and every added
file should be read before it is trusted.
