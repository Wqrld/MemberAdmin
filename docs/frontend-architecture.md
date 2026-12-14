# Frontend architecture

Part 2 of the frontend plan. The stack is fixed by `ARCHITECTURE.md` — React SPA,
Vite, Tailwind, TanStack Query, shadcn/ui, its own container — and is not
re-litigated here. What follows is everything that stack leaves open.

Companion documents: [page inventory](./frontend-pages.md),
[component shortlist](./frontend-components.md),
[build order](./frontend-build-order.md),
[gaps and decisions](./frontend-open-questions.md).

---

## 1. Hosting topology, and why it decides most of the rest

The API resolves the tenant from `req.hostname` alone
(`packages/core/src/tenancy/tenant-resolver.ts`) — a custom domain in
`tenant_domains`, or `<slug>.<ROOT_DOMAIN>`. **No endpoint accepts a tenant id
from the client.** Three consequences run through the whole frontend:

- there is no tenant id in any URL, no tenant switcher, and no tenant parameter
  in any request;
- the SPA must be served from the association's own hostname, so the session
  cookie is first-party;
- switching associations is a full page load by definition, which is why the
  cache can be scoped simply (§4).

### Production

One ingress per tenant hostname, routing **by path**:

| Path                                                              | Upstream                                            |
| ----------------------------------------------------------------- | --------------------------------------------------- |
| `/api/*`, `/provisioning/*`, `/webhooks/*`, `/healthz`, `/readyz` | API container                                       |
| everything else                                                   | web container (nginx, SPA fallback to `index.html`) |

Same origin, so the `ma_session` cookie (`httpOnly`, `sameSite=lax`) is
first-party and the CORS config in `app.ts` is never exercised in production —
it stays as defence in depth, not as the mechanism.

### Development

`.env` already sets `ROOT_DOMAIN=localhost` and
`APP_URL_TEMPLATE=http://{tenant}.localhost:5173`, with the API on `:3000`. So
the dev setup that matches production is a **Vite proxy with `changeOrigin`
left at its default `false`**:

```ts
// apps/web/vite.config.ts
server: {
  host: true,
  port: 5173,
  proxy: {
    '/api': 'http://localhost:3000',
    '/provisioning': 'http://localhost:3000',
  },
}
```

Because `changeOrigin` is false, the proxied request keeps
`Host: demo.localhost:5173`; `normaliseHost` strips the port and resolves
`demo.localhost` → tenant `demo`. Browsers resolve any `*.localhost` name to
loopback (RFC 6761), so `http://demo.localhost:5173` works with no `/etc/hosts`
entry. Everything is same-origin in dev exactly as in production: no CORS, no
`SameSite` surprises, no `credentials` special-casing that only exists locally.

**Do not** point the SPA at `http://localhost:3000` directly — that sends
`Host: localhost`, which has no slug in front of it and fails tenant resolution.

### Two modes of the same bundle

`POST /provisioning` lives on the root domain, outside `/api`, and (per your
decision) inside this SPA. The bundle therefore boots in one of two modes:

```
GET /api/tenant/bootstrap  (<HostGate>, app/tenant.tsx)
  → { kind: "platform", rootDomain }: platform mode: marketing + /start, no tenant, neutral theme
  → { kind: "association", rootDomain, … }: tenant mode: bootstrap gate, branding, the other pages
```

The API decides, because it owns `ROOT_DOMAIN` and the custom domains: the root
domain (and `www.`) is answered before tenant resolution, every other host gets
the association bootstrap. The root domain comes with both answers and is kept
in `lib/platform.ts` for cross-host links, so nothing is baked into the build and
one image runs on every domain. On an association host the same response seeds
the bootstrap query: still one request per page. A `404 unknown_host` falls
through to the "unknown association" page.

---

## 2. Routing: TanStack Router

**Recommendation: TanStack Router**, code-based route tree (not file-based), with
`lazyRouteComponent` for per-route code splitting.

The deciding factor is search params. Nine admin pages are filtered tables whose
filter state _is_ a contract schema — `memberListQuerySchema`,
`activityListQuerySchema`, `auditListQuerySchema`, `campaignListQuerySchema`,
`apiKeyListQuerySchema`, and the four `*ListQuerySchema`s in `structure.ts`.
TanStack Router validates and types search params per route, so:

```ts
export const membersRoute = createRoute({
  path: '/admin/members',
  validateSearch: memberListQuerySchema, // the contract, unmodified
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(membersQuery(deps)),
  beforeLoad: requirePermission(PERMISSIONS.MEMBERS_READ),
});
```

That one binding gives deep-linkable, back-button-correct, type-safe filter state
whose parsed object is _already_ the exact request payload. With any other router
this is a hand-written hook per table plus a cast.

Secondary reasons: `beforeLoad` is the natural place for the permission guard
(throw a `redirect`), loaders integrate with TanStack Query via
`ensureQueryData` so a route's data is in flight before its component resolves,
and `pendingMs`/`pendingMinMs` remove skeleton flash without hand-rolled timers.

**Trade-off, stated plainly:** React Router v7 is more familiar and has a larger
ecosystem. If the team would rather use it, the plan survives — you write a
`useTypedSearch(schema)` helper (~30 lines) and lose compile-time search-param
types. Nothing else in this document changes.

Code-based over file-based routing so that page components live inside their
feature folder (§3) rather than in a parallel `routes/` tree that mirrors it.

---

## 3. Folder structure: feature-based

```
apps/web/
├── index.html
├── vite.config.ts
├── tsconfig.json                    # extends ../../tsconfig.base.json, overrides lib/types
├── components.json                  # shadcn
└── src/
    ├── main.tsx
    ├── index.css                    # Tailwind v4 + @theme inline token defaults
    ├── app/
    │   ├── router.tsx               # route tree, guards, lazy imports
    │   ├── providers.tsx            # QueryClient, i18n, theme, router
    │   ├── bootstrap-gate.tsx       # blocks first paint on GET /api/tenant/bootstrap
    │   └── layouts/                 # public-layout, member-layout, admin-layout, auth-layout
    ├── lib/
    │   ├── api-client.ts            # fetch wrapper + ApiError normalisation
    │   ├── query-keys.ts            # tenant-rooted key factory
    │   ├── permissions.ts           # usePermissions(), <Can>, requirePermission()
    │   ├── theme.ts                 # branding hex → OKLCH token set, contrast helpers
    │   ├── i18n.ts                  # react-i18next setup, locale resolution
    │   └── format.ts                # money, dates-in-activity-timezone, names
    ├── components/
    │   ├── ui/                      # shadcn output — never hand-edited except on purpose
    │   └── …                        # app-level shared: DataTable, ResponsiveList,
    │                                #   PageHeader, EmptyState, ErrorState, MemberPicker,
    │                                #   MoneyInput, ConfirmDialog, FieldDiff
    └── features/
        ├── auth/  activities/  members/  billing/  committees/  groups/
        ├── roles/  custom-fields/  sponsors/  campaigns/  settings/
        ├── audit/  exports/  calendar/  provisioning/
        └── <feature>/
            ├── api.ts               # queryOptions + mutation hooks for this domain
            ├── schemas.ts           # only where a contract needs extending
            ├── components/          # domain widgets (SignupList, PermissionMatrix…)
            ├── pages/               # route components
            └── locales/{en,nl}.json # i18n namespace, lazy-loaded with the route
```

**Why feature-based:** the domain boundaries already exist and agree with each
other three times over — one `packages/contracts/src/*.ts` file, one
`apps/api/src/modules/*.routes.ts` file, and one cluster of `PERMISSIONS` per
domain. A feature folder is the fourth expression of the same boundary, so
"change how committees work" is one directory. Layer-based (`pages/`, `hooks/`,
`api/`, `components/`) would scatter every change across five, and the app is
large enough (52 pages) that this compounds.

The two exceptions are deliberate: `components/ui` is vendor output, and
`lib/` is genuinely cross-cutting.

### One hard import rule

`apps/web` may import `@memberadmin/contracts` and nothing else from the
workspace. `@memberadmin/core` and `@memberadmin/database` pull in Prisma,
ioredis and node builtins and will either break the build or silently bloat it.
Enforce it rather than remember it:

```js
// eslint.config.mjs — apps/web override
'no-restricted-imports': ['error', { patterns: [
  '@memberadmin/core', '@memberadmin/core/*',
  '@memberadmin/database', '@memberadmin/database/*',
]}]
```

---

## 4. Data layer

### Client

One `api-client.ts`: `fetch` with `credentials: 'include'`, JSON in/out, and
non-2xx responses parsed through `apiErrorSchema` into an `ApiError` carrying
`status`, `code`, `details[]` and `requestId`. Every feature's `api.ts` goes
through it; no component calls `fetch`.

### Keys, rooted at the tenant

```ts
const qk = {
  all: (t: string) => ['t', t] as const,
  members: {
    list: (t, params) => ['t', t, 'members', 'list', params] as const,
    detail: (t, id)   => ['t', t, 'members', 'detail', id] as const,
  },
  …
};
```

Rooting every key at `tenantId` (from bootstrap) makes cross-association cache
bleed structurally impossible rather than merely unlikely, and makes
"invalidate everything about members" a single prefix. Since search params are
already validated and normalised by the router (§2), the params object is a
stable, serialisable key segment.

### Defaults

- `staleTime`: 30s for lists, 5min for structure (roles, groups, tiers, custom
  fields — they change rarely and are read by many pages), `Infinity` for
  `bootstrap` and `me`.
- `retry`: none on 4xx, up to 2 on ≥500. A 403 must never be retried.
- `refetchOnWindowFocus: true` for admin lists — boards leave tabs open for days.
- **No cache persistence.** `localStorage`/`IndexedDB` persistence would write
  member PII to disk on shared and public machines. If offline reads are ever
  wanted, that is a separate, deliberate decision.

### Invalidation map

The non-obvious ones are worth writing down once, because they cross features:

| Mutation                                              | Invalidate                                                                                   |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `POST /activities/:id/signups`, `DELETE …/signups/me` | activity detail + activity lists + **`billing.charges.me`** (a paid activity opens a charge) |
| `POST /members/:id/decision`                          | member detail + **all** member lists (status filters) + admin overview counts                |
| `PATCH /members/:id`                                  | member detail + member lists + audit                                                         |
| `POST /activities/:id/publish` / `/cancel`            | activity detail + activity lists (+ member agenda)                                           |
| `POST /billing/payments/manual`, `…/refund`           | member detail + charges + audit                                                              |
| `PATCH /settings`, `PATCH /settings/branding`         | **bootstrap** — then re-run the theme pipeline (§6)                                          |
| sponsor / tier CRUD                                   | own list + **bootstrap** (both appear in the bootstrap payload)                              |
| `POST /campaigns/:id/send`                            | campaign list                                                                                |
| role / group / custom-field CRUD                      | own list; member detail if it could change a member's badges                                 |

Optimistic updates only where they earn it: notification and webhook-active
toggles (plain optimistic with rollback), and **activity signup** — which is the
interesting one. `createSignup` takes a row lock and may legitimately answer
`WAITLISTED` when the member expected `REGISTERED`, so the UI shows an optimistic
"registered", then reconciles from the response to "waitlisted, position 3" with
a toast. Blocking on the request instead makes a 300ms round trip feel like a
failure at a club event on hall wifi.

### Reusing the contract schemas

`@memberadmin/contracts` is `main: src/index.ts` — raw TypeScript whose only
dependency is `zod@^3`. It is browser-safe as-is: alias it in `vite.config.ts`
and add it to `optimizeDeps.exclude` so edits hot-reload instead of being
pre-bundled.

- **Forms**: `react-hook-form` + `@hookform/resolvers@3` (`zodResolver`) against
  the contract schema directly. `createActivitySchema`'s `superRefine`
  invariants — end-before-start, paid-without-price, restricted-without-audience
  — then fire client-side with the same messages the API would return.
- **Types**: form state is `z.input<typeof schema>`, submit payload is
  `z.output<…>`. This matters here: the contracts use `.default()` and
  `z.coerce.date()` heavily, so input and output types genuinely differ.
- **Extend, never duplicate**: `memberSelfEditableSchema.partial()` for the
  profile PATCH, `uploadFileSchema.extend({filename, contentType})` for uploads.
  A duplicated schema is a schema that will drift.
- **Server-side field errors** map straight back:
  `error.details.forEach(d => form.setError(d.path, { message: d.message }))`.

---

## 5. Auth and session handling

The session cookie is `httpOnly`, so **the SPA cannot observe its own auth
state**. `GET /api/auth/me` is the single source of truth; it returns
`CurrentUser` with `permissions`, `roles`, `mfaEnabled` and `mfaSatisfied`.
Cached with `staleTime: Infinity` and invalidated only by login, logout, MFA
changes and password changes.

### Guards

`beforeLoad` on each protected route ensures the `me` query, then:

1. no session → `redirect('/login?redirectTo=' + href)`;
2. `mfaEnabled && !mfaSatisfied` → `redirect('/login/mfa')`;
3. route declares a permission not in `me.permissions` → the 403 route.

Because the guard is async and the cookie is opaque, guards resolve before the
route component renders — there is no "flash of admin UI" to suppress.

### The one non-obvious status mapping

`requireAuth` returns **403 with `code: 'mfa_required'`**
(`apps/api/src/middleware/auth.ts:71`), not 401. The api-client interceptor must
therefore branch on `code`, never on status alone:

| Response                       | Behaviour                                             |
| ------------------------------ | ----------------------------------------------------- |
| `401 unauthenticated`          | drop `me`, redirect to `/login` with `redirectTo`     |
| `403 mfa_required`             | redirect to `/login/mfa` — **not** a logout           |
| `403 missing_permission`       | 403 page; keep the session; never log out             |
| `404 unknown_host` (bootstrap) | "unknown association" page                            |
| `429 rate_limited`             | toast using `retryAfterSeconds`, keep the form filled |
| `404` on a detail route        | route-level not-found, not a toast                    |

### Flows

- **Magic link** — `/login` posts to `/api/auth/login/link` and always shows
  "check your inbox" (the API always 202s, deliberately). The emailed URL lands
  on `/auth/callback?token=…`, which posts to `/api/auth/login/token` and
  navigates to the **server-supplied** `redirectTo`.
- **Password** — the `/login` password tab renders only when
  `bootstrap.features.passwordLogin` is true.
- **MFA** — enrol returns `otpauthUrl`, secret and recovery codes; render the QR
  locally with `qrcode` (never a remote QR service — that would leak the TOTP
  secret), then confirm. `/login/mfa` uses `InputOTP` with auto-submit.
- **Password change/reset** — the API revokes all other sessions, so after
  success refetch `me` and say so explicitly: "you've been signed out on other
  devices".
- **Logout** — POST `/api/auth/logout`, then `queryClient.clear()`. Clear, not
  invalidate: the cache holds other members' personal data.

For conditional UI inside a page, `usePermissions()` and a `<Can permission>`
wrapper. Routing is the router's job; `<Can>` is for hiding a button.

---

## 6. Theming

Branding arrives as three hex values plus image URLs and `welcomeText`
(`GET /api/tenant/bootstrap`). Turning three colours into a coherent, readable,
dark-mode-capable theme is real work, and it is a hard requirement, so it gets a
dedicated module (`lib/theme.ts`) rather than a few inline styles.

### Pipeline

1. **Compile-time defaults.** Tailwind v4 `@theme inline` in `index.css` defines
   the full shadcn token set in neutral slate. The app is never unstyled and
   never flashes the wrong brand colour.
2. **Runtime override.** After bootstrap resolves, convert each hex to OKLCH
   (`culori`, tree-shaken), then derive the token set:
   - `--primary` — brand hue, lightness clamped into a band that can carry white
     or near-black text;
   - `--primary-foreground` — whichever of white/near-black wins the contrast
     ratio, computed, not assumed;
   - `--secondary`, `--accent`, `--muted`, `--ring`, `--sidebar-*` — derived from
     the same three hues by fixed lightness/chroma offsets.
     Written with `documentElement.style.setProperty`, so every shadcn component
     re-themes with no component-level knowledge of branding.
3. **Dark mode.** Same hues, lightness mirrored through a fixed ramp; `.dark` on
   `<html>`, sourced from a localStorage override falling back to
   `prefers-color-scheme`. Per the shadcn rules, components use semantic tokens
   only — no `dark:` colour overrides anywhere in feature code.
4. **Identity.** Document title and favicon from bootstrap. (Gap #14:
   `faviconUrl` is currently hard-coded `null` server-side.)

The same derivation function powers the contrast warning in
`/admin/settings/branding` — the editor warns with the exact numbers the runtime
will use, so "this yellow will be unreadable" is demonstrated rather than
asserted.

Images (`logoUrl`, `bannerUrl`, sponsor images) come from the storage adapter's
public URL; wrap them in `AspectRatio` to keep the landing page from shifting as
they load.

---

## 7. Internationalisation

**Decision: English is the default; Dutch is a first-class second language.**
Both from day one — retrofitting i18n across 52 pages is materially worse than
paying for it up front.

`react-i18next`, one namespace per feature, lazy-loaded with the route chunk so
the member-facing bundle never carries admin strings.

**Language resolution**, first match wins:

1. explicit user choice (localStorage);
2. the signed-in member's `locale` (from `GET /api/members/me`);
3. `bootstrap.locale` — the association's own setting;
4. `navigator.language`;
5. `en`.

Note that `createTenantSchema` defaults a new association's locale to `nl-NL`, so
a Dutch association's members will see Dutch by default while the platform
default stays English. That is the intended outcome of your decision, but it is
worth knowing it comes from a server-side default, not a client one.

**Formatting** is `Intl`, not a date library: money from `*Cents` + the ISO
currency code, dates via `Intl.DateTimeFormat`. The rule that will otherwise
cause bugs: **activities carry their own IANA `timezone`** — always format with
`timeZone: activity.timezone`, and label the zone when it differs from the
viewer's. Never let the browser's zone silently reinterpret a wall-clock time
the trainer typed.

**Server strings are English-only** — contract messages, `AppError` messages and
the email templates in `packages/core/src/email/templates.ts`. Two mitigations,
one flag:

- map `error.code` → a localised string in the `common` namespace, falling back
  to the server's `message` for codes not yet mapped;
- call `z.setErrorMap()` at startup so zod's _built-in_ issues (required, too
  small, invalid email) are localised without touching contracts.

The flag: custom `message:` strings written into the contracts ("Use at least 12
characters", "A paid activity needs a price") stay English unless mapped by
field path client-side. Fully localised validation would mean message _keys_ in
`packages/contracts` — a backend change, so it is listed as a decision rather
than worked around. Localised transactional email is the same story.

URLs stay English (`/admin/members`). Everything meaningful is behind a login, so
there is no SEO argument for localised paths, and unlocalised paths keep routing
and bug reports simple.

---

## 8. Mobile

You said mobile matters, so it is a first-class constraint rather than a
responsive afterthought:

- **Every page works to 360px.** Test matrix 360 / 768 / 1280.
- **Admin shell**: `Sidebar` collapses to a `Sheet` below `md`.
- **Every admin table** degrades to a stacked card list below `md` through one
  shared `<ResponsiveList>` that consumes the same column definitions as
  `<DataTable>` — written once, not per page.
- **Member pages get a bottom nav bar** on mobile (dashboard / agenda / payments
  / profile) instead of a hamburger. Members do three things; a hamburger hides
  all of them behind a tap.
- **`/admin/activities/:id` is designed mobile-first** — it is used standing up
  in a sports hall. Attendance toggles are ≥44px, optimistic, batched into one
  request, and reachable one-handed.
- **`Drawer` replaces `Dialog`** below `md` for quick actions; `AlertDialog`
  stays a dialog everywhere because destructive confirmations should feel
  interruptive.
- The approvals queue and finance screens are fully usable on a phone — the
  queue in particular is a "on the tram after a board meeting" task.

_Suggestion (not requested):_ a web app manifest plus install prompt is roughly
an afternoon and makes the member-facing app feel native on a phone home screen.
Full offline support is **not** proposed — the data is too write-heavy and too
sensitive to cache on device.

---

## 9. Loading, empty and error conventions

Defined once here; no page invents its own.

**Loading.** Route-level skeletons that match the final layout, built from
`Skeleton`. `Spinner` appears only inside a button or an inline refetch, never
as a full-page state after first paint. Route `pendingMs` / `pendingMinMs`
prevent both flash and jank on fast connections.

**Empty.** The `Empty` component, always carrying the action that resolves it
("No activities yet → Create the first one"). Distinguish two cases explicitly:
_nothing exists yet_ (offer creation) versus _nothing matches these filters_
(offer "clear filters"). Conflating them is the single most common way a data
table feels broken.

**Error.** A route error boundary renders `ErrorState`: a message from the code
map, the `requestId` in small print, and a retry. Mutation failures raise a
`sonner` toast; field-level failures go back onto the form via `details[].path`
rather than into a toast, where they cannot be acted on.

**Destructive actions.** `AlertDialog` stating the consequence in full ("this
will email 143 members"), with a typed confirmation for irreversible ones
(anonymise a member).

**Toasts.** Success toasts only when the action leaves no visible trace —
settings saved, campaign sent, key revoked. If the UI already changed, the toast
is noise.

---

## 10. Build, test, deploy

- New workspace `apps/web` (the root `package.json` already globs `apps/*`).
  React 19 + Vite 6 + TypeScript.
- `apps/web/tsconfig.json` extends `tsconfig.base.json` but **must override two
  fields**: `lib` (the base is `["ES2023"]` — add `DOM`, `DOM.Iterable`) and
  `types` (the base is `["node"]` — drop it, add `vite/client`).
- Tailwind v4 via `@tailwindcss/vite`; shadcn init with the Radix base (see the
  component doc for that choice).
- Multi-stage Dockerfile mirroring the existing API image: build with npm
  workspaces, serve `dist` from nginx with SPA fallback, hashed assets
  `immutable`, `index.html` `no-store`.
- Add web build/lint/typecheck jobs to CI alongside the api and worker image
  builds (now the `web` job in `.github/workflows/ci.yml`).
- Unit tests: Vitest + Testing Library (the root already runs Vitest).
  E2E: Playwright as `ARCHITECTURE.md` specifies — and the E2E suite should
  drive **two** tenant hostnames, because tenant isolation is the property most
  worth proving from the outside.
