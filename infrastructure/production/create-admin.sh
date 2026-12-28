#!/usr/bin/env bash
# Creates the admin account, or gives an existing account a new password and admin rights. Shows the password once.
#   sudo ./create-admin.sh you@example.com
source "$(dirname "$0")/lib.sh"
need_root; need_setup
[ $# -eq 1 ] || die "usage: sudo ./create-admin.sh you@example.com"
compose exec -T api node --import tsx scripts/create-admin.ts "$1"
