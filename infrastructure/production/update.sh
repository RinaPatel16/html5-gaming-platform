#!/usr/bin/env bash
# Gets the newest version from GitHub, takes a backup, then rebuilds and restarts the site.
source "$(dirname "$0")/lib.sh"
need_root; need_setup; lock
./backup.sh
say "Getting the newest version"
git -C ../.. pull --ff-only
exec ./deploy.sh
