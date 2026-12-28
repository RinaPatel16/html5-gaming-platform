#!/usr/bin/env bash
# Starts the API and the website, then opens the public port once both answer. If any of them stops, everything stops,
# so Render restarts the service.
set -euo pipefail
: "${SITE_HOST:?}" "${GAMES_HOST:?}" "${DATABASE_URL:?}" "${SMTP_URL:?}" "${MAIL_ADDRESS:?}"
export WEB_ORIGIN="https://$SITE_HOST" GAMES_ORIGIN="https://$GAMES_HOST" PLAYER_SITE_ORIGIN="https://$SITE_HOST"
export MAIL_FROM="${BRAND_NAME:-Joyloop} <$MAIL_ADDRESS>"
export MEDIA_DIR=/tmp/media BUILDS_DIR=/tmp/builds XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp
export APP_VERSION="${RENDER_GIT_COMMIT:-}"
trap 'kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' TERM INT

(cd apps/api && exec node --max-old-space-size=160 --import tsx src/server.ts) &
(cd apps/web && exec node --max-old-space-size=160 node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000) &
until node -e "Promise.all(['4000/health','3000/robots.txt'].map(p=>fetch('http://127.0.0.1:'+p))).then(r=>process.exit(r.every(x=>x.ok)?0:1),()=>process.exit(1))"; do
  [ "$(jobs -rp | wc -l)" = 2 ] || { echo "The API or the website did not start" >&2; exit 1; }
  sleep 1
done
caddy run --config infrastructure/render/Caddyfile --adapter caddyfile &
wait -n
echo "A part of the site stopped" >&2
exit 1
