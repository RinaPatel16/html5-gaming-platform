# Test report: 2026-12-17 (Phase 4)

Every result below comes from a command that was actually run, locally or in GitHub Actions. No result is reported for anything that was not run.

| Suite | Command | Result |
|---|---|---|
| games-core unit | `pnpm --filter @h5/games-core test` | 34 / 34 passed |
| SDK protocol | `pnpm --filter @h5/sdk test` | 12 / 12 passed |
| API integration (real Postgres 16) | `pnpm --filter @h5/api test` | 152 / 152 passed (3 files) |
| Type check | `tsc --noEmit` in api, web, games | passed |
| E2E, local Chromium (desktop + mobile emulation) | `npx playwright test --project=desktop-chrome --project=mobile-chrome` | 33 tests: 32 passed in the full run; 1 failed on an out-of-date count (Brain Gym now has 7 games), fixed and re-run: passed |
| E2E, GitHub Actions on Chromium, Firefox and WebKit | CI on main | run in progress at the time of writing; see PROJECT_STATE for the final result |
| Core Web Vitals budget (Chromium, production build, lab) | `tests/e2e/perf.spec.ts` | LCP ≤ 304 ms, CLS ≤ 0.007, INP ≤ 64 ms on the 6 pages measured |
| Load test (local, 25 virtual users, 30 s) | `node scripts/load-test.mjs` | p95 130.6 ms, 672.8 req/s, 0 errors (docs/perf/LOAD_TEST.md) |
| Backup and restore | API test "backups and restore (SEC-015)" | restored data identical; bad checksum and non-empty target refused |

Skipped by design: the Web Vitals tests on Firefox and WebKit (those engines do not expose LCP/layout-shift entries), the offline test on WebKit, and mobile-only or desktop-only flows on the other project.

## Not yet run
- Docker images (Dockerfiles untested in this environment).
- Real-device tests and a manual screen-reader pass (UX-003 needs a specialist).
- Load tests against production-like hosting (localhost only until the owner decides, ADR-011).
