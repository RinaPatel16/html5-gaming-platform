# Shared by the scripts in this folder.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
compose() { docker compose "$@"; }
say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
need_root() { [ "$(id -u)" = 0 ] || die "please run this with sudo in front"; }
need_setup() { [ -f .env ] || die "the site is not set up yet; run setup.sh first"; }
# One maintenance job at a time (nightly backup, update, restore). Scripts started by a holder inherit the lock.
lock() {
  [ "${JOYLOOP_LOCKED:-}" = 1 ] && return
  exec 9>.lock
  flock -w 1800 9 || die "another backup, update or restore is still running"
  export JOYLOOP_LOCKED=1
}
