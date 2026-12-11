# Architecture

```
 Browser ──► Portal (Next.js, :3000) ──SSR fetch──► API (Express, :4000) ──► PostgreSQL
    │            │  client fetch (cookie + X-H5-Client)      ▲
    │            ▼                                           │
    │      <iframe sandbox> ─────────────► Games origin (:4100, static, strict CSP)
    │            ▲  postMessage (protocol v1, validated by HostBridge)
```

## Components
| Component | Path | Responsibility |
|---|---|---|
| Portal | `apps/web` | SSR/SSG public pages (SEO), client components for personal data, universal player, admin console |
| API | `apps/api` | `/api/v1` REST, auth, catalogue/search, sessions & verification, rewards, admin |
| Games origin | `apps/api/src/gamesServer.ts` | Serves `games/dist` with isolation headers |
| SDK | `packages/sdk` | Protocol types/validation, `H5Game` client, `HostBridge` |
| Games core | `packages/games-core` | Deterministic logic shared by games and verifiers |
| Games | `games/src/<slug>` | Five originals, bundled with esbuild to ~11–15 KB |

## Domain boundaries (route modules)
auth/users (`routes/auth.ts`, `services/merge.ts`), games/catalogue/search (`routes/games.ts`), sessions/scores/leaderboards/daily (`routes/play.ts`, `verifiers.ts`), rewards/achievements (`services/rewards.ts`), player data (`routes/me.ts`), admin/flags/audit (`routes/admin.ts`). Future modules (social, payments, notifications, developer, publisher, tenants) get their own route + service folders.

## Game session flow
1. Portal ensures a session (guest auto-created). 2. `POST /game-sessions {gameSlug, mode}` → server picks seed (daily: `hash(slug,date)`), enforces one ranked daily attempt. 3. Portal loads the iframe and sends `HOST_INIT {sessionNonce, seed, mode}`. 4. Game emits events; HostBridge drops anything not from the frame/origin, with wrong nonce, replayed seq, bad schema, or over rate. 5. On `GAME_OVER` the portal posts `{score, durationMs, replay}` to `/game-sessions/:id/finish`. 6. Server locks the row, checks elapsed time, runs the game's verifier, writes the verdict, grants XP and achievements idempotently in the same transaction.

## Database (PostgreSQL) — `apps/api/src/migrations/001_init.sql`
| Table | Purpose | Privacy class | Key constraints / indexes |
|---|---|---|---|
| users | guests + players | Personal | unique email (citext), unique username (regex), role check |
| user_sessions | revocable login sessions | Operational | idx user_id |
| categories, games, game_categories | catalogue | Public | slug checks, GIN search tsvector, trigram on title |
| licences | rights register | Business | linked from games |
| game_sessions | play sessions + scores + verdicts | Account activity | board index (game, status, mode, finished_at, score); **unique (user, game, daily_date) where mode='daily'** |
| favourites, recent_plays, saves | player data | Account activity | composite PKs; saves versioned |
| achievements, user_achievements | achievements | Account activity | PK (user, achievement) for idempotency |
| reward_ledger | XP ledger | Account activity | **unique idempotency_key**; users.xp is a cache of the sum |
| reports | game issue reports | Mixed | status check |
| homepage_sections, feature_flags | configuration | Public | |
| audit_logs | admin audit trail | Operational | |
Retention (planned, OPS): rejected-session replays 90 days; deleted accounts anonymised immediately; audit logs 2 years.

## API
Versioned under `/api/v1`, documented in `apps/api/src/openapi.ts` (served at `/api/v1/openapi.json`). Auth: httpOnly `h5_session` cookie for the portal (writes need `X-H5-Client: web`), or `Authorization: Bearer` for other clients. Errors: `{error:{code,message,details,requestId}}`. Pagination: `limit` (≤100) + `offset`. Authorization classes: public, guest/player (`requireUser`), player only (`requirePlayer`), staff (`requireRole`).

## Game SDK protocol v1 — `packages/sdk/src/protocol.ts`
Envelope `{protocol:'h5p', v:1, nonce, seq, type, payload}`. Game→host events: GAME_LOADING, GAME_READY{capabilities}, GAME_START, GAME_PAUSE, GAME_RESUME, GAME_SCORE_UPDATE, GAME_LEVEL_COMPLETE, GAME_OVER{score,durationMs,replay?,assisted?,stats?}, GAME_SAVE (≤16 KB), GAME_ERROR, ACHIEVEMENT_UNLOCKED, AD_STARTED/COMPLETED/FAILED. Host→game: HOST_INIT, HOST_RESTART, HOST_PAUSE, HOST_RESUME, HOST_SETTINGS. Capabilities registry: pause, mute, save, score, replay, levels, achievements, daily, practice, hints, keyboard, touch, gamepad, reduced-motion. Limits: 64 KB per message, 48 KB replay, 120-message burst / 60 per second. Client-reported achievements are ignored; the server derives them.

## Scaling path (documented, not built)
Redis for rate limits/cache/sessions → BullMQ for provider sync and notifications → read replicas for leaderboards → CDN for games origin → split services only on evidence.
