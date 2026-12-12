# Project state

Last updated: 2026-12-12 (Phase 2 complete pending the cross-browser CI run)

## Progress (count-based, see ADR-010)
**Overall: 42.3% complete** (162 of 383 requirements tested; 16 more implemented but not yet fully tested; 4 intentionally excluded and tracked)

| Phase | Requirements | Tested | Implemented (untested) | % complete |
|---|---|---|---|---|
| 0 | 18 | 1 | 13 | 5.6% |
| 1 | 14 | 12 | 2 | 85.7% |
| 2 | 145 | 144 | 1 | 99.3% |
| 3 | 70 | 4 | 0 | 5.7% |
| 4 | 49 | 0 | 0 | 0% |
| 5 | 19 | 1 | 0 | 5.3% |
| 6 | 36 | 0 | 0 | 0% |
| 7 | 19 | 0 | 0 | 0% |
| 8 | 13 | 0 | 0 | 0% |

| Priority | Requirements | Tested | % complete |
|---|---|---|---|
| P0 | 167 | 140 | 83.8% |
| P1 | 78 | 22 | 28.2% |
| P2 | 92 | 0 | 0% |
| P3 | 40 | 0 | 0% |
| P4 | 6 | 0 | 0% |

% = requirements with status **Tested** ÷ all non-excluded requirements in `docs/requirements/REQUIREMENTS.csv`. Regenerate with `pnpm req:stats --md`.

## What works today (locally verified)
- Portal (Next.js): home with Smart Play chips and rails, catalogue with filters, search + autocomplete, 37 categories, A–Z directory, Surprise me, game pages with JSON-LD, daily hub with Passport and archive, leaderboards, profile (favourites, recents, history, saves, export, delete), login/register with guest upgrade, admin (games, reports, flags, audit), info pages, sitemap/robots/manifest, preferences (theme, lite, reduced motion, large text, mute).
- Five original games (Glowworm, Pair Bloom, Sprint Sums, Reflex Lab, Prism Breaker), sandboxed on an isolated origin with strict CSP, talking through SDK protocol v1.
- API (Express + Postgres): guest/real accounts, sessions, CSRF guard, rate limits, server-chosen seeds, replay/plausibility verification, idempotent XP/achievement ledger, daily ranked attempt, leaderboards, saves with optimistic versioning, reports, feature flags, audit log, OpenAPI.

## Owner decisions (ADR-011)
Brand Joyloop · localhost hosting until complete · owner does legal review · owner Gmail as temporary sender (app password needed for real delivery).

## Recently added
2026-12-12: cloud saves in all five games; Challenge Links; independent security review (2 high, 3 medium, 9 low fixed); admin configuration (homepage, categories, badge rules); per-game progress reset; provider import pipeline (flag-gated, drafts only); structured logs; Dependabot; cross-browser E2E in CI (Chromium, Firefox, WebKit).
Prior competitor workbook reconciled: all 84 features mapped, 4 requirements added (research/PRIOR_WORKBOOK_RECONCILIATION.md).
Forgotten-password and change-password flows with an email outbox (USR-019..021).

## Next
Phase 3 (social and community foundations, accessibility audit, performance budgets) per ROADMAP.md. Phase 0 sign-off waits for the owner's review of BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD.
