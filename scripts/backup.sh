#!/usr/bin/env bash
# Database backup (SEC-015). Writes a compressed custom-format dump plus a SHA-256 checksum,
# then deletes dumps older than BACKUP_KEEP_DAYS. Run it from cron or the host's scheduler.
#   DATABASE_URL=postgres://... BACKUP_DIR=/var/backups/joyloop scripts/backup.sh
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/joyloop-$stamp.dump"
pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$file" "$DATABASE_URL"
sha256sum "$file" | awk '{print $1}' > "$file.sha256"
find "$BACKUP_DIR" -name 'joyloop-*.dump*' -type f -mtime +"$KEEP_DAYS" -print -delete || true
echo "$file"
