#!/usr/bin/env bash
# Backs up the database and uploaded files to ./backups and, when BACKUP_UPLOAD_URL is set, to Oracle Object Storage.
# setup.sh schedules it every night. Exits with an error if any part fails.
source "$(dirname "$0")/lib.sh"
need_root; need_setup; lock
umask 077
mkdir -p backups

say "Backing up the database"
dump="$(compose run --rm -T tools bash /scripts/backup.sh | tail -n 1)"
dump="backups/$(basename "$dump")"
[ -s "$dump" ] || die "the database backup is missing"
files="backups/$(basename "$dump" .dump | sed 's/^joyloop-/joyloop-files-/').tar.gz"
say "Backing up uploaded files"
compose run --rm -T tools tar -C /data -czf - media builds > "$files.part"
mv "$files.part" "$files"
sha256sum "$files" | awk '{print $1}' > "$files.sha256"
keep="$(sed -n 's/^BACKUP_KEEP_DAYS=//p' .env)"
find backups -name 'joyloop-files-*' -type f -mtime +"${keep:-14}" -delete

url="${BACKUP_UPLOAD_URL-$(sed -n 's/^BACKUP_UPLOAD_URL=//p' .env)}"
if [ -n "$url" ]; then
  say "Copying the backup off the server"
  # Names repeat (by day of the month, and by weekday for uploads) so the free 20 GB is not used up.
  send() { curl -fsS --retry 5 --retry-delay 10 -T "$1" "${url%/}/$2" || die "the off-server copy failed; the backup on this server is fine"; }
  day="$(date -u +%d)"; weekday="$(date -u +%a | tr '[:upper:]' '[:lower:]')"
  send "$dump" "database-day-$day.dump"; send "$dump.sha256" "database-day-$day.dump.sha256"
  send "$files" "files-$weekday.tar.gz"; send "$files.sha256" "files-$weekday.tar.gz.sha256"
else
  echo "Note: no off-server copy is set up, so these backups are lost if the server is lost."
fi
echo "Backup finished: $dump and $files"
