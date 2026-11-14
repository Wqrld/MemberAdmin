# shellcheck shell=bash
# Shared helpers for the backup scripts. Sourced, not executed.

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing required tool: $1"; }

# Healthchecks.io-style pings: HEALTHCHECK_URL (success), /start, /fail.
ping_hc() {
  [ -n "${HEALTHCHECK_URL:-}" ] || return 0
  curl -fsS -m 15 --retry 3 -o /dev/null "${HEALTHCHECK_URL%/}${1:+/$1}" || log "WARN: healthcheck ping '${1:-ok}' failed"
}

# libpq cannot parse Prisma's ?schema=...&connection_limit=... query string.
strip_query() { printf '%s' "${1%%\?*}"; }

# Replace the database name of a postgres URL (query already stripped).
url_with_db() { local base; base="$(strip_query "$1")"; printf '%s/%s' "${base%/*}" "$2"; }

# Row count per public base table, as "table<TAB>count". Sets the RLS bypass
# GUC the app uses so the counts are complete even when the role is bound by
# the (FORCEd) policies.
table_counts() {
  local url="$1" tables t sql=""
  tables="$(psql "$url" -X -qAt -c "select quote_ident(table_name) from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1")"
  for t in $tables; do
    sql+="select '${t//\"/}' || E'\t' || count(*) from public.${t};"$'\n'
  done
  printf "set app.bypass_rls = 'on';\n%s" "$sql" | psql "$url" -X -qAt -f - | grep -v '^SET$'
}

# age recipient args from env: AGE_RECIPIENT (one public key) or AGE_RECIPIENTS_FILE.
age_recipient_args() {
  if [ -n "${AGE_RECIPIENTS_FILE:-}" ]; then
    [ -r "$AGE_RECIPIENTS_FILE" ] || die "AGE_RECIPIENTS_FILE not readable"
    printf -- '-R\n%s\n' "$AGE_RECIPIENTS_FILE"
  elif [ -n "${AGE_RECIPIENT:-}" ]; then
    printf -- '-r\n%s\n' "$AGE_RECIPIENT"
  else
    die "set AGE_RECIPIENT (age1... public key) or AGE_RECIPIENTS_FILE"
  fi
}

# Which backup stamps to keep: newest backup of each of the last D distinct
# days, W distinct ISO weeks and M distinct months. Reads stamps (one per line,
# YYYYMMDDTHHMMSSZ) on stdin, prints the stamps to KEEP.
retention_keep() {
  local d="$1" w="$2" m="$3" stamp day week month
  local -A seen_d=() seen_w=() seen_m=()
  local nd=0 nw=0 nm=0
  while read -r stamp; do
    day="${stamp:0:8}"
    week="$(date -u -d "${day}" +%G-W%V)"
    month="${stamp:0:6}"
    if [ -z "${seen_d[$day]:-}" ] && [ "$nd" -lt "$d" ]; then seen_d[$day]=1; nd=$((nd + 1)); echo "$stamp"; continue; fi
    if [ -z "${seen_w[$week]:-}" ] && [ "$nw" -lt "$w" ]; then seen_w[$week]=1; nw=$((nw + 1)); echo "$stamp"; continue; fi
    if [ -z "${seen_m[$month]:-}" ] && [ "$nm" -lt "$m" ]; then seen_m[$month]=1; nm=$((nm + 1)); echo "$stamp"; continue; fi
  done < <(sort -r)
}

# Delete every backup directory under REMOTE not selected by retention_keep.
# BACKUP_RETENTION_DRY_RUN=1 only logs. Never deletes the newest backup.
apply_retention() {
  local remote="$1" all keep stamp n_all n_keep
  all="$(rclone lsf --dirs-only "$remote" | tr -d / | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort -r || true)"
  [ -n "$all" ] || return 0
  keep="$(printf '%s\n' "$all" | retention_keep "$2" "$3" "$4")"
  keep="$(printf '%s\n%s\n' "$keep" "$(printf '%s\n' "$all" | head -1)" | sort -u)"
  n_all="$(printf '%s\n' "$all" | wc -l)"; n_keep="$(printf '%s\n' "$keep" | wc -l)"
  log "retention: keeping $n_keep of $n_all backups (daily $2, weekly $3, monthly $4)"
  for stamp in $(printf '%s\n' "$all" | grep -vxFf <(printf '%s\n' "$keep") || true); do
    if [ "${BACKUP_RETENTION_DRY_RUN:-0}" = 1 ]; then log "retention (dry run): would delete $stamp"; continue; fi
    log "retention: deleting $stamp"
    rclone purge "$remote/$stamp"
  done
}
