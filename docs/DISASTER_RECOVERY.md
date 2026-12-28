# Backups and disaster recovery (SEC-015)

## Targets
| | Target | How |
|---|---|---|
| RPO (data we can lose) | ≤ 24 h now; ≤ 15 min after launch | Nightly `scripts/backup.sh`; at launch add the host's point-in-time recovery (WAL archiving) |
| RTO (time to recover) | ≤ 2 h | Restore the newest dump into a fresh database and repoint `DATABASE_URL` |
| Retention | 14 daily dumps (`BACKUP_KEEP_DAYS`) | Older dumps deleted by the script |

## What is backed up
- **PostgreSQL** (everything that matters: accounts, sessions, ledger, audit log, saves, settings). Custom-format `pg_dump`, compressed, with a SHA-256 checksum beside each file.
- **Game builds** are reproducible from git (`pnpm --filter ./games build`); screenshots are committed in `games/media`.
- **Secrets** (`TOKEN_SECRET`, `DAILY_SEED_SECRET`, mail credentials) live in the host's secret store, never in backups. Losing `TOKEN_SECRET` signs everyone out and forces staff to re-enrol two-step sign-in (ADR-014).

## Running
```
DATABASE_URL=postgres://... BACKUP_DIR=/var/backups/joyloop scripts/backup.sh          # nightly (cron 02:30 UTC)
TARGET_DATABASE_URL=postgres://.../joyloop_restore scripts/restore.sh <dump>          # restore into an empty database
```
`restore.sh` refuses a dump whose checksum does not match and refuses a non-empty target unless `RESTORE_FORCE=1`.
On the one-server production setup, `infrastructure/production/backup.sh` does this nightly with uploads included and copies the result to Object Storage; `restore.sh` beside it puts a backup back (docs/DEPLOYMENT.md).

## Restore drill
The automated test `backups and restore (SEC-015)` runs on every CI build: it backs up the test database, restores into a new empty database, compares row counts for users, games, sessions, ledger, audit log, saves and migrations, and checks the two refusals. Do a manual drill monthly after launch and record the time taken here.

## Scenarios
1. **Bad deploy corrupts data:** stop writes (maintenance page), restore the last good dump to a new database, replay nothing (ledger is idempotent; players may need to replay up to RPO), repoint, post a status note.
2. **Database host lost:** provision a new instance, restore the newest off-site dump, update `DATABASE_URL`, run migrations (they are idempotent), smoke-test with `/health` and the Playwright suite.
3. **Accidental admin change:** use the audit log (every admin write has before/after and a reason) to put the value back; no restore needed.
4. **Leaked secret:** rotate it in the secret store and restart; rotating `TOKEN_SECRET` signs everyone out.
