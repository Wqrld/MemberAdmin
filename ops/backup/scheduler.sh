#!/usr/bin/env bash
# Container entrypoint: run backup.sh every day at BACKUP_AT (UTC, HH:MM, default 02:30).
# A failed run is logged and pinged to HEALTHCHECK_URL/fail, the loop keeps going.
# BACKUP_RUN_ONCE=1 runs a single backup and exits with its status.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ "${BACKUP_RUN_ONCE:-0}" = 1 ]; then exec "$here/backup.sh"; fi
at="${BACKUP_AT:-02:30}"
while true; do
  now="$(date -u +%s)"
  next="$(date -u -d "today $at" +%s)"
  [ "$next" -gt "$now" ] || next="$(date -u -d "tomorrow $at" +%s)"
  echo "$(date -u +%FT%TZ) next backup at $(date -u -d "@$next" +%FT%TZ)" >&2
  sleep "$((next - now))"
  "$here/backup.sh" || echo "$(date -u +%FT%TZ) backup run failed" >&2
done
