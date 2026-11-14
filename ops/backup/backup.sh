#!/usr/bin/env bash
# Daily backup: pg_dump -Fc + storage tarball, age-encrypted (public key only),
# uploaded to an S3-compatible bucket with rclone, then retention is applied.
#
# Layout:  <BACKUP_REMOTE>/<YYYYMMDDTHHMMSSZ>/{db.dump.age,storage.tar.age,counts.tsv.age,SHA256SUMS}
#
# Env (see docs/deploy.md):
#   BACKUP_DATABASE_URL   postgres URL of a role that can read every row (superuser or BYPASSRLS)
#   LOCAL_STORAGE_DIR     directory to archive (same value the API uses)
#   AGE_RECIPIENT | AGE_RECIPIENTS_FILE   public key(s); the private key is NOT on this host
#   BACKUP_REMOTE         rclone path, e.g. s3eu:memberadmin-backups/prod
#   RCLONE_CONFIG_S3EU_* or RCLONE_CONFIG   rclone remote definition (env style, see docs)
#   BACKUP_KEEP_DAILY/WEEKLY/MONTHLY   default 7/4/12
#   HEALTHCHECK_URL       optional; /start, success and /fail are pinged
# Flags: --local-dir DIR  write to DIR instead of uploading (no retention; used by the drill)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$here/lib.sh"

local_dir=""
while [ $# -gt 0 ]; do
  case "$1" in
    --local-dir) local_dir="${2:?}"; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

work=""
on_exit() {
  rc=$?
  [ -n "$work" ] && rm -rf "$work"
  if [ "$rc" -ne 0 ]; then
    log "BACKUP FAILED (exit $rc)"
    ping_hc fail
  fi
  exit "$rc"
}
trap on_exit EXIT

ping_hc start
for t in pg_dump psql tar age rclone sha256sum; do need "$t"; done
: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL is required}"
: "${LOCAL_STORAGE_DIR:?LOCAL_STORAGE_DIR is required}"
[ -d "$LOCAL_STORAGE_DIR" ] || die "LOCAL_STORAGE_DIR does not exist: $LOCAL_STORAGE_DIR"
[ -n "$local_dir" ] || : "${BACKUP_REMOTE:?BACKUP_REMOTE is required}"
mapfile -t age_args < <(age_recipient_args)

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="$(mktemp -d "${BACKUP_TMPDIR:-${TMPDIR:-/tmp}}/maas-backup.XXXXXX")"
db_url="$(strip_query "$BACKUP_DATABASE_URL")"

log "dumping database"
# --serializable-deferrable is not needed: pg_dump uses one repeatable-read snapshot.
pg_dump "$db_url" -Fc --no-owner -f "$work/db.dump.plain"
table_counts "$db_url" > "$work/counts.tsv"
[ -s "$work/counts.tsv" ] || die "no table counts collected (empty database?)"
log "archiving storage ($(du -sh "$LOCAL_STORAGE_DIR" | cut -f1))"
tar -C "$LOCAL_STORAGE_DIR" -cf "$work/storage.tar.plain" .

log "encrypting"
for f in db.dump counts.tsv storage.tar; do
  src="$work/$f.plain"; [ "$f" = counts.tsv ] && src="$work/counts.tsv"
  age "${age_args[@]}" -o "$work/$f.age" "$src"
  rm -f "$work/$f.plain"
done
rm -f "$work/counts.tsv"
(cd "$work" && sha256sum ./*.age > SHA256SUMS)

if [ -n "$local_dir" ]; then
  mkdir -p "$local_dir/$stamp"
  cp "$work"/* "$local_dir/$stamp/"
  log "backup written to $local_dir/$stamp"
  printf '%s\n' "$local_dir/$stamp" > "${BACKUP_LAST_PATH_FILE:-/dev/null}"
else
  log "uploading to $BACKUP_REMOTE/$stamp"
  # rclone verifies size + checksum after upload; --immutable never overwrites.
  rclone copy "$work" "$BACKUP_REMOTE/$stamp" --immutable --checksum
  rclone check "$work" "$BACKUP_REMOTE/$stamp" --one-way --checksum >/dev/null \
    || die "post-upload verification failed"
  apply_retention "$BACKUP_REMOTE" "${BACKUP_KEEP_DAILY:-7}" "${BACKUP_KEEP_WEEKLY:-4}" "${BACKUP_KEEP_MONTHLY:-12}"
fi

log "backup $stamp OK"
ping_hc
