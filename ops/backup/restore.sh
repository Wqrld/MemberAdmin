#!/usr/bin/env bash
# Restore one backup into a FRESH database and an EMPTY storage directory.
#
#   restore.sh --source SRC --identity age-key.txt --admin-url URL --db NAME \
#              --storage-dir DIR --app-url DATABASE_URL --owner-url DATABASE_MIGRATION_URL
#
#   --source       rclone path of one backup (s3eu:bucket/prod/20261103T023000Z) or a local dir
#                  holding the three *.age files. "latest" with --remote picks the newest.
#   --remote       rclone path of the backup set (used with --source latest)
#   --identity     age private key file (keep it OFFLINE; only needed at restore time)
#   --admin-url    postgres URL of a superuser (or CREATEROLE+CREATEDB) on the target server
#   --db           name of the database to create; must not exist
#   --storage-dir  directory to extract the files into; must be empty or missing
#   --app-url      the DATABASE_URL the app will use: its user/password define the app role
#   --owner-url    the DATABASE_MIGRATION_URL: its user/password define the owner role
#
# Roles are cluster objects and are not inside pg_dump -Fc, so they are recreated here:
# owner role (owns the schema) and app role (NOSUPERUSER NOBYPASSRLS, DML grants come from
# the dump's ACLs). Afterwards RLS state is verified and row counts are compared with the
# counts recorded at backup time. Exit code is non-zero on any mismatch.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"

source_path="" remote="" identity="" admin_url="" db="" storage_dir="" app_url="" owner_url=""
while [ $# -gt 0 ]; do
  case "$1" in
    --source) source_path="${2:?}"; shift 2 ;;
    --remote) remote="${2:?}"; shift 2 ;;
    --identity) identity="${2:?}"; shift 2 ;;
    --admin-url) admin_url="${2:?}"; shift 2 ;;
    --db) db="${2:?}"; shift 2 ;;
    --storage-dir) storage_dir="${2:?}"; shift 2 ;;
    --app-url) app_url="${2:?}"; shift 2 ;;
    --owner-url) owner_url="${2:?}"; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done
for v in source_path identity admin_url db storage_dir app_url owner_url; do
  [ -n "${!v}" ] || die "missing --${v//_/-}"
done
for t in pg_restore psql tar age sha256sum; do need "$t"; done
[ -r "$identity" ] || die "identity file not readable: $identity"
case "$db" in *[!a-zA-Z0-9_]*|"") die "--db must match [a-zA-Z0-9_]+" ;; esac

work="$(mktemp -d "${BACKUP_TMPDIR:-${TMPDIR:-/tmp}}/maas-restore.XXXXXX")"
trap 'rm -rf "$work"' EXIT

# --- fetch -------------------------------------------------------------------
if [ "$source_path" = latest ]; then
  [ -n "$remote" ] || die "--source latest needs --remote"
  need rclone
  source_path="$remote/$(rclone lsf --dirs-only "$remote" | tr -d / | grep -E '^[0-9]{8}T[0-9]{6}Z$' | sort | tail -1)"
  log "latest backup: $source_path"
fi
if [ -d "$source_path" ]; then
  cp "$source_path"/*.age "$source_path/SHA256SUMS" "$work/"
else
  need rclone
  rclone copy "$source_path" "$work" --checksum
fi
(cd "$work" && sha256sum -c SHA256SUMS >/dev/null) || die "checksum mismatch: backup is corrupt"
log "checksums OK; decrypting"
age -d -i "$identity" -o "$work/db.dump" "$work/db.dump.age"
age -d -i "$identity" -o "$work/counts.tsv" "$work/counts.tsv.age"
age -d -i "$identity" -o "$work/storage.tar" "$work/storage.tar.age"

# --- roles + database --------------------------------------------------------
cred() { # cred URL user|password -> value from a postgres URL
  local rest="${1#*://}"; rest="${rest%%@*}"
  if [ "$2" = user ]; then printf '%s' "${rest%%:*}"; else printf '%s' "${rest#*:}"; fi
}
urldecode() { printf '%b' "${1//%/\\x}"; }
owner_role="$(cred "$owner_url" user)"; owner_pw="$(urldecode "$(cred "$owner_url" password)")"
app_role="$(cred "$app_url" user)"; app_pw_enc="$(cred "$app_url" password)"; app_pw="$(urldecode "$app_pw_enc")"
[ "$owner_role" != "$app_role" ] || die "owner and app role must differ (otherwise RLS is not enforced)"
admin="$(url_with_db "$admin_url" postgres)"

exists="$(printf "select 1 from pg_database where datname = :'d';\n" | psql "$admin" -X -qAt -v d="$db" -f -)"
[ -z "$exists" ] || die "database $db already exists; restore only goes into a fresh database"

psql "$admin" -X -q -v ON_ERROR_STOP=1 -v owner="$owner_role" -v opw="$owner_pw" \
  -v app="$app_role" -v apw="$app_pw" -v db="$db" -f - <<'SQL'
select format('create role %I login password %L', :'owner', :'opw')
  where not exists (select 1 from pg_roles where rolname = :'owner') \gexec
select format('create role %I login nosuperuser nobypassrls password %L', :'app', :'apw')
  where not exists (select 1 from pg_roles where rolname = :'app') \gexec
select format('alter role %I nosuperuser nobypassrls', :'app') \gexec
select format('create database %I owner %I', :'db', :'owner') \gexec
SQL
target="$(url_with_db "$admin_url" "$db")"

log "restoring database $db"
# Superuser connection + --role: every object ends up owned by the owner role.
pg_restore --no-owner --role="$owner_role" --exit-on-error -d "$target" "$work/db.dump"
# Make sure the app role can connect/use even if the dump's ACLs were trimmed.
psql "$target" -X -q -v ON_ERROR_STOP=1 -v app="$app_role" -v db="$db" -f - <<'SQL'
select format('grant connect on database %I to %I', :'db', :'app') \gexec
SQL

# --- storage -------------------------------------------------------------------
mkdir -p "$storage_dir"
[ -z "$(ls -A "$storage_dir")" ] || die "storage dir $storage_dir is not empty"
tar -C "$storage_dir" -xf "$work/storage.tar"
log "storage restored: $(find "$storage_dir" -type f | wc -l) files"

# --- verification ----------------------------------------------------------------
log "verifying RLS and row counts"
psql "$target" -X -qAt -v app="$app_role" -f - <<'SQL' > "$work/rls.txt"
select 'app_role_bypass', rolsuper or rolbypassrls from pg_roles where rolname = :'app';
select 'tenant_tables_without_forced_rls', count(*) from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relkind = 'r' and (c.relrowsecurity is not true or c.relforcerowsecurity is not true)
    and c.relname not in ('platform_admins', '_prisma_migrations')
    and (c.relname = 'tenants'
         or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id'));
select 'policies', count(*) from pg_policies where schemaname = 'public';
SQL
sed 's/^/  /' "$work/rls.txt" >&2
grep -qx 'app_role_bypass|f' "$work/rls.txt" || die "app role can bypass RLS"
grep -qx 'tenant_tables_without_forced_rls|0' "$work/rls.txt" || die "some tenant tables lack forced RLS"
grep -Eq '^policies\|[1-9]' "$work/rls.txt" || die "no RLS policies restored"

# Counts as the app role itself without a tenant GUC must see nothing (policy bites)...
hostport="$(strip_query "$admin_url")"; hostport="${hostport#*@}"; hostport="${hostport%%/*}"
leak="$(psql "postgresql://$app_role:$app_pw_enc@$hostport/$db" -X -qAt -c "select count(*) from tenants")"
[ "$leak" = 0 ] || die "app role sees $leak tenants without a tenant context: RLS not enforced"
# ...while counts via the bypass GUC must match the backup.
table_counts "$target" > "$work/counts.restored"
if ! diff <(sort "$work/counts.tsv") <(sort "$work/counts.restored") >&2; then die "row counts differ from backup"; fi
log "row counts match backup ($(wc -l < "$work/counts.tsv") tables)"
log "RESTORE OK: db=$db storage=$storage_dir"
