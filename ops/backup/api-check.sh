#!/usr/bin/env bash
# Starts the API from this repo checkout against a restored database (loopback only) and
# requests /api/tenant/bootstrap for the first tenant. Needs node 22, installed deps, a
# prisma client (npm run db:generate), a repo .env (for the non-DB settings) and a Redis:
#   DRILL_APP_URL / DRILL_OWNER_URL  set by restore-drill.sh (or export them yourself)
#   DRILL_STORAGE_DIR                restored storage dir
#   DRILL_REDIS_URL                  disposable Redis (never point this at production!)
#   DRILL_API_PORT                   default 53000
#   DRILL_ROOT_DOMAIN                default localhost; tenant host = <slug>.<root domain>
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"
root="$(cd "$here/../.." && pwd)"
: "${DRILL_APP_URL:?}" "${DRILL_OWNER_URL:?}" "${DRILL_STORAGE_DIR:?}" "${DRILL_REDIS_URL:?}"
port="${DRILL_API_PORT:-53000}"
domain="${DRILL_ROOT_DOMAIN:-localhost}"

slug="$(printf "set app.bypass_rls='on'; select slug from tenants order by created_at limit 1;" \
  | psql "$(strip_query "$DRILL_OWNER_URL")" -X -qAt -f - | grep -v '^SET$' | head -1)"
[ -n "$slug" ] || die "no tenant in restored database"

export DATABASE_URL="$DRILL_APP_URL" DATABASE_MIGRATION_URL="$DRILL_OWNER_URL"
export REDIS_URL="$DRILL_REDIS_URL" LOCAL_STORAGE_DIR="$DRILL_STORAGE_DIR"
export HOST=127.0.0.1 PORT="$port" ROOT_DOMAIN="$domain" NODE_ENV=development LOG_LEVEL=warn
cd "$root"
envfile=(); [ -f .env ] && envfile=(--env-file=.env)
if [ -f apps/api/dist/index.js ]; then cmd=(node "${envfile[@]}" apps/api/dist/index.js)
else cmd=(node "${envfile[@]}" --import tsx apps/api/src/index.ts); fi
"${cmd[@]}" > "${TMPDIR:-/tmp}/maas-api-check.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  kill -0 "$pid" 2>/dev/null || { cat "${TMPDIR:-/tmp}/maas-api-check.log" >&2; die "API exited early"; }
  body="$(curl -fsS -m 3 -H "Host: $slug.$domain" "http://127.0.0.1:$port/api/tenant/bootstrap" 2>/dev/null)" && break
  sleep 1
done
[ -n "${body:-}" ] || die "bootstrap did not answer"
log "GET /api/tenant/bootstrap (Host $slug.$domain) OK: ${body:0:160}"
