# Changelog

## 0.5.0 (2026-12-13): Phase 3
- Three new originals: Mine Meadow (server-revealed, server-scored), Orchard Merge, Stack Four (computer replayed on the server). Design docs and IP roadmap.
- Play integrity: server-revealed cards, variants with their own boards, board resets with snapshots and history, hint policy, score review and removal, player appeals.
- Player: 3 save slots with export/import, control remapping, left-handed layout, sensitivity, theatre mode, back-button guard, offline vault.
- Consented first-party analytics, admin dashboard, A/B experiments with automatic guardrail stop.
- Support centre with structured bug reports; admin support queue.
- Admin: players and staff (suspend with reason, roles, last-admin protection), health view, bulk changes, CSV exports, trash with restore, settings history and rollback. Later admin modules split by phase (ADR-017).
- Game guides for all 8 games, double opt-in newsletter, press kit, code of conduct (ADR-018), launch plan, demand experiments plan.
- Backups and restore scripts, Web Vitals budget test, load test, disaster recovery doc.
- Fixes: restore works across pg_dump versions; home banners render on the server (no layout shift).

## 0.4.0 (2026-12-12): Phase 2 complete
- Cloud saves in games, with a choice when two devices conflict; Challenge Links with their own boards.
- Independent security review: fixes for 2 high, 3 medium and 9 low findings (docs/SECURITY_REVIEW.md).
- Admin can edit homepage sections, categories and badge rules; per-game progress reset.
- Provider import pipeline (flag-gated, drafts only, licence needed to publish); structured logs; Dependabot.
- E2E tests on Chromium, Firefox and WebKit in CI.

## 0.3.0 — 2026-12-11
- Forgotten password (emailed single-use link), signed-in password change, email outbox with optional SMTP, admin outbox view.
- Owner decisions recorded (ADR-011).

## 0.2.0 — 2026-12-11
- Five original games, sandboxed games origin, SDK protocol v1 + host bridge.
- Next.js portal: discovery, search, categories, A–Z, daily hub, leaderboards, profile, auth, admin, SEO, preferences.
- API: accounts, sessions, verification, rewards ledger, saves, reports, flags, audit, OpenAPI.
- Playwright E2E + axe accessibility checks; CI workflow; Docker files.
- Requirements register (376 rows), competitor research (60 platforms), ADRs 001–010.

## 0.1.0 — 2026-12-10
- Monorepo foundation, SDK protocol, shared game logic, API skeleton (60 tests).
