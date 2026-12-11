# Test report — 2026-12-11 (updated after password reset)

All results below were produced by commands executed in the build container. Nothing is reported that was not run.

| Suite | Command | Result |
|---|---|---|
| games-core unit (rng, Glowworm, Pair Bloom, Sprint Sums, Reflex, Prism Breaker, replay) | `pnpm --filter @h5/games-core test` | 17 / 17 passed |
| SDK protocol | `pnpm --filter @h5/sdk test` | 6 / 6 passed |
| API integration (real Postgres 16, h5test DB) | `pnpm --filter @h5/api test` | 42 / 42 passed |
| Type check | `pnpm -r typecheck` | passed (games, api, web, packages) |
| Game bundles | `pnpm --filter games build` | 5 bundles, 11.3–14.5 KB each |
| Web production build | `pnpm --filter web build` | passed, 30 pages |
| E2E desktop Chrome (12 flows incl. axe on 13 pages) + mobile Pixel 7 | `pnpm test:e2e` | 14 / 14 passed (13 desktop incl. password reset flow + axe on 15 pages, 1 mobile) |

## Not yet run
- Firefox and WebKit E2E (browsers not installed in container).
- CI workflow on GitHub Actions (committed, first run pending).
- Docker images (Docker Hub blocked from container; Dockerfiles untested).
- Load/performance tests, real-device tests, screen-reader manual pass.
