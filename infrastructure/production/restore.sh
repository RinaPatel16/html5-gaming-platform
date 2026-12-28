#!/usr/bin/env bash
# Puts a backup back. Replaces everything on the site now, after taking a safety backup.
#   sudo ./restore.sh backups/joyloop-<date>.dump [backups/joyloop-files-<date>.tar.gz]
source "$(dirname "$0")/lib.sh"
need_root; need_setup
[ $# -ge 1 ] || die "usage: sudo ./restore.sh backups/joyloop-<date>.dump [backups/joyloop-files-<date>.tar.gz]"
for f in "$@"; do
  [ -f "$f" ] || die "cannot find $f"
  [ "$(cd "$(dirname "$f")" && pwd)" = "$PWD/backups" ] || die "put $f in $PWD/backups first"
  [ -f "$f.sha256" ] || die "$f.sha256 is missing; copy it next to the backup"
  [ "$(sha256sum "$f" | awk '{print $1}')" = "$(cat "$f.sha256")" ] || die "$f is damaged (checksum does not match)"
done
if [ "${JOYLOOP_YES:-}" != 1 ]; then
  read -r -p "This replaces the site's current data with $1. Type 'restore' to go on: " answer
  [ "$answer" = restore ] || die "nothing was changed"
fi
lock
say "Taking a safety backup of the current data"
BACKUP_UPLOAD_URL='' ./backup.sh
say "Stopping the site and restoring"
compose stop web api
compose run --rm -T tools bash -euc '
  dropdb --force --if-exists --maintenance-db "$MAINTENANCE_URL" joyloop
  createdb --maintenance-db "$MAINTENANCE_URL" joyloop
  bash /scripts/restore.sh "/backups/$1"' _ "$(basename "$1")"
if [ $# -ge 2 ]; then
  compose run --rm -T tools bash -euc '
    find /data/media /data/builds -mindepth 1 -delete
    tar -C /data -xzpf "/backups/$1"' _ "$(basename "$2")"
fi
compose up -d --wait --wait-timeout 180
echo "Restored $1. The site is running again."
