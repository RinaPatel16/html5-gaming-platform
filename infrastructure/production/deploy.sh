#!/usr/bin/env bash
# Builds and starts the site from the code in this folder. Used by setup.sh and update.sh.
source "$(dirname "$0")/lib.sh"
need_root; need_setup; lock

say "Building the site (about 5 to 15 minutes the first time)"
compose build api web
say "Preparing the database and the games list"
compose run --rm -T api node --import tsx src/seed.ts
say "Starting the site"
compose up -d --wait --wait-timeout 180 --remove-orphans
docker image prune -f >/dev/null
compose ps --format 'table {{.Service}}\t{{.Status}}'
