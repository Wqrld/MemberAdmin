I would like to plan out all the frontend for this application. This file is
the brief for that planning session — read it fully before touching anything
else, then read the context below in the order listed.

## Context to read, in order

1. `REQUIREMENTS.md` — the feature scope and MVP/Phase 2/3/4 priority split.
   The frontend should be plannable in the same phases; don't invent a
   different prioritization.
2. `ARCHITECTURE.md` — **the frontend stack is already decided, don't
   re-litigate it**: React SPA + Vite + Tailwind + TanStack Query + shadcn/ui,
   built as its own container, talking to the existing Express API over
   `fetch`/TanStack Query. Pay particular attention to "Domain & Routing" and
   "Theming & Customization" — the SPA is served per-tenant subdomain
   (`assocname.yourdomain.com`, `assocname.localhost:5173` in dev) and must
   fetch and apply the tenant's branding before rendering anything.
3. `docs/data-model.md` and `packages/database/prisma/schema.prisma` — the
   actual data shapes. Don't invent fields; if the UI needs something the
   schema doesn't have, call that out as an open question rather than
   quietly assuming it exists.
4. `docs/backend-completion-progress.md` — what's actually built. The backend
   is feature-complete for everything in this plan; there is no backend work
   left to unblock the frontend.
5. `packages/contracts/src/*` — the source of truth for every request/response
   shape, the full `PERMISSIONS` vocabulary (`permissions.ts`), and the seeded
   roles (`SYSTEM_ROLES`: board / treasurer / trainer / member). Design nav
   and page access around these permissions exactly as they exist — don't
   invent new ones.
6. `apps/api/src/modules/*.routes.ts` and `apps/api/src/app.ts` — the actual
   mounted endpoints. Every page in the plan should map to real routes here.

## Who uses this

- **Anonymous visitor** — lands on an association's subdomain, sees public
  activities and branding, can sign up.
- **Member** — self-service profile, own signups/payments, notification
  preferences, MFA, calendar subscription.
- **Board / treasurer / trainer** (permission-gated, not role-gated — a
  custom role could hold any subset of permissions) — everything else:
  member management & approval, activities & recurring series, committees,
  groups/tags, membership tiers, roles, sponsors, custom field definitions,
  billing/charges/payments, tenant settings & branding, API keys, webhook
  endpoints, email campaigns, CSV exports, audit log, student verification.

Plan the navigation and route guards around `PERMISSIONS`, not around "is this
a board member" — a treasurer role and a trainer role see different slices of
the same admin area, and a fully custom role is possible.

## What to actually produce

1. **Page inventory.** Every screen, grouped by the personas above, each with:
   what it shows, the primary actions on it, which permission(s) gate it, and
   which existing API endpoint(s) it calls. Cover every surface listed above —
   don't skip the less glamorous admin CRUD screens (custom fields, roles,
   sponsors, API keys, webhooks) in favor of only the exciting ones.
2. **Frontend architecture**, within the locked stack above:
   - Routing library choice and why (data router vs classic, route-level code
     splitting, how tenant-subdomain resolution interacts with routing).
   - Folder/module structure (feature-based vs layer-based — pick one and
     justify it).
   - Data layer: how TanStack Query keys/invalidation map to the
     tenant-scoped API, and whether/how to reuse the Zod schemas already in
     `packages/contracts` for client-side form validation instead of
     duplicating them.
   - Auth/session handling: cookie-based session, the magic-link callback
     route, password login, the MFA half-open-session flow
     (`mfaEnabled && !mfaSatisfied`), password reset request/redeem.
   - Theming: how per-tenant branding (`primaryColor`, `secondaryColor`,
     `accentColor`, `logoUrl`, `bannerUrl`, `welcomeText` from
     `GET /api/tenant/bootstrap`) becomes actual CSS/Tailwind/shadcn theme
     tokens, including a sane default before the fetch resolves and a dark
     mode story.
   - Error/empty/loading state conventions once, not per page.
3. **shadcn/ui component shortlist** — which components cover which page
   families (data table for the list-heavy admin pages, form + zod resolver
   for every create/edit, command palette or similar for board
   power-users, sheet/dialog for quick actions, toast for
   mutation feedback, etc.). Name the actual shadcn component names.
4. **Build order**, matching `REQUIREMENTS.md`'s MVP → Phase 2 → Phase 3 → 4
   split, so the frontend can ship incrementally alongside what's already
   usable on the backend.
5. **Open questions / decisions for me**, called out explicitly rather than
   silently assumed — e.g. i18n (roles are seeded in Dutch — is this
   Dutch-first, English-first, or both?), mobile support level for board
   tasks vs. member tasks, whether the self-service tenant-creation form
   (`POST /provisioning`, see `apps/api/src/modules/provisioning.routes.ts`)
   lives in this SPA or is a separate marketing-site concern.

## What I care about

Really good UI and especially UX — this is a tool board members and trainers
will use constantly, often between other things at a club event, and
customizability (the per-association theming above) is a hard requirement,
not a nice-to-have. Suggest freely, including things I haven't asked for, but
flag every suggestion as a suggestion.

## Non-goals for this planning pass

- No code yet — this is a plan, not an implementation.
- No backend changes. If the plan seems to need one, that's a flag to raise,
  not something to work around client-side.
