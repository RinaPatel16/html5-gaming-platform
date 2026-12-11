# html5-gaming-platform

An original, mobile-first HTML5 gaming platform: instant guest play, original studio games, fair (server-verified) leaderboards, daily challenges, and the foundations for a developer, publisher and enterprise ecosystem.

**Working brand name:** Joyloop (pending trademark and domain checks; see `docs/BUSINESS_MODEL.md`).
**Status:** Phase 1 (Foundation) complete, Phase 2 (Functional MVP) in progress. Live progress: `node scripts/req-stats.mjs`. Details: `docs/PROJECT_STATE.md`.

## What works today
- **Portal** (`apps/web`, Next.js 16): home with configurable sections, Smart Play (time/mood/accessibility), catalogue with filters, A–Z directory, typo-tolerant search with autocomplete, game pages with player, leaderboards, daily challenges with Passport and archive, profile (XP, levels, achievements, history, favourites, data export, delete), sign-in/register, staff admin console, SEO (sitemap, robots, canonical, JSON-LD), light/dark themes, Lite Mode, reduced motion, large text.
- **API** (`apps/api`, Express 5 + PostgreSQL): `/api/v1` catalogue, search, sessions, verified scores, leaderboards, rewards ledger, achievements, guest accounts and merge, cloud saves, reports, feature flags, admin with RBAC and audit log. OpenAPI at `/api/v1/openapi.json`.
- **Games origin** (served by the API process on its own port/origin): five original games, 11–15 KB each.
- **Game SDK** (`packages/sdk`): versioned postMessage protocol (14 standard events), client SDK for games, validated host bridge, SDK inspector (`?inspector` on any game page).
- **Shared game logic** (`packages/games-core`): deterministic simulations used by both the games and the server-side replay verifiers.

| Game | Genre | Score integrity |
|---|---|---|
| Glowworm | Grid crawler | Replay-verified |
| Pair Bloom | Memory (fully keyboard/screen-reader playable) | Replay-verified, hints marked assisted |
| Sprint Sums | 60-second quick maths | Replay-verified |
| Reflex Lab | Reaction time | Plausibility-checked |
| Prism Breaker | Brick breaker | Plausibility-checked |

## Run locally

Requirements: Node 22+, pnpm 10+, PostgreSQL 14+ (or Docker).

```bash
pnpm install
cp .env.example .env            # adjust DATABASE_URL if needed
createdb h5dev                  # or: docker compose -f infrastructure/docker/compose.yml up -d db
pnpm --filter @h5/games build   # builds the 5 games into games/dist
DEV_ADMIN_EMAIL=admin@example.test DEV_ADMIN_PASSWORD='dev admin password' pnpm db:seed
pnpm dev:api                    # API :4000 and isolated games origin :4100
pnpm dev:web                    # portal :3000  → open http://localhost:3000
```

Everything in Docker: `docker compose -f infrastructure/docker/compose.yml up --build`.

## Test

```bash
pnpm -r typecheck
pnpm --filter @h5/games-core test       # game logic + replay determinism
pnpm --filter @h5/sdk test              # protocol, host bridge security
createdb h5test && pnpm --filter @h5/api test   # API integration (uses TEST_DATABASE_URL or postgres://postgres@localhost:5432/h5test)
# E2E (needs the stack running, web in production mode):
pnpm --filter @h5/web build && pnpm --filter @h5/web start &
npx playwright test
```

Latest results: `docs/TEST_REPORT.md`.

## Repository map
```
apps/api          REST API, games origin server, migrations, seed, verifiers
apps/web          Next.js portal
games/            original games (src/<slug>) → dist/<slug>
packages/sdk      game ↔ host protocol, client SDK, host bridge
packages/games-core  deterministic game logic + replay scoring
tests/e2e         Playwright end-to-end tests
docs/             project memory: state, decisions, architecture, requirements register, research
infrastructure/   Docker
scripts/          register tooling
```

Read `AGENTS.md` before contributing.
