#!/usr/bin/env bash
# Tests the one-server setup end to end on this machine: setup.sh, HTTPS, playing, email, admin, backup, restore and
# restart. Needs root, Docker, ports 80 and 443, and `pnpm install`. Deletes only what it created.
#   sudo infrastructure/production/test/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ ! -e .env ] || { echo "This server is already set up (.env exists). Not testing here." >&2; exit 1; }
[ ! -e /etc/cron.d/joyloop-backup ] || { echo "A Joyloop backup job is already scheduled here. Not testing here." >&2; exit 1; }
# Other loopback addresses may be taken: GitHub's runners have a proxy of their own on 127.0.0.2.
busy="$(ss -Hltnp '( sport = :80 or sport = :443 )' 2>/dev/null | awk '$4 ~ /^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]):/' || true)"
[ -z "$busy" ] || { printf 'Ports 80 and 443 on 127.0.0.1 must be free for this test. In use by:\n%s\n' "$busy" >&2; exit 1; }
TEST_DIR="$(mktemp -d)"; export TEST_DIR
export COMPOSE_PROJECT_NAME=joyloop-test
export COMPOSE_FILE="compose.yml:test/compose.test.yml${EXTRA_COMPOSE_FILE:+:$EXTRA_COMPOSE_FILE}"
export SITE_HOST=joyloop.test GAMES_HOST=joyloop-games.test ADMIN_EMAIL=owner@example.test
had_backups=$([ -e backups ] && echo 1 || true)
hosts="127.0.0.1 $SITE_HOST api.$SITE_HOST $GAMES_HOST upload.test # joyloop-test"
cleanup() {
  local code=$?
  if [ $code != 0 ] && [ -f .env ]; then docker compose logs --tail 25 || true; fi
  [ ! -f .env ] || docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  [ -z "${upload_pid:-}" ] || kill "$upload_pid" 2>/dev/null || true
  grep -v '# joyloop-test$' /etc/hosts > "$TEST_DIR/hosts" && cat "$TEST_DIR/hosts" > /etc/hosts
  rm -f .env .lock /etc/cron.d/joyloop-backup
  [ -n "$had_backups" ] || rm -rf backups
  rm -rf "$TEST_DIR"
  [ $code = 0 ] && echo "All checks passed." || echo "FAILED" >&2
}
trap cleanup EXIT
check() { printf '  ok  %s\n' "$1"; }
sql() { docker compose exec -T db psql -U joyloop -tAc "$1"; }

mkdir -p "$TEST_DIR/ca" "$TEST_DIR/uploaded"
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj '/CN=Joyloop test CA' -addext 'basicConstraints=critical,CA:TRUE' -keyout "$TEST_DIR/ca/ca.key" -out "$TEST_DIR/ca/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj '/CN=upload.test' -keyout "$TEST_DIR/ca/upload.key" -out "$TEST_DIR/ca/upload.csr" 2>/dev/null
openssl x509 -req -days 2 -in "$TEST_DIR/ca/upload.csr" -CA "$TEST_DIR/ca/ca.crt" -CAkey "$TEST_DIR/ca/ca.key" -CAcreateserial -extfile <(echo 'subjectAltName=DNS:upload.test') -out "$TEST_DIR/ca/upload.crt" 2>/dev/null
echo "$hosts" >> /etc/hosts
node test/upload-server.mjs "$TEST_DIR" & upload_pid=$!
export CURL_CA_BUNDLE="$TEST_DIR/ca/ca.crt" no_proxy="*.test,$SITE_HOST,api.$SITE_HOST,$GAMES_HOST,upload.test,${no_proxy:-}"

# The same command the owner runs; only the certificate authority and the mail server differ.
SMTP_URL=smtp://mail:1025 MAIL_ADDRESS=joyloop@example.test BACKUP_UPLOAD_URL=https://upload.test:9443/p/token/n/ns/b/bucket/o/ \
  ./setup.sh < /dev/null | tee "$TEST_DIR/setup.log"
grep -q 'Email works' "$TEST_DIR/setup.log"
[ "$(stat -c %a .env)" = 600 ]
check "setup finishes, email sign-in is checked, and the settings file is private"
[ "$(ls "$TEST_DIR/uploaded" | wc -l)" = 4 ]
check "the first backup was copied off the server"
ADMIN_PASSWORD="$(sed -n 's/^  Password:   //p' "$TEST_DIR/setup.log")"; export ADMIN_PASSWORD

echo "Checking the site as a visitor and as the owner"
node test/smoke.mjs
[ "$(docker compose ps --format '{{.Service}} {{.Ports}}' | grep -e '->' | grep -v '^mail ' | cut -d' ' -f1)" = caddy ]
check "only the web server is open to the internet"

echo "Checking backup, restore and restart"
docker compose exec -T api sh -c 'echo before > /data/media/test-file'
players="$(sql 'SELECT count(*) FROM users')"
./backup.sh > "$TEST_DIR/backup.log"
dump="$(ls -t backups/joyloop-2*.dump | head -n 1)"; files="$(ls -t backups/joyloop-files-*.tar.gz | head -n 1)"
[ "$(stat -c %a "$dump")" = 600 ] && [ "$(stat -c %a "$files")" = 600 ]
sql "INSERT INTO users(kind) VALUES ('guest')" >/dev/null
sql "CREATE TABLE left_over(id int)" >/dev/null
docker compose exec -T api sh -c 'echo after > /data/media/test-file; echo x > /data/media/extra'
JOYLOOP_YES=1 ./restore.sh "$dump" "$files" > "$TEST_DIR/restore.log"
[ "$(sql 'SELECT count(*) FROM users')" = "$players" ]
[ "$(sql "SELECT count(*) FROM information_schema.tables WHERE table_name='left_over'")" = 0 ]
[ "$(docker compose exec -T api sh -c 'cat /data/media/*')" = before ]
docker compose exec -T api sh -c 'echo writable > /data/media/again'
check "a backup restores the database and uploads exactly, and uploads still work"
cp "$dump" backups/joyloop-damaged.dump; cp "$dump.sha256" backups/joyloop-damaged.dump.sha256; echo x >> backups/joyloop-damaged.dump
if JOYLOOP_YES=1 ./restore.sh backups/joyloop-damaged.dump > /dev/null 2>&1; then echo "a damaged backup was accepted" >&2; exit 1; fi
rm backups/joyloop-damaged.dump*
check "a damaged backup is refused"

docker compose down >/dev/null 2>&1
./setup.sh < /dev/null > "$TEST_DIR/again.log"
[ "$(sql 'SELECT count(*) FROM users')" = "$players" ]
! grep -q 'Password:' "$TEST_DIR/again.log"
check "running setup again keeps the data and does not touch the admin account"
