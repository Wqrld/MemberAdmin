# Production mode: only ship what is ready

Status: plan approved and built (2026-12-12); see `docs/mvp-progress.md` "Production mode".

## Goal

A real association must never see a feature we are not sure about. Unfinished
work keeps landing on `master`; production mode decides what is exposed, so
"merged" no longer means "live".

## Model

Every **module** (the existing list in `packages/contracts/src/modules.ts`) and
every **feature** (a new registry for things smaller than a module) gets a
maturity level:

| Level          | Who sees it in production                        | Dev / test |
| -------------- | ------------------------------------------------ | ---------- |
| `stable`       | Everyone                                         | Everyone   |
| `beta`         | Only associations the operator opted in, per key | Everyone   |
| `experimental` | Nobody, not even opted-in associations           | Everyone   |

One flag decides which rules apply:

- `PRODUCTION_MODE` (env, API + worker + SPA bootstrap). **Defaults to `true`
  when `NODE_ENV=production`**, so a missing variable can only hide features,
  never expose them. Defaults to `false` elsewhere, so dev and e2e see
  everything. Setting `PRODUCTION_MODE=false` in production is allowed (e.g.
  a staging host), and the API logs a warning at startup.
- Per association: `tenants.beta_keys text[]` (new column, default empty),
  holding the module and feature keys this association may use while they are
  `beta`. Only the operator sets it, through a CLI
  (`npm run tenant:beta -- <slug> add expenses`, `remove`, `list`), the same
  way `demo:template` works. Association admins cannot change it, and it never
  appears in their UI. Every change is audit-logged (`tenant.beta_changed`).

A hidden module is **off, not deleted**: whatever the association stored is
kept, and the module comes back as soon as it is promoted or opted in. The
same applies to data.

## Proposed classification

The classification is a decision for you to make; this table is the starting
proposal, based on what was verified end to end (see `docs/mvp-progress.md`) and
what still needs real-world proof.

### Modules

| Module           | Level  | Why                                                                                       |
| ---------------- | ------ | ----------------------------------------------------------------------------------------- |
| `activities`     | stable | Core MVP flow, e2e verified                                                               |
| `committees`     | stable | Core MVP                                                                                  |
| `resignations`   | stable | Core MVP, e2e verified                                                                    |
| `memberImport`   | stable | Generic CSV/Excel import verified; the Congressus/Conscribo presets are separate features |
| `invoicing`      | stable | Dues flow verified end to end                                                             |
| `dues`           | stable | Same                                                                                      |
| `sepa`           | stable | pain.008 XSD-validated; still run one file through the bank's validator before go-live    |
| `bank`           | stable | CAMT.053 matching verified                                                                |
| `campaigns`      | stable | Core MVP                                                                                  |
| `onlinePayments` | beta   | Only tested against the fake Mollie; promote after a real test-key payment and refund     |
| `signupPayment`  | beta   | Depends on `onlinePayments`                                                               |
| `ticketing`      | beta   | Depends on `onlinePayments`; handles money from non-members                               |
| `checkin`        | beta   | Never tried with a real phone camera                                                      |
| `tab`            | beta   | New billing model; open edge cases (see progress doc)                                     |
| `teams`          | beta   | Built, no real club has used it                                                           |
| `expenses`       | beta   | Brand new (2026-12-10); pain.001 not yet checked by a bank                                |
| `sponsors`       | beta   | Small, unproven                                                                           |
| `customDomains`  | beta   | Needs the Caddy ingress in production                                                     |
| `publicApi`      | beta   | API surface we commit to supporting; opt in per integrator                                |

### Features (new registry)

Things that live inside a module (or inside the core) and can be unfinished
on their own:

| Feature            | Level        | Gates                                                              |
| ------------------ | ------------ | ------------------------------------------------------------------ |
| `importCongressus` | beta         | The Congressus preset in the import page (confidence medium)       |
| `importConscribo`  | beta         | The Conscribo preset (confidence low)                              |
| `receiptReader`    | beta         | OCR pre-fill on expense receipts (Tesseract/pdf.js)                |
| `pwaInstall`       | beta         | "Install app" menu item, install prompt, offline caching opt-in    |
| `privacyMode`      | beta         | The privacy-mode card in settings (terms text not snapshotted yet) |
| `publicDemo`       | experimental | `/demo` sandbox entry and the landing-page link                    |

New work starts as `experimental` by default. Adding a key is a code change
that gets reviewed like any other.

## Design

### 1. Contracts (single source of truth)

- `ModuleDef` gains `maturity: Maturity`. TypeScript makes it required, so a
  new module cannot be added without choosing a level.
- New `packages/contracts/src/features.ts`: `FEATURE_KEYS`, `FeatureDef { key,
maturity, module?: ModuleKey }`. A feature whose module is hidden or off is
  off as well.
- One pure function decides availability, shared by every layer:

  ```ts
  type Release = { productionMode: boolean; betaKeys: readonly string[] }
  isAvailable(def: { key: string; maturity: Maturity }, release: Release): boolean
  // !productionMode -> true
  // stable -> true; beta -> betaKeys.includes(key); experimental -> false
  ```

- `resolveModules(stored, release)`: the existing resolution (defaults,
  prerequisites), then any unavailable module is forced off. Prerequisites are
  re-applied afterwards, so hiding `onlinePayments` also hides `ticketing` and
  `signupPayment` even if they were opted in.
- `resolveFeatures(modules, release)` returns a `FeatureSet` the same way.

### 2. Core and API (one choke point)

- `TenantContext` already carries the resolved `modules`. Resolve them with
  the release applied inside `toContext` (`tenancy/tenant-resolver.ts`), and
  add `features` next to them. Everything downstream already reads the
  context: `moduleGuard` (API routes, `/v1` included), `assertModule` /
  `isModuleEnabled` in services, the attention counts, and the worker jobs.
- The tenant cache must be invalidated when `beta_keys` changes (the CLI calls
  `invalidateTenantCache`, the same as `module-service` does).
- New `assertFeature(ctx, key)` for API handlers that serve a feature (e.g.
  the import presets endpoint returns only available presets; anything else
  gets 404 `feature_disabled`).
- Bootstrap: `modules` is already sent; add `features`, and leave out every
  unavailable key entirely. The SPA never learns what is hidden.
- **Saving modules must not overwrite hidden ones.** `PUT /settings/modules`
  merges the request into the stored set: a hidden key keeps its stored value
  whatever the client sends, and trying to switch a hidden key _on_ answers
  409 `module_unavailable`. Without this, the settings page would silently
  store `false` for every hidden module the first time someone saves.
- `GET /settings/modules` lists only available modules.
- Webhooks: event types owned by an unavailable module are not offered and
  are not delivered. This needs an event → module map in `events.ts`.
- System email templates owned by a hidden module disappear from the
  templates list, and those emails are never sent (their trigger is behind the
  module anyway; the map makes the list consistent).
- **Retention and cleanup jobs keep running regardless.** For example,
  `purge-ticket-buyers` and the hold expiry must still remove personal data
  for an association whose `ticketing` was hidden after use. Every
  maintenance job gets a one-line decision in code: gated by the module, or
  always runs.

### 3. SPA

- `useModule` already drives the sidebar, mobile nav, command palette,
  section nav, dashboard links and the router (`app/modules.ts`). Add
  `useFeature(key)` and a `<Feature name="…">` wrapper that renders nothing
  when off.
- Fix the route map gaps the audit already shows: `/scan`, `/tickets`, `/ticket`
  map to `activities` in `ROUTE_MODULES`, but belong to `checkin` (and the
  public `/tickets/:orderToken` page to `ticketing`). Today these are hidden
  only because the API answers 404; with production mode they must be hidden
  by the route map too.
- The modules settings page shows only available modules. It gives no "coming
  soon" teaser: hidden really means hidden.
- Landing page and platform copy describe only `stable` modules. The landing
  page is static, so this is a manual check on the release checklist.

### 4. Operator tooling

- `npm run tenant:beta -- <slug> add|remove <key…>` and `list` (prints the
  effective modules and features for that association with production mode
  on).
- `npm run release:surface` prints what production exposes by default: every
  stable module and feature. This output is also kept as a test snapshot (see
  below).
- On startup, API and worker log `production mode: on; hidden by default:
checkin, tab, …` so a deploy log shows what is live.

## Tests

- **Unit** (`contracts`): `isAvailable` truth table; `resolveModules` with a
  release (hidden prerequisite hides dependents, opted-in beta, experimental
  never shown in production, dev shows everything).
- **Snapshot of the production surface**: a test renders the list of stable
  modules and features into a snapshot. Promoting or demoting anything shows
  up as a snapshot diff in review, so nothing becomes visible by accident.
- **Integration** (`core`, production mode on):
  - A hidden module's routes answer 404 even when it is stored as on.
  - Bootstrap omits hidden modules and features.
  - `PUT /settings/modules` cannot switch a hidden module on, and keeps a
    hidden module's stored value when saving the others.
  - An opted-in association sees its beta module; another one does not.
  - Changing `beta_keys` is visible immediately (cache invalidated).
  - Webhook events of a hidden module are not delivered.
  - Retention jobs still purge data of a hidden module.
- **E2E**: run `smoke.spec.ts` once with `PRODUCTION_MODE=true` for board,
  trainer and member: walk every sidebar, mobile-nav and command-palette entry
  and assert none belongs to a non-stable module or feature; open a few hidden
  URLs directly (`/expenses`, `/scan`, `/admin/finance/tab`) and expect the
  not-found page. The rest of the suite keeps running with production mode
  off.

## Promotion checklist (beta → stable)

A module or feature is promoted by changing its `maturity` in code, together
with a short note in `docs/mvp-progress.md`, once:

1. Its e2e specs pass, at 390 px and 1280 px, in nl and en.
2. Every external dependency was tested for real (Mollie test key, a bank
   validator for SEPA files, a real phone camera, a real export file).
3. It ran for at least a few weeks at one or more opted-in associations
   without open bugs.
4. Its docs, emails and translations are complete (no English-only labels).
5. The landing page copy is updated, if it should be mentioned.

Demotion works the same way in reverse, and is the emergency switch: set the
module to `beta` and deploy, and it disappears for everyone not opted in. The
data stays.

## Build order

1. Contracts: `maturity` on modules, the features registry, `isAvailable`,
   release-aware `resolveModules` / `resolveFeatures`, plus unit tests and the
   surface snapshot.
2. Env `PRODUCTION_MODE`, migration `tenants.beta_keys`, tenant context and
   cache invalidation.
3. API: merging save on `PUT /settings/modules`, `assertFeature`, bootstrap
   `features`, webhook event and email template maps, and a job-by-job
   decision for the worker.
4. SPA: `useFeature` / `<Feature>`, route map fixes, modules page, wrapping
   the six features.
5. CLI (`tenant:beta`, `release:surface`) and the startup log line.
6. Integration tests and the production-mode smoke run.
7. `docs/deploy.md`: `PRODUCTION_MODE` in the go-live checklist; promotion
   checklist referenced from the release process.

Rough size: 2 to 3 days, most of it in steps 3 and 6.

## Decisions (2026-12-12)

- Classification as proposed above. Everything that depends on an external
  party we have not tested for real stays `beta`: Mollie (`onlinePayments`,
  `signupPayment`, `ticketing`) and the Congressus/Conscribo import presets.
- Pilot associations get beta access per key (module or feature), not all at
  once.
- A board member does not see that a module was hidden by the platform; the
  operator tells pilots directly.
