# Changelog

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
