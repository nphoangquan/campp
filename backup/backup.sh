#!/usr/bin/env bash
# Daily backup of Camp's data, run by the `backup` service (docker-compose.prod.yml).
#
# Once a day it writes, into /backups:
#   camp-YYYY-MM-DD.archive.gz   the whole database (mongodump, gzip)
#   uploads-YYYY-MM-DD.tar.gz    uploaded files, only when they live on this server (STORAGE_DRIVER=local)
# and keeps the newest BACKUP_KEEP_DAYS days (default 14). A file only counts once the dump has
# finished cleanly and the whole file reads back (gzip -t), so a broken dump never replaces a good one.
# Every step checks itself with `|| return 1`: bash ignores `set -e` inside a function called with ||.
# One file per day: restarts or crashes never push old backups out early.
set -euo pipefail

: "${MONGODB_URI:?MONGODB_URI is not set}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
DIR=/backups
mkdir -p "$DIR"

log() { echo "[backup $(date -u +%FT%TZ)] $*"; }

backup_once() {
  local day db up
  day="$(date -u +%F)"
  db="$DIR/camp-$day.archive.gz"
  up="$DIR/uploads-$day.tar.gz"
  if [ -s "$db" ]; then return 0; fi

  log "dumping the database"
  mongodump --uri="$MONGODB_URI" --gzip --archive="$db.tmp" --quiet || return 1
  gzip -t "$db.tmp" || return 1

  if [ -d /uploads ] && [ -n "$(ls -A /uploads 2>/dev/null)" ]; then
    tar -czf "$up.tmp" -C /uploads . || return 1
    gzip -t "$up.tmp" || return 1
    mv "$up.tmp" "$up" || return 1
    log "uploads ok: $(du -h "$up" | cut -f1)"
  fi

  # last: this file marks the day as done, so a failed uploads copy above is tried again
  mv "$db.tmp" "$db" || return 1
  log "database ok: $(du -h "$db" | cut -f1)"

  # newest KEEP days stay; date-named files sort by age
  for prefix in camp uploads; do
    { ls -1 "$DIR"/"$prefix"-*.gz 2>/dev/null || true; } | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
      rm -f "$old" && log "removed $(basename "$old")"
    done
  done
}

if [ "${1:-}" = "--once" ]; then
  backup_once || { log "FAILED"; rm -f "$DIR"/*.tmp; exit 1; }
  exit 0
fi

log "started: one backup a day, keeping $KEEP days"
while true; do
  # a failed run is logged and tried again within the hour; the loop never stops
  backup_once || { log "FAILED, will retry"; rm -f "$DIR"/*.tmp; }
  sleep 3600
done
