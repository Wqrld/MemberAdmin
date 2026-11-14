#!/usr/bin/env bash
# Automated restore drill: restore a backup into a throwaway Postgres and check it.
# Run monthly (cron / CI schedule). Exit non-zero = the backups are NOT restorable.
#
# Source of the backup:
#   DRILL_SOURCE=latest  newest backup in BACKUP_REMOTE (default when BACKUP_REMOTE is set)
#   DRILL_SOURCE=fresh   take a new backup of BACKUP_DATABASE_URL into a temp dir (needs a key
#                        pair: DRILL_AGE_IDENTITY; the recipient is derived from it)
# DRILL_AGE_IDENTITY   age private key file (for "latest", the key held offline, provided to the
#                      job as a masked CI file variable)
# Throwaway database:
#   DRILL_PG_ADMIN_URL   existing disposable server (e.g. CI service postgres:17-alpine),
#                        else a docker container is started on 127.0.0.1:$DRILL_PORT (random)
# DRILL_API_CHECK=path/to/api-check.sh   optional, needs Node + repo checkout + Redis (see file)
# DRILL_KEEP=1         leave the container/db running (prints how to clean up)
# HEALTHCHECK_URL      optional ping (start/ok/fail), e.g. a separate healthchecks.io check
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"

work="$(mktemp -d "${TMPDIR:-/tmp}/maas-drill.XXXXXX")"
container=""
dbname="drill_$(date -u +%Y%m%d%H%M%S)"
admin_url="${DRILL_PG_ADMIN_URL:-}"

cleanup() {
  rc=$?
  if [ "${DRILL_KEEP:-0}" = 1 ]; then
    log "DRILL_KEEP=1: leaving ${container:-$dbname} in place; admin url: $admin_url"
    [ -n "$container" ] && log "cleanup: docker rm -f $container"
  else
    [ -n "$container" ] && docker rm -f "$container" >/dev/null 2>&1
    if [ -z "$container" ] && [ -n "$admin_url" ]; then
      psql "$(url_with_db "$admin_url" postgres)" -X -q -c "drop database if exists $dbname with (force)" >/dev/null 2>&1 || true
    fi
    rm -rf "$work"
  fi
  if [ "$rc" -ne 0 ]; then log "RESTORE DRILL FAILED (exit $rc)"; ping_hc fail; fi
  exit "$rc"
}
trap cleanup EXIT
ping_hc start

: "${DRILL_AGE_IDENTITY:?DRILL_AGE_IDENTITY (age private key file) is required}"
source_mode="${DRILL_SOURCE:-}"
if [ -z "$source_mode" ]; then if [ -n "${BACKUP_REMOTE:-}" ]; then source_mode=latest; else source_mode=fresh; fi; fi

src_args=()
case "$source_mode" in
  latest)
    : "${BACKUP_REMOTE:?BACKUP_REMOTE required for DRILL_SOURCE=latest}"
    src_args=(--source latest --remote "$BACKUP_REMOTE") ;;
  fresh)
    need age-keygen
    AGE_RECIPIENT="$(age-keygen -y "$DRILL_AGE_IDENTITY")"; export AGE_RECIPIENT
    last="$work/last-path"; export BACKUP_LAST_PATH_FILE="$last"
    "$here/backup.sh" --local-dir "$work/backups"
    src_args=(--source "$(cat "$last")") ;;
  *) die "DRILL_SOURCE must be latest or fresh" ;;
esac

if [ -z "$admin_url" ]; then
  need docker
  port="${DRILL_PORT:-$((50000 + RANDOM % 10000))}"
  container="maas-drill-$$"
  docker run -d --name "$container" -e POSTGRES_PASSWORD=drill -p "127.0.0.1:$port:5432" \
    "${DRILL_PG_IMAGE:-postgres:17-alpine}" >/dev/null
  admin_url="postgresql://postgres:drill@127.0.0.1:$port/postgres"
  for _ in $(seq 1 60); do
    # postgres restarts once during init, so require two consecutive successes
    if pg_isready -q -h 127.0.0.1 -p "$port" && sleep 2 && pg_isready -q -h 127.0.0.1 -p "$port"; then break; fi
    sleep 1
  done
  pg_isready -q -h 127.0.0.1 -p "$port" || die "throwaway postgres did not start"
fi

hostport="$(strip_query "$admin_url")"; hostport="${hostport#*@}"; hostport="${hostport%%/*}"
owner_url="postgresql://memberadmin:drill-owner@$hostport/$dbname"
app_url="postgresql://memberadmin_app:drill-app@$hostport/$dbname"
storage="$work/storage"

"$here/restore.sh" "${src_args[@]}" --identity "$DRILL_AGE_IDENTITY" --admin-url "$admin_url" \
  --db "$dbname" --storage-dir "$storage" --app-url "$app_url" --owner-url "$owner_url"

if [ -n "${DRILL_API_CHECK:-}" ]; then
  DRILL_APP_URL="$app_url" DRILL_OWNER_URL="$owner_url" DRILL_STORAGE_DIR="$storage" "$DRILL_API_CHECK"
fi

log "RESTORE DRILL OK ($source_mode backup restored into $dbname)"
ping_hc
