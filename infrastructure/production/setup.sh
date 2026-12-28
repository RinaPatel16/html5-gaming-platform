#!/usr/bin/env bash
# First-time setup on a new Ubuntu server: installs Docker, asks a few questions, creates secrets, starts the site,
# makes the admin account and schedules nightly backups. Safe to run again: it keeps the answers it already has.
#   sudo ./setup.sh
source "$(dirname "$0")/lib.sh"
need_root

# ask VARIABLE "question" pattern "hint": uses the variable if it is already set, otherwise asks until it matches.
ask() {
  local value="${!1:-}"
  while ! [[ "$value" =~ $3 ]]; do
    [ -z "$value" ] || echo "  $4"
    [ -z "${!1:-}" ] || die "$1 is not valid. $4"
    if [ "${5:-}" = secret ]; then read -r -s -p "$2: " value; echo; else read -r -p "$2: " value; fi
    if [ "${5:-}" = secret ]; then value="${value//[[:space:]]/}"; else value="${value,,}"; fi
  done
  printf -v "$1" %s "$value"
}
urlencode() { local s="$1" out='' c i; for ((i = 0; i < ${#s}; i++)); do c="${s:i:1}"; case "$c" in [a-zA-Z0-9._~-]) out+="$c" ;; *) printf -v c '%%%02X' "'$c"; out+="$c" ;; esac; done; printf %s "$out"; }

if ! docker compose version >/dev/null 2>&1; then
  say "Installing Docker"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q docker.io docker-compose-v2 docker-buildx curl git openssl
  systemctl enable --now docker
fi

if [ -f .env ]; then
  say "Keeping the settings already saved in $PWD/.env"
else
  say "A few questions. Your answers are saved only on this server, in $PWD/.env."
  host='^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'
  mail='^[^[:space:]@<>"]+@[^[:space:]@<>"]+\.[^[:space:]@<>"]+$'
  ask SITE_HOST "Website address, for example joyloop.duckdns.org" "$host" "Type only the name, without https:// or a slash."
  ask GAMES_HOST "Games address, for example joyloop-games.duckdns.org" "$host" "Type only the name, without https:// or a slash."
  case "$GAMES_HOST" in "$SITE_HOST" | *".$SITE_HOST") die "the games address must be a separate name, not $SITE_HOST or a part of it" ;; esac
  ask MAIL_ADDRESS "Gmail address that sends the site's emails" "$mail" "That does not look like an email address."
  if [ -z "${SMTP_URL:-}" ]; then
    ask GMAIL_APP_PASSWORD "Gmail app password, 16 letters (hidden while you type)" '^[a-z]{16}$' "A Gmail app password has 16 letters. It is not your normal Gmail password." secret
    SMTP_URL="smtps://$(urlencode "$MAIL_ADDRESS"):$GMAIL_APP_PASSWORD@smtp.gmail.com:465"
  fi
  if [ -z "${BACKUP_UPLOAD_URL+x}" ]; then
    read -r -p "Backup upload link from Oracle (press Enter to add it later): " BACKUP_UPLOAD_URL
  fi
  case "$BACKUP_UPLOAD_URL" in '' | https://*/o | https://*/o/) ;; *) die "the backup link should start with https:// and end with /o/" ;; esac
  (umask 077; cat > .env.new <<EOF
# Joyloop server settings and secrets. Never share or commit this file.
SITE_HOST=$SITE_HOST
GAMES_HOST=$GAMES_HOST
BRAND_NAME=Joyloop
MAIL_ADDRESS=$MAIL_ADDRESS
SMTP_URL='$SMTP_URL'
POSTGRES_PASSWORD=$(openssl rand -hex 24)
TOKEN_SECRET=$(openssl rand -hex 32)
DAILY_SEED_SECRET=$(openssl rand -hex 32)
BACKUP_KEEP_DAYS=14
BACKUP_UPLOAD_URL=$BACKUP_UPLOAD_URL
EOF
  )
  mv .env.new .env
fi

./deploy.sh

say "Checking the email account"
compose exec -T api node --import tsx scripts/check-mail.ts || echo "The site is running, but it cannot send emails yet. See 'Email is refused' in docs/DEPLOYMENT.md."

say "Scheduling the nightly backup (02:30 UTC)"
echo "30 2 * * * root $PWD/backup.sh > $PWD/backups/last-run.log 2>&1" > /etc/cron.d/joyloop-backup
./backup.sh

site="$(sed -n 's/^SITE_HOST=//p' .env)"; games="$(sed -n 's/^GAMES_HOST=//p' .env)"
say "Checking the public addresses (certificates can take a minute)"
failed=''
for url in "https://$site/" "https://api.$site/health" "https://$games/health"; do
  ok=''
  for _ in $(seq 1 "${CHECK_TRIES:-24}"); do if curl -fsS -o /dev/null --max-time 10 "$url" 2>/dev/null; then ok=1; break; fi; sleep 5; done
  if [ -n "$ok" ]; then echo "  works: $url"; else echo "  NOT reachable: $url"; failed=1; fi
done
[ -z "$failed" ] || die "some addresses do not answer yet. See 'The site does not open' in docs/DEPLOYMENT.md, then run this again."

if [ "$(compose exec -T db psql -U joyloop -tAc "SELECT count(*) FROM users WHERE role='admin' AND deleted_at IS NULL")" = 0 ]; then
  say "Creating your admin account"
  ask ADMIN_EMAIL "Your email address for the admin account" '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' "That does not look like an email address."
  ./create-admin.sh "$ADMIN_EMAIL"
fi
say "Done. Your site is at https://$site"
