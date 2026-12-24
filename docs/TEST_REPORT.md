# Test report: 2026-12-24 (Phase 6)

Every result below comes from a command that was actually run, locally or in GitHub Actions. No result is reported for anything that was not run.

| Suite | Command | Result |
|---|---|---|
| games-core unit | `pnpm --filter @h5/games-core test` (CI) | 34 / 34 passed |
| SDK protocol | `pnpm --filter @h5/sdk test` (CI) | 12 / 12 passed |
| API integration (real Postgres 16, Redis 7 for the Redis test) | `pnpm --filter @h5/api test` | 210 / 210 passed (15 files; new in Phase 6: developers, builds, devservices, creations, marketplace, redis, telemetry and admin-site, push) |
| Type check | `pnpm -r typecheck` | passed |
| E2E, local Chromium desktop | `npx playwright test --project=desktop-chrome` | 66 / 66 passed (6.4 min) |
| E2E, GitHub Actions on Chromium, Firefox and WebKit | CI run 51531376738 on main (a910f6b) | unit, API (182) and E2E: 167 passed, 15 skipped by design, 0 failed |
| Core Web Vitals budget (Chromium, production build, lab) | `tests/e2e/perf.spec.ts` | LCP ≤ 304 ms, CLS ≤ 0.007, INP ≤ 64 ms on the 6 pages measured |
| Load test (local, 25 virtual users, 30 s) | `node scripts/load-test.mjs` | p95 130.6 ms, 672.8 req/s, 0 errors (docs/perf/LOAD_TEST.md) |
| Backup and restore | API test "backups and restore (SEC-015)" | restored data identical; bad checksum and non-empty target refused |

Skipped by design: the Web Vitals tests on Firefox and WebKit (those engines do not expose LCP/layout-shift entries), the offline test on WebKit, and mobile-only or desktop-only flows on the other project.

## Docker compose
Run 2026-12-24: `docker build` of api.Dockerfile and web.Dockerfile (through this environment's proxy, with its CA passed as the optional `ca` build secret), then `docker compose up` with ports moved off the local dev stack. Postgres became healthy; the API applied all 31 migrations and seeded; `/health` 200, `/api/v1/games` listed the catalogue; the games origin served `prism-breaker/index.html` (200); the web container rendered `/` and `/games` with the catalogue from the API. Stack and volume removed afterwards.

## Phase 6 notes
- Web push E2E uses a local stand-in push service because headless Chromium has no push service; the server's real encryption and delivery run against it.
- Separate admin site: API refusal tested; the web redirects were checked by hand with curl on a second local instance (ADMIN_SITE=1 on port 3001: / and /games redirect, /admin and /login serve).
- Competitor recheck (RES-006): all three sites still unreachable from this environment; recorded in research/COMPETITOR_EVIDENCE.md.

## Not yet run
- Real-device tests and a manual screen-reader pass (UX-003 needs a specialist).
- Load tests against production-like hosting (localhost only until the owner decides, ADR-011).
