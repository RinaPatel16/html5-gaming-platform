# Security review log

## 2026-12-11 — self-review pass (not independent)
Limitation: performed by the same agent that wrote the code; an independent review (separate agent or human) is still required by charter §42.

| # | Finding | Severity | Action |
|---|---|---|---|
| 1 | In dev, portal/API/games share host `localhost` (different ports), so cookies are sent to the games origin's host. httpOnly prevents JS access; CORS + CSRF header + games CSP `connect-src 'self'` block use. | Medium (dev only) | Production must use a separate registrable domain for games (SEC-008). |
| 2 | Portal CSP allows `'unsafe-inline'` scripts (Next.js inline runtime + preference script). | Medium | Move to nonce-based CSP (SEC-011). |
| 3 | Rate limiter is per process. | Medium | Redis store before scaling (FND-015). |
| 4 | Reflex Lab and Prism Breaker scores cannot be replay-verified; bounded only. | Low | Shown as "checked", not "verified"; consider deterministic input replay for Prism Breaker. |
| 5 | Started-but-unfinished daily sessions consume the day's ranked attempt (prevents retry abuse) but could frustrate players whose game crashes. | Low (UX) | Add an admin/appeal path; document in Help. |
| 6 | `/me/export` is a GET with cookie auth; safe (no side effects) but triggers a download from the API origin. | Info | None. |
| 7 | Password reset not implemented; no email verification. | Medium | USR-010 before public beta. |

## 2026-12-12 — independent review (separate reviewer agent, read-only, not the author)
Scope: API (auth, play, me, admin, rewards, merge, mailer, verifiers, migrations), SDK protocol/host/client, Player, password forms, challenge pages, games shell. Method: code reading only; no exploit was executed by the reviewer. Fixes below were made by the author and are covered by the regression tests named.

| # | Finding | Severity | Status |
|---|---|---|---|
| H1 | `mode:'ranked'` + `dailyDate` used a known daily seed for unlimited ranked runs | High | Fixed: any run on a daily seed other than the one daily attempt is practice. Test "H1". |
| H2 | Guest→account merge double-counted achievement XP, carried daily XP for demoted dailies, bypassed the per-day session cap | High | Fixed in `services/merge.ts`. Test "H2". |
| M3 | Daily seeds were a public hash; today's board could be practised before the ranked attempt | Medium | Fixed: HMAC seeds with `DAILY_SEED_SECRET`; practice of today's daily only after the attempt. Test "M3". |
| M4 | Without SMTP, reset links stored readable in the admin outbox; production could run without SMTP | Medium | Fixed: production refuses to start without `SMTP_URL`; delivered emails store links redacted. Localhost keeps readable links by owner decision (ADR-011). |
| M5 | Forgot-password timing revealed whether an account exists | Medium | Fixed: 202 is sent before any account work. |
| L6 | Missing replay caused a 500 | Low | Fixed: neutral rejection. Test "L6". |
| L7 | Parallel challenge creation for one run returned 503 | Low | Fixed: re-select the existing link. |
| L8 | Leaderboard/challenge boards loaded all rows into Node | Low | Fixed: ranking and LIMIT in SQL; rate limits on board reads. |
| L9 | Daily XP cap check could be raced | Low | Fixed: user row locked before the check. |
| L10 | Password change not transactional, didn't cancel reset links or audit | Low | Fixed. |
| L11 | Reset emails could be used to spam a victim | Low | Fixed: max 5 per account per day plus 1 per minute. |
| L12 | Prism Breaker plausible scores can be forged and are ranked | Low | Open: tracked as SCR-012; options are separate "checked" boards or deterministic input replay. |
| L13 | Pair Bloom layout derivable from the seed | Low | Open (design): server-revealed cards; tracked as SCR-013. |
| L14 | Saves accepted for games that don't use saves | Low | Fixed: capability check. Test "L14". Guest storage quota still open. |
| L15 | Account deletion left outbox and reset rows | Low | Fixed: purged on deletion. |
| L16 | Portal CSP allows inline scripts | Low | Open: SEC-011. |
| I | Games share one origin; no GAMES_ORIGIN≠WEB_ORIGIN check; no email verification; CSP only on HTML paths | Info | Startup check added. Others tracked (SEC-008, USR-023). |
