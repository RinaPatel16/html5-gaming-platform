# Test report: 2026-12-24 (Phase 8)

Every result below comes from a command that was actually run, locally or in GitHub Actions. No result is reported for anything that was not run.

| Suite | Command | Result |
|---|---|---|
| games-core unit | `pnpm --filter @h5/games-core test` | 36 / 36 passed |
| SDK protocol and publishing bridge | `pnpm --filter @h5/sdk test` | 20 / 20 passed |
| API integration (real Postgres 16; Redis 7 and Meilisearch 1.12 for their tests) | `pnpm --filter @h5/api test` | 234 / 234 passed (23 files; new in Phase 8: nlsearch, innovation) |
| Type check | `pnpm -r typecheck` | passed |
| E2E, local Chromium desktop | `npx playwright test --project=desktop-chrome` | 74 / 76 passed in the full run (9.1 min); the phone-controller test failed (the game's Play button was not focused, fixed in the test) and the React Native test after it did not run; both then passed on re-run, the phone test 3 times in a row |
| E2E, GitHub Actions on Chromium, Firefox and WebKit | CI run 51595432902 on main (5e9e1b1) | games-core 36, SDK 20, API 234 passed; E2E 215 passed, 15 skipped by design, 0 failed (28.8 min) |
| Core Web Vitals budget (Chromium, production build, lab) | `tests/e2e/perf.spec.ts` | LCP ≤ 304 ms, CLS ≤ 0.007, INP ≤ 64 ms on the 6 pages measured |
| Load test (local, 25 virtual users, 30 s) | `node scripts/load-test.mjs` | p95 130.6 ms, 672.8 req/s, 0 errors (docs/perf/LOAD_TEST.md) |
| Search benchmark (SRC-013) | `npx tsx apps/api/scripts/search-bench.ts 5000 20000 50000` | Postgres p95 65 / 236 / 552 ms, Meilisearch p95 66 / 66 / 68 ms at 5k / 20k / 50k games (docs/perf/SEARCH_BENCHMARK.md) |
| Backup and restore | API test "backups and restore (SEC-015)" | restored data identical; bad checksum and non-empty target refused |

Skipped by design: the Web Vitals tests on Firefox and WebKit (those engines do not expose LCP/layout-shift entries), the offline test on WebKit, and mobile-only or desktop-only flows on the other project.

## Docker compose
Run 2026-12-24: `docker build` of api.Dockerfile and web.Dockerfile (through this environment's proxy, with its CA passed as the optional `ca` build secret), then `docker compose up` with ports moved off the local dev stack. Postgres became healthy; the API applied all 31 migrations and seeded; `/health` 200, `/api/v1/games` listed the catalogue; the games origin served `prism-breaker/index.html` (200); the web container rendered `/` and `/games` with the catalogue from the API. Stack and volume removed afterwards.

## WebKit and Firefox CI failures (2026-12-26)
CI now prints, on failure, what each failed test saw (console and page errors, failed requests, from the Playwright traces) and the API's error lines, because artifacts cannot be downloaded here. A manual "Browser debug" workflow runs one browser or all three, on any commit.
- WebKit alone on today's code: 68 / 68 passed twice (rate limits on: run 51911249842; off: 51911252030). All three browsers on the commit before today's changes (6e2588d): 215 passed (51916579949).
- Failing full runs showed one cause: actions before the page had hydrated. WebKit, "player creations": POST /creations returned 400 (the level name typed before hydration was lost). WebKit, "admin users": POST /auth/login returned 400 (empty sign-in). Firefox, "swipe": the feed's own scrolling moved the page and the Play button went under the sticky header, then the card was no longer the active one and its button stayed disabled. The live room failure (WebKit, 51906689406) had no trace (it ran before the diagnostics existed); its pattern, a game frame that never got going right after the page loaded, fits the same cause, but that is not proven.
- After the fix (f4d2ca0): two full runs on Chromium, Firefox and WebKit both passed, 215 passed and 15 skipped by design, 0 failed (CI 51920672671 and Browser debug 51920680306).
- Fixed in the product (see CHANGELOG), not by longer waits; the 15 s waits added earlier were removed. One test locator was narrowed (`fieldset:not(.hydration-gate)`).

## Developer kits (2026-12-26)
- API: `developers.test.ts` DEV-014 now has 3 tests: the starters as before; the games-site policy; Unity and Construct stand-in builds through file checks and browser certification. Before the policy change the Unity stand-in failed certification ("Loading the script 'blob:…' violates … script-src 'self'"). A Construct stand-in that starts after the page has loaded got no session without the new hello answer, and became ready with it (checked by hand in Chromium).
- SDK: 2 new tests for the hello handshake (22 / 22).
- CI run 51902897596 (ca02084): API 236, SDK 22, games-core 36 passed; E2E 202 passed, 1 failed: "player creations" on WebKit did not reach the saved creation page within 5 s (it failed the same way once before, on 2026-12-24, and passed in other runs). The waits after saving are now 15 s; if it fails again it needs a closer look on WebKit.
- CI run 51906689406 (6e3e9b1): API, SDK and games-core passed; E2E 190 passed, then "live room" failed on WebKit (column button click timed out) and the remaining 24 did not run. Recorded as an open WebKit flake in KNOWN_ISSUES.
- Local run 2026-12-26: typecheck passed; API 236 / 236 (+1 later: a push test the player asks for is sent in quiet hours); SDK 22 / 22; games-core 36 / 36; E2E desktop Chromium 76 / 76 (8.4 min). Two earlier E2E runs that day stopped on the local sign-up rate limit (left by repeated runs) and on the push test, which failed only during quiet hours; the second was a product bug and is fixed.

## Phase 8 notes
- CI runs 51584933696 (65e6208) and 51588485298 (d25aea7): API, unit and most E2E passed; failures were the phone step of the educator test (Chromium and Firefox: the test read the text code before it was sent) and the kiosk idle reset on Firefox (the clock was moved once while the idle timer was still being set). Both tests now wait properly and passed locally on Chromium; the next CI run checks Firefox and WebKit.
- New E2E tests: plain-language search, concierge, swipe feed and retro page; coach tip and adaptive help after practice runs, yearbook, journey and shared replays; phone as controller (two browser contexts); React Native WebView (Android WebView profile with a stand-in app bridge, not a real device).

## Phase 7 notes
- Phone sign-in, carrier billing and partner sign-in run against test adapters (codes read from the test SMS outbox); no real SMS or carrier was used.
- Picture-in-picture was opened for real in headless Chromium; Firefox has no page picture-in-picture, so the test checks the button is absent there.
- The publishing bridge E2E serves an exported build from a separate local server standing in for another portal.
- The white-label and school-site E2Es wait 31 seconds for the API to learn new site addresses.
- GitHub Actions results for the Phase 7 commit are recorded below once the run finishes.

## Phase 6 notes
- Web push E2E uses a local stand-in push service because headless Chromium has no push service; the server's real encryption and delivery run against it.
- Separate admin site: API refusal tested; the web redirects were checked by hand with curl on a second local instance (ADMIN_SITE=1 on port 3001: / and /games redirect, /admin and /login serve).
- Competitor recheck (RES-006): all three sites still unreachable from this environment; recorded in research/COMPETITOR_EVIDENCE.md.

## Not yet run
- Real-device tests and a manual screen-reader pass (UX-003 needs a specialist).
- Load tests against production-like hosting (localhost only until the owner decides, ADR-011).
