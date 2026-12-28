#!/usr/bin/env bash
# Tests the free Render + Neon setup on this machine: the real image with Render's free memory limit, two unrelated site
# names, and the games as a static site. Needs root, Docker, ports 80 and 443, and `pnpm install`.
#   sudo infrastructure/render/test/run.sh        BROWSERS="chromium webkit" also tries Safari's engine
set -euo pipefail
cd "$(dirname "$0")/../../.."
# Other loopback addresses may be taken: GitHub's runners have a proxy of their own on 127.0.0.2.
busy="$(ss -Hltnp '( sport = :80 or sport = :443 )' 2>/dev/null | awk '$4 ~ /^(127\.0\.0\.1|0\.0\.0\.0|\*|\[::\]):/' || true)"
[ -z "$busy" ] || { printf 'Ports 80 and 443 on 127.0.0.1 must be free for this test. In use by:\n%s\n' "$busy" >&2; exit 1; }
TEST_DIR="$(mktemp -d)"; export TEST_DIR
export SITE_HOST=joyloop-site.test GAMES_HOST=joyloop-games.test ADMIN_EMAIL=owner@example.test
net=joyloop-render-test
cleanup() {
  local code=$?
  if [ $code != 0 ]; then docker logs --tail 40 $net-app 2>&1 | grep -v '"path":"/health"' || true; fi
  docker rm -fv $net-app $net-db $net-mail >/dev/null 2>&1 || true
  docker network rm $net >/dev/null 2>&1 || true
  [ -z "${edge_pid:-}" ] || kill "$edge_pid" 2>/dev/null || true
  grep -v '# joyloop-test$' /etc/hosts > "$TEST_DIR/hosts" && cat "$TEST_DIR/hosts" > /etc/hosts
  rm -f games/dist/vault.html; rm -rf "$TEST_DIR"
  [ $code = 0 ] && echo "All checks passed." || echo "FAILED" >&2
}
trap cleanup EXIT
check() { printf '  ok  %s\n' "$1"; }
sql() { docker exec $net-db psql -U postgres -tAc "$1"; }
wait_up() { for _ in $(seq 1 240); do curl -fsS -o /dev/null http://127.0.0.1:10080/healthz 2>/dev/null && return; sleep 0.5; done; echo "the site did not start" >&2; return 1; }

echo "Building"
# shellcheck disable=SC2086
docker build -q -t joyloop-render -f infrastructure/render/Dockerfile --build-arg SITE_HOST=$SITE_HOST --build-arg GAMES_HOST=$GAMES_HOST ${EXTRA_BUILD_ARGS:-} . >/dev/null
pnpm --filter @h5/games build >/dev/null
WEB_ORIGIN=https://$SITE_HOST pnpm --filter @h5/api games:site >/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$SITE_HOST" -addext "subjectAltName=DNS:$SITE_HOST,DNS:$GAMES_HOST" -keyout "$TEST_DIR/edge.key" -out "$TEST_DIR/edge.crt" 2>/dev/null
echo "127.0.0.1 $SITE_HOST $GAMES_HOST # joyloop-test" >> /etc/hosts
node infrastructure/render/test/edge.mjs & edge_pid=$!

docker network create $net >/dev/null
docker run -d --name $net-db --network $net -e POSTGRES_PASSWORD=pw postgres:16 >/dev/null
docker run -d --name $net-mail --network $net -p 127.0.0.1:8025:8025 axllent/mailpit >/dev/null
for _ in $(seq 1 60); do docker exec $net-db pg_isready -h 127.0.0.1 -q && break; sleep 0.5; done
ADMIN_PASSWORD="$(openssl rand -base64 32)"; export ADMIN_PASSWORD # what Render's generateValue makes
docker run -d --name $net-app --network $net --memory 512m --memory-swap 512m --cpus "${APP_CPUS:-1}" -p 127.0.0.1:10080:10000 \
  -e SITE_HOST -e GAMES_HOST -e ADMIN_EMAIL -e ADMIN_PASSWORD -e PORT=10000 -e RENDER_GIT_COMMIT=test-1 \
  -e TOKEN_SECRET="$(openssl rand -base64 32)" -e DAILY_SEED_SECRET="$(openssl rand -base64 32)" -e REQUIRE_STAFF_MFA=1 \
  -e SEED_ON_START=version -e PUSH_JOB=0 -e WEBHOOK_JOB=0 -e MAIL_ADDRESS=joyloop@example.test -e SMTP_URL=smtp://$net-mail:1025 \
  -e DATABASE_URL=postgres://postgres:pw@$net-db:5432/postgres joyloop-render >/dev/null
SECONDS=0; wait_up; check "the site starts with 512 MB of memory (first start ${SECONDS}s)"

for browser in ${BROWSERS:-chromium}; do
  echo "Checking the site as a visitor and as the owner ($browser)"
  API_ORIGIN=https://$SITE_HOST BROWSER=$browser node infrastructure/production/test/smoke.mjs
  sql "UPDATE users SET mfa_secret=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL WHERE role='admin'" >/dev/null
done

codes="$(for i in $(seq 1 25); do curl -ks -o /dev/null -w '%{http_code}\n' -X POST -H 'x-h5-client: web' -H 'content-type: application/json' -H "X-Forwarded-For: 198.51.100.$i" -d '{"email":"a@b.co","password":"x"}' "https://$SITE_HOST/api/v1/auth/login"; done)"
grep -q 429 <<<"$codes"
check "sign-in attempts are limited even when a visitor fakes their address"

players="$(sql 'SELECT count(*) FROM users')"
docker restart -t 5 $net-db >/dev/null; sleep 3
[ "$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' $net-app)" = "true 0" ]
curl -kfsS --retry 10 --retry-all-errors --retry-delay 1 -o /dev/null "https://$SITE_HOST/api/v1/flags"
check "the site keeps running when the database drops its connections"

echo "Memory in use: $(docker stats --no-stream --format '{{.MemUsage}}' $net-app)"
docker restart -t 10 $net-app >/dev/null; SECONDS=0; wait_up
[ "$(sql 'SELECT count(*) FROM users')" = "$players" ] && [ "$(sql "SELECT count(*) FROM users WHERE role='admin'")" = 1 ]
[ "$(docker inspect -f '{{.State.OOMKilled}}' $net-app)" = false ]
check "after sleeping and waking the accounts are still there (woke in ${SECONDS}s)"
