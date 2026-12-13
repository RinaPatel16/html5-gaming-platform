#!/usr/bin/env bash
# Restore a backup made by backup.sh into TARGET_DATABASE_URL (SEC-015).
# Refuses to run if the checksum does not match, and refuses a non-empty target unless RESTORE_FORCE=1.
#   TARGET_DATABASE_URL=postgres://.../joyloop_restore scripts/restore.sh backups/joyloop-....dump
set -euo pipefail
file="${1:?usage: restore.sh <dump file>}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is required}"
if [ -f "$file.sha256" ]; then
  [ "$(sha256sum "$file" | awk '{print $1}')" = "$(cat "$file.sha256")" ] || { echo "checksum mismatch: $file" >&2; exit 2; }
else
  echo "warning: no checksum file for $file" >&2
fi
tables="$(psql -tA "$TARGET_DATABASE_URL" -c "select count(*) from information_schema.tables where table_schema='public'")"
if [ "$tables" != "0" ] && [ "${RESTORE_FORCE:-0}" != "1" ]; then
  echo "target database is not empty ($tables tables); set RESTORE_FORCE=1 to replace it" >&2; exit 3
fi
pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --dbname="$TARGET_DATABASE_URL" "$file"
echo "restored $file"
