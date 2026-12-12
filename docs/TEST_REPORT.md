# Test report: 2026-12-12

Every result below comes from a command that was actually run, locally or in GitHub Actions. No result is reported for anything that was not run.

| Suite | Command | Result |
|---|---|---|
| games-core unit | `pnpm --filter @h5/games-core test` | 17 / 17 passed |
| SDK protocol | `pnpm --filter @h5/sdk test` | 6 / 6 passed |
| API integration (real Postgres 16) | `pnpm --filter @h5/api test` | 63 / 63 passed |
| Type check | `pnpm -r typecheck` | passed (all 5 packages) |
| Dependency audit (prod, high+) | `pnpm audit --prod --audit-level high` | no known vulnerabilities |
| E2E, local Chrome (22 desktop flows + 1 mobile) | `pnpm test:e2e` | 23 / 23 passed |
| E2E, GitHub Actions on Chromium, Firefox and WebKit | CI workflow | see the latest run on main (earlier run before this batch: 45 of 46 passed; the one Firefox timing issue is fixed) |

## Not yet run
- Firefox and WebKit can't be downloaded in the build container, so they run only in CI.
- Docker images (Docker Hub blocked from container; Dockerfiles untested).
- Load/performance tests, real-device tests, screen-reader manual pass.
