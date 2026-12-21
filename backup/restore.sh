#!/usr/bin/env bash
# Put a backup back. Run inside the backup service:
#
#   List backups:
#     docker compose -f docker-compose.yml -f docker-compose.prod.yml exec backup ls -lh /backups
#   Check a backup by restoring it into a separate test database (live data untouched):
#     ... exec backup /backup/restore.sh camp-2026-12-13.archive.gz --check
#   Replace the live database with a backup (stop the server first):
#     ... exec backup /backup/restore.sh camp-2026-12-13.archive.gz --replace
#
# --replace first saves the live database as before-restore-<time>.archive.gz (in case the wrong file was
# picked), then replaces every collection that is in the backup. Writes made after that backup are lost;
# collections that did not exist yet in the backup are left as they are.
set -euo pipefail

: "${MONGODB_URI:?MONGODB_URI is not set}"
FILE="${1:-}"
MODE="${2:-}"
[ -n "$FILE" ] || { echo "usage: restore.sh <file in /backups> --check | --replace"; exit 2; }
case "$FILE" in /*) ;; *) FILE="/backups/$FILE" ;; esac
[ -s "$FILE" ] || { echo "no such backup: $FILE"; exit 2; }

# the database name is the last part of the URI path, e.g. mongodb://mongo:27017/campp -> campp
DB="$(echo "$MONGODB_URI" | sed -E 's#^[a-z+]+://[^/]+/([^?]*).*#\1#')"
[ -n "$DB" ] || { echo "MONGODB_URI has no database name"; exit 2; }

case "$MODE" in
  --check)
    TEST="${DB}_restore_check"
    echo "restoring $(basename "$FILE") into the test database $TEST"
    mongorestore --uri="$MONGODB_URI" --gzip --archive="$FILE" --drop \
      --nsFrom="$DB.*" --nsTo="$TEST.*" --quiet
    mongosh "$MONGODB_URI" --quiet --eval "
      const t = db.getSiblingDB('$TEST');
      const names = t.getCollectionNames().sort();
      names.forEach((c) => print(c.padEnd(28), t.getCollection(c).countDocuments()));
      print('collections:', names.length);
      t.dropDatabase();
      print('test database removed');
    "
    echo "pass: the backup can be restored"
    ;;
  --replace)
    SAFETY="/backups/before-restore-$(date -u +%Y-%m-%dT%H%M%SZ).archive.gz"
    echo "saving the current database first: $(basename "$SAFETY")"
    mongodump --uri="$MONGODB_URI" --gzip --archive="$SAFETY" --quiet
    gzip -t "$SAFETY"
    echo "replacing database $DB with $(basename "$FILE")"
    mongorestore --uri="$MONGODB_URI" --gzip --archive="$FILE" --drop --nsInclude="$DB.*" --quiet
    echo "done; start the server again"
    ;;
  *)
    echo "say what to do: --check (safe test) or --replace (overwrites the live database)"
    exit 2
    ;;
esac
