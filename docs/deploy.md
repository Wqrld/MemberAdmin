# Deploy

Two images, both built from the repo root.

| Image        | Dockerfile   | Runs                                                                        | Port |
| ------------ | ------------ | --------------------------------------------------------------------------- | ---- |
| API + worker | `Dockerfile` | `node apps/api/dist/index.js` (default) or `node apps/worker/dist/index.js` | 3000 |

The API and worker `dist/index.js` are single esbuild bundles (`scripts/bundle.mjs`; the workspace
packages are TypeScript source and are compiled in, everything else is loaded from `node_modules`,
plus the generated Prisma client). `tsc` only type-checks (`npx tsc --noEmit` in the build stage).
| SPA | `apps/web/Dockerfile` | unprivileged nginx (uid 101) serving `dist/` | 8080 |

CI (GitHub Actions, `.github/workflows/`):

- `ci.yml`, every push to master and every PR: ESLint + Prettier, `tsc`, the SPA build with its
  bundle budget, and vitest against Postgres + Redis service containers (`npm run db:deploy` first).
- `images.yml` pushes `ghcr.io/<owner>/memberadmin` (API/worker), `ghcr.io/<owner>/memberadmin-web`
  and `ghcr.io/<owner>/memberadmin-backup` from master (tags `master`, `sha-<short>`) and from `v*`
  tags (semver tags); pull requests only build and Trivy-scan them. The SPA bakes in the root domain:
  set the repository variable `VITE_ROOT_DOMAIN` (Settings > Secrets and variables > Actions >
  Variables) or the master build fails.
- `e2e.yml`, PRs, nightly and on demand: the Playwright suite against API, worker, Vite, fake
  Mollie, Postgres, Redis and Mailpit on the runner; screenshots, traces and service logs are
  uploaded as the `e2e-results` artifact. Not blocking until the known failing specs are fixed.

Locally, `npm install` / `npm ci` enables `.githooks/pre-commit` (Prettier + ESLint on staged
files); skip it once with `git commit --no-verify`.

## Containers and env

- API/worker: see `.env.example`. Containers must set `HOST=0.0.0.0` (the app defaults to
  loopback). Run `npm run db:deploy` (migrations + RLS) as a release step, not in the container.
- SPA build arg `VITE_ROOT_DOMAIN` (required, the build fails without it): the tenant is the
  first label of the hostname under this domain, e.g. `example.nl` for `club.example.nl`.
  It is baked into the bundle, so one image per root domain. In CI set it as a project variable.
- SPA run-time env: `API_UPSTREAM` (default `http://api:3000`, no trailing slash) and `LISTEN`
  (default `8080`; use `127.0.0.1:58080` with `--network host` for a local run).
- Local full stack: `docker compose --profile full up --build`, then
  `http://demo.localhost:8080`. All published ports are bound to `127.0.0.1` and can be moved with
  `POSTGRES_PORT`, `REDIS_PORT`, `MAILPIT_SMTP_PORT`, `MAILPIT_UI_PORT`, `WEB_PORT` (`WEB_PORT` also
  feeds `APP_URL_TEMPLATE`).

## Clean-deploy walkthrough (verified 2026-11-03)

Throwaway production-like stack on loopback, separate project name so it cannot touch another
compose project (`*.localhost` resolves to 127.0.0.1 in browsers; use `curl -H 'Host: ...'`).

```sh
cat > /tmp/prodtest.env <<'EOF'
POSTGRES_PORT=55532
REDIS_PORT=56479
MAILPIT_SMTP_PORT=51125
MAILPIT_UI_PORT=58125
WEB_PORT=58180
EOF
C="docker compose -p maas-prodtest --env-file /tmp/prodtest.env"
$C --profile full build                       # api + worker image, web image (VITE_ROOT_DOMAIN=localhost)
$C up -d postgres redis mailpit               # fresh, empty volumes
# release step, from a checkout (`npm ci` once): migrations + RLS + app role; owner URL on the published port
DATABASE_MIGRATION_URL='postgresql://memberadmin:memberadmin@127.0.0.1:55532/memberadmin?schema=public' \
DATABASE_URL='postgresql://memberadmin_app:memberadmin_app@127.0.0.1:55532/memberadmin?schema=public' \
  npm run db:deploy                           # "RLS applied to 68 table(s)"
$C --profile full up -d                       # api, worker, web (compose waits for postgres/redis health)
curl -s http://127.0.0.1:58180/healthz        # ok
```

Then in a browser: `http://localhost:58180/start` (apex = root domain), create the association
(slug `studievereniging-voorbeeld`), open the sign-in mail in Mailpit (`http://127.0.0.1:58125`), click
the link (lands on `http://studievereniging-voorbeeld.localhost:58180/` as board owner),
`/api/tenant/bootstrap` returns the tenant, `/admin/settings/branding` (colour, welcome text, logo
upload lands in the `storage-data` volume), `/admin/settings/signup-forms` (new form),
`/join/<slug>` as an anonymous visitor, approve in `/admin/members/approvals`. Backup and restore
of this stack (local directory as rclone remote, generated age key):

```sh
$C --profile backup build backup
$C --profile backup run --rm --no-deps -v $PWD/age:/age --entrypoint sh backup -c 'age-keygen -o /age/maas-backup.key'
echo "AGE_RECIPIENT=age1..." >> /tmp/prodtest.env      # the printed public key
$C --profile backup run --rm -v $PWD/remote:/backups -e BACKUP_REMOTE=/backups -e BACKUP_RUN_ONCE=1 backup
$C --profile backup run --rm --no-deps -v $PWD/remote:/backups -v $PWD/age:/age:ro --entrypoint bash backup -c \
  'restore.sh --source latest --remote /backups --identity /age/maas-backup.key \
     --admin-url postgresql://memberadmin:memberadmin@postgres:5432/postgres --db restoretest --storage-dir /tmp/restored \
     --app-url postgresql://memberadmin_app:memberadmin_app@postgres:5432/restoretest \
     --owner-url postgresql://memberadmin:memberadmin@postgres:5432/restoretest'
# -> "row counts match backup (70 tables)", RLS checks pass
$C --profile full --profile backup down -v    # tear down, volumes included
```

(`$PWD/age` and `$PWD/remote` must be world-writable for the postgres uid in the backup image; a
local path works as `BACKUP_REMOTE` because rclone treats it as a local remote.)

## Ingress expectations

- Wildcard DNS and certificate for `*.<root domain>` (+ the apex if used for provisioning);
  **TLS terminates at the ingress**, which forwards plain HTTP to the web container and sets
  `X-Forwarded-For` / `X-Forwarded-Proto`. Send all traffic (including `/api` and
  `/provisioning`) to the web container; it proxies to the API and preserves `Host`, which is
  how the API resolves the tenant. Do not rewrite `Host`.
- Do not expose the API service itself publicly (webhooks under `/webhooks/*` and the
  public API under `/api/v1` must be routed through the same host or a dedicated ingress rule
  to the API service, deliberately).
- `/healthz` on the web container is the probe endpoint.

## Custom domains

Associations can serve the app on their own domain (`/admin/settings/domains`). Platform side:

**Environment (API and worker)**

| Variable               | Purpose                                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `CUSTOM_DOMAIN_TARGET` | Hostname custom domains CNAME to, e.g. `domains.<root domain>` (an `A/AAAA` record to the ingress). Shown to the board in step 2.         |
| `CUSTOM_DOMAIN_IPS`    | Comma separated ingress IPv4/IPv6 addresses, for apex domains that cannot CNAME. Either variable (or both) is enough.                     |
| `CADDY_ASK_SECRET`     | >= 16 random characters. Enables `GET /internal/domain-allowed`; unset = endpoint answers 404 and no custom domain can get a certificate. |

With neither `CUSTOM_DOMAIN_TARGET` nor `CUSTOM_DOMAIN_IPS` set, only the TXT ownership proof is
checked (local development). In production set at least one, otherwise a verified domain may not
actually point at the platform.

**How a domain goes live**

1. The board adds `leden.vereniging.nl`; we store a PENDING claim with a random token. Several
   associations may claim the same hostname, but only the first to verify owns it (partial unique
   index `tenant_domains_one_verified_per_hostname`).
2. The board publishes a TXT record `_memberadmin-challenge.<hostname>` = `memberadmin-verification=<token>`
   and a CNAME (or A/AAAA) to the platform. "Check now" runs the check; the worker retries every
   5 minutes (`verify-domains`) for 7 days, after which the domain shows "Needs attention" (the
   last reason is kept and "Check now" still works).
3. On success the domain is VERIFIED, the tenant host cache is cleared, and the hostname resolves
   to the association at once. The board can then make it the primary address: links in emails
   (sign-in, invoices, pay links, unsubscribe) use the primary domain; the built-in
   `<slug>.<root domain>` address always keeps working.
4. The first HTTPS request to the new hostname makes Caddy ask the API whether to issue a
   certificate (below).

**Ingress: Caddy on-demand TLS.** `ops/caddy/Caddyfile.example` is a working layout: a wildcard
certificate (DNS-01) for the platform names plus an on-demand catch-all for custom domains. The
`ask` hook is `GET http://api:3000/internal/domain-allowed?domain=<host>&key=<CADDY_ASK_SECRET>`:

- Caddy cannot send headers on `ask`, so the shared secret travels in the query string. Use the
  internal network only; the route lives outside `/api`, so the SPA's nginx never proxies it. Do
  not route `/internal/*` from the public ingress.
- 200 only for a VERIFIED domain of a live (not suspended/cancelled) association; 404 for
  anything else, 403 for a wrong secret, 429 when called more than 120 times a minute from one IP.
- Without the hook anyone could make Caddy request certificates for arbitrary names and exhaust
  the CA's rate limits.

**Caveats.** Sessions are cookies per host, so members sign in again on a new domain (the UI says
so before making it primary). Verified domains are not re-checked periodically; if an association
lets the domain lapse, remove it. Marketing/landing pages and the platform apex stay on
`<root domain>`.

## Headers (SPA responses)

`Content-Security-Policy` (`default-src 'self'`, strict `script-src 'self' 'wasm-unsafe-eval'` (WebAssembly compilation only, for the
self-hosted receipt reader; JavaScript eval stays blocked), `style-src 'self'
'unsafe-inline'` because the tenant theme is injected as a `<style>` element and components use
style attributes, `img-src 'self' data: blob:`, `connect-src 'self'`, `object-src 'none'`,
`frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS (only honoured by browsers over HTTPS,
i.e. as served by the ingress). `index.html` is `no-cache`; `/assets/*` is immutable for a year.
`/api` and `/provisioning` responses carry the API's own headers only.

## Embedding sign-up forms

`/join/<slug>` must be embeddable only by the origins the board allowed for that form
(`docs/signup-forms.md`). nginx asks the API through `auth_request`
(`GET /api/signup-forms/:slug/frame-policy`, anonymous, rate limited, always 204, tenant from
`Host`); the header `X-Frame-Ancestors` (`'self' https://a.example ...`, origins re-validated,
`'none'` for unknown/inactive forms) becomes `frame-ancestors` in the page's CSP, and no
`X-Frame-Options` is sent on `/join/*`. If the API is unreachable or rate limits, the page loads
with `frame-ancestors 'none'` (fail closed). Changes by the board apply on the next request.

## Bundle budget

`npm run check:bundle --workspace @memberadmin/web` (after `vite build`): entry chunk <= 135 KB
gzip (now ~110), whole initial load <= 350 KB (now ~300), no admin/finance/... page chunk in the
initial load, at least 60 JS chunks (route-level splitting).

## Backups & restore

Requirement: EU/NL hosting, daily backups, tested restore. Everything lives in `ops/backup/`.

What is backed up, per run: `pg_dump -Fc` of the database (includes RLS policies, grants,
`_prisma_migrations`), a tarball of `LOCAL_STORAGE_DIR` (uploads, logos, DPA PDFs, exports; the
filesystem adapter is the only storage backend, so the API and worker must mount a persistent
volume there, `/data/storage` in the image), and the per-table row counts used to verify a
restore. Each file is encrypted with **age to a public key**: the server holds only the public
key and cannot decrypt old backups. Objects land in
`<BACKUP_REMOTE>/<UTC stamp>/{db.dump.age,storage.tar.age,counts.tsv.age,SHA256SUMS}`, are
verified after upload (`rclone check`), then retention keeps the newest backup of each of the last
7 days, 4 ISO weeks and 12 months (`BACKUP_KEEP_*`). Any failure exits non-zero and pings
`HEALTHCHECK_URL/fail`; success pings `HEALTHCHECK_URL`. Configure the check with a ~26 h period
so a run that never happens also alerts.

### Setup

1. Generate a key pair on a trusted workstation (not the server):
   `age-keygen -o maas-backup.key` (prints `age1...`). Store the private key file in the password
   manager **and** on paper/offline; losing it makes every backup unreadable. Only the `age1...`
   public key goes on the server (`AGE_RECIPIENT`; several recipients: `AGE_RECIPIENTS_FILE`).
2. Create an EU bucket (S3 compatible; for NL/EU use e.g. Scaleway fr-par/nl-ams, Hetzner Object
   Storage, TransIP, or AWS eu-central-1/eu-west-1) with a write-only-ish key for the backup job:
   put/list/delete on the backup prefix only. Enable bucket versioning/object lock if offered.
   Keep the bucket in a different provider/account than the primary server.
3. Database role for the dump. `pg_dump` must read every row but the schema owner is bound by
   FORCEd RLS unless it is a superuser, so a non-superuser owner makes the dump fail ("query would
   be affected by row-level security policy"). Create a dedicated reader:
   `CREATE ROLE memberadmin_backup LOGIN PASSWORD '...' BYPASSRLS; GRANT pg_read_all_data TO memberadmin_backup;`
   and use it in `BACKUP_DATABASE_URL`. (A superuser owner, as in the dev containers, also works.)
4. Run it, either way:
   - Compose: set `BACKUP_REMOTE`, `AGE_RECIPIENT`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_ACCESS_KEY`,
     `BACKUP_S3_SECRET_KEY`, `BACKUP_DATABASE_URL`, `HEALTHCHECK_URL` and run
     `docker compose --profile backup up -d --build backup`. The container sleeps until
     `BACKUP_AT` (UTC, default 02:30) daily. Try it immediately:
     `docker compose run --rm -e BACKUP_RUN_ONCE=1 backup`.
   - Host cron: `30 2 * * * cd /opt/maas && env $(cat /etc/maas-backup.env) ops/backup/backup.sh`
     with `pg_dump` >= server major version, `age`, `rclone` installed. Remotes are defined by env:
     `RCLONE_CONFIG_S3EU_TYPE=s3 RCLONE_CONFIG_S3EU_ENDPOINT=... RCLONE_CONFIG_S3EU_ACCESS_KEY_ID=...
RCLONE_CONFIG_S3EU_SECRET_ACCESS_KEY=...` and `BACKUP_REMOTE=s3eu:bucket/prod`.
     CI publishes the image as `ghcr.io/<owner>/memberadmin-backup` (`images.yml`).
5. Separately back up (offline, encrypted, **not** only in the bucket): `ENCRYPTION_KEY`,
   `SESSION_SECRET`, the `.env`/secrets file. They are not in the database dump.

### Restore

```sh
ops/backup/restore.sh --source latest --remote s3eu:bucket/prod \   # or --source s3eu:bucket/prod/20261103T023000Z | /local/dir
  --identity maas-backup.key \
  --admin-url postgresql://postgres:...@newhost:5432/postgres \    # superuser on the target server
  --db memberadmin --storage-dir /data/storage \                   # fresh DB, empty dir (refuses otherwise)
  --app-url "$DATABASE_URL" --owner-url "$DATABASE_MIGRATION_URL"
```

The script verifies checksums, decrypts, creates the owner and app roles if missing (roles are
cluster objects and are not in the dump; the app role is forced `NOSUPERUSER NOBYPASSRLS`),
creates the database, restores with `pg_restore --no-owner --role=<owner>` (grants, RLS policies and
FORCE RLS come from the dump), extracts storage, and then checks: app role cannot bypass RLS, every
tenant table has forced RLS, the app role sees no tenants without a tenant context, and all row
counts equal those recorded at backup time. Afterwards: start the API/worker with the same
`ENCRYPTION_KEY`/`SESSION_SECRET` as before, run `npm run db:deploy` (no-op if the schema is
current; re-applies RLS and grants), and point DNS at the new host. Redis holds only sessions,
rate limits and queues; it is not backed up (users sign in again, scheduled jobs re-register).
Expected RPO is up to 24 h; RTO is dominated by the download and `pg_restore` (minutes for a
typical association-sized database).

### Restore drill (monthly)

`ops/backup/restore-drill.sh` does the above automatically into a throwaway Postgres (a docker
container on `127.0.0.1:<random port>`, or `DRILL_PG_ADMIN_URL` for a disposable server), compares
row counts, and removes everything again. With `DRILL_API_CHECK=ops/backup/api-check.sh` (needs
Node, a repo checkout and a disposable `DRILL_REDIS_URL`) it also boots the API on loopback against
the restored data and calls `GET /api/tenant/bootstrap` for the first tenant. Exit code non-zero
means the backups are not restorable: treat as an incident.

- Manual: `DRILL_AGE_IDENTITY=maas-backup.key BACKUP_REMOTE=s3eu:bucket/prod ops/backup/restore-drill.sh`
  (`DRILL_SOURCE=fresh` dumps the live database into a temp dir first, no upload; read-only on the
  live DB).
- Scheduled: run the manual command monthly from a workstation or the cron host (not from CI:
  the drill needs a decryption key, and keeping it out of CI means a CI compromise plus bucket
  access cannot read backups). If you do automate it elsewhere, add a second, drill-only age
  recipient (`AGE_RECIPIENTS_FILE`) so the offline disaster key never leaves its storage, and use a
  separate healthcheck URL for the drill.
- Last verified 2026-11-03: dev database (70 tables, 68 RLS policies) dumped read-only, restored
  into a throwaway postgres:17 container, all 70 row counts matched, app role without tenant
  context saw 0 tenants, the API answered `GET /api/tenant/bootstrap` with `Host: demo.localhost`.

## Go-live checklist

- Hosting: all components (app host, Postgres, Redis, backup bucket, SMTP provider, error
  tracking) in the EU/NL; record the sub-processors for the DPA.
- DNS/TLS: apex `A/AAAA` and wildcard `*.<root domain>` with a wildcard certificate (DNS-01) at the
  ingress; `ROOT_DOMAIN` (API) and `VITE_ROOT_DOMAIN` (SPA build arg) identical; `APP_URL_TEMPLATE`
  `https://{tenant}.<root domain>`; ingress forwards `Host`, `X-Forwarded-For`/`-Proto`.
- Custom domains: `CUSTOM_DOMAIN_TARGET` and/or `CUSTOM_DOMAIN_IPS` set, `CADDY_ASK_SECRET` set (API and Caddy
  identical), Caddy ingress per `ops/caddy/Caddyfile.example`, `/internal/*` not reachable from outside.
- Secrets (set, never the compose defaults): `SESSION_SECRET` (>= 32 random bytes),
  `ENCRYPTION_KEY` (`openssl rand -base64 32`), `DATABASE_URL` (unprivileged app role, own password),
  `DATABASE_MIGRATION_URL` (owner role).
  **`ENCRYPTION_KEY` protects member IBANs, TOTP seeds, integration credentials and webhook
  secrets, and signs unsubscribe links. If it is lost, those values are unrecoverable (IBANs
  unreadable) and database backups alone do not help. Store a copy offline in two places, separate
  from the age key and from the bucket. Rotating it is not supported, so never change it in
  place.**
- Postgres: separate owner and app roles (the app role must be `NOSUPERUSER NOBYPASSRLS`; `npm run
db:deploy` refuses to finish otherwise), plus the backup role above. Run `npm run db:deploy` as
  a release step before starting new API/worker versions.
- Email: `SMTP_URL`, `MAIL_FROM_ADDRESS` on a domain you control with SPF, DKIM (provider keys) and
  DMARC (start with `p=none`, move to `quarantine`); check with a test mail to a real inbox. Set
  `EMAIL_WEBHOOK_SECRET` (>= 16 chars) and point the provider's bounce/complaint webhook to
  `POST /webhooks/email-events` (disabled when unset).
- Payments: live `MOLLIE_API_KEY` (not `test_`), `MOLLIE_WEBHOOK_URL` public
  `https://<host>/webhooks/mollie`, reachable from Mollie (not blocked by the wildcard ingress).
- Storage: persistent volume on `LOCAL_STORAGE_DIR`, shared by API and worker, included in the
  backup. Redis with persistence (`appendonly yes`) and a password if not on a private network.
- Run the worker (`node apps/worker/dist/index.js`); without it no email, exports, invoices or
  retention jobs run.
- Production mode (`docs/production-mode.md`): leave `PRODUCTION_MODE` unset or `true` on API and
  worker (unset follows `NODE_ENV=production`). Check the startup log line
  `production mode: on; hidden by default: ...` on both; `PRODUCTION_MODE=false` logs a warning and
  exposes every beta and experimental module (staging only). `npm run release:surface` prints what
  is live; pilots are opted in per key with `npm run tenant:beta -- <slug> add <key...>` (`list`
  shows the effect). Landing page and platform copy mention only `stable` modules (manual check).
  Promoting a module or feature to `stable` follows the promotion checklist in
  `docs/production-mode.md` and updates the snapshot in `packages/contracts/tests`.
- Backups: enable the backup job, confirm one run uploaded, run `restore-drill.sh` once by hand,
  schedule the monthly drill, set up healthcheck alerts.
- Smoke test: `GET /healthz`, `https://demo-slug.<root>/api/tenant/bootstrap`, sign-in email arrives,
  upload a file, a Mollie test-mode payment before switching the live key.

### First tenant provisioning

Associations sign up themselves in the SPA at the apex domain (`https://<root domain>/start`,
also `www.`): it checks `GET /provisioning/slug-availability?slug=` and posts to
`POST /provisioning` (rate limited to 5 per hour per IP; no tenant context, so it needs no
`Host` rewrite) with `slug`, `name`, `contactEmail`, `ownerEmail`, `ownerFirstName`,
`ownerLastName` (timezone/locale default to `Europe/Amsterdam`/`nl-NL`). This creates the tenant
with the system roles, and the owner receives a magic-link email to sign in (so SMTP must work
first) at `https://<slug>.<root domain>`. The owner becomes the board admin and finishes setup
(branding, tiers, payment settings, DPA) in the app. For the first, internal tenant do exactly
this from the apex instead of seeding; do not run `npm run db:seed` in production (demo data).

## Public demo

Operator flow: `npm run demo:template -- create <slug> "Naam"` (or `mark <slug>`, `unmark`, `status`) flags a tenant
as demo TEMPLATE (`tenants.is_demo`). The template is read-only for everyone (API refuses writes except `/api/demo/*`);
its address shows "Probeer de demo" with a Bestuur / Penningmeester / Lid choice. Choosing one clones an ephemeral
SANDBOX tenant (random slug `d-xxxx`, `demo_template_id`, `demo_expires_at`, own subdomain so cookies and sessions are
isolated) filled with generated Dutch data (80 members, invoices in all states, mandates, a bank statement to match,
waiting applications, activities) and redirects with a one-time login link. Name and colours come from the template.
Design choice: data is generated by code (`packages/core/src/demo/demo-data.ts`), not row-cloned from the template.

Env: `DEMO_SANDBOX_TTL_MINUTES` (240), `DEMO_MAX_SANDBOXES` (25, 503 `demo_capacity`), `DEMO_STARTS_PER_IP_PER_HOUR` (10).
Worker job `purge-demo-sandboxes` (every minute) removes expired sandboxes incl. stored files via `purgeTenant`.

Safety (server side): `ports.email(tenantId)` writes to `demo_mailbox_messages` (shown in the in-app Demo-mailbox) instead of SMTP;
`ports.payments(tenantId)` is simulated (paid via a self-fired webhook); webhook endpoints/API keys/DPA signing/imports are
refused (`demo_restricted`), webhook delivery and student verification skip demo tenants, uploads are max 10 small images,
sandbox writes are rate limited. Sandboxes and the template are excluded from payment reminders (`REAL_TENANT_WHERE`);
platform metrics/billing must use the same filter. Custom domains do not exist yet and would need `assertNotDemo`.
Dump contents of sandboxes are harmless.
