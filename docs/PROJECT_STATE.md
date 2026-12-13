# Project state

Last updated: 2026-12-13 (Phase 3 complete except 7 owner/external-gated items; see below)

## Progress (count-based, see ADR-010)
**Overall: 56.9% complete** (223 of 392 requirements tested; 14 more implemented but not yet fully tested; 4 intentionally excluded and tracked)

| Phase | Requirements | Tested | Implemented (untested) | % complete |
|---|---|---|---|---|
| 0 | 18 | 1 | 13 | 5.6% |
| 1 | 14 | 13 | 1 | 92.9% |
| 2 | 145 | 145 | 0 | 100% |
| 3 | 70 | 63 | 0 | 90% |
| 4 | 53 | 0 | 0 | 0% |
| 5 | 20 | 1 | 0 | 5% |
| 6 | 38 | 0 | 0 | 0% |
| 7 | 21 | 0 | 0 | 0% |
| 8 | 13 | 0 | 0 | 0% |

| Priority | Requirements | Tested | % complete |
|---|---|---|---|
| P0 | 167 | 147 | 88% |
| P1 | 79 | 55 | 69.6% |
| P2 | 100 | 20 | 20% |
| P3 | 40 | 1 | 2.5% |
| P4 | 6 | 0 | 0% |

% = requirements with status **Tested** ÷ all non-excluded requirements in `docs/requirements/REQUIREMENTS.csv`. Regenerate with `pnpm req:stats --md`.

## What works today (locally verified)
- Phase 3 additions: 8 original games (new: Mine Meadow, Orchard Merge, Stack Four); server-revealed cards and patches; board variants, resets, snapshots, history; hint policy; score review and player appeals; 3 save slots with export/import; controls remapping, left-handed layout, theatre mode, back-button guard; offline vault and service worker; consented first-party analytics and A/B experiments with guardrails; support centre with structured bug reports; admin players/staff (suspend, roles), health, bulk changes, CSV exports, trash and settings rollback; game guides, double opt-in newsletter, press kit, code of conduct; backups and restore; Web Vitals budget and load test.
- Portal (Next.js): home with Smart Play chips and rails, catalogue with filters, search + autocomplete, 37 categories, A–Z directory, Surprise me, game pages with JSON-LD, daily hub with Passport and archive, leaderboards, profile (favourites, recents, history, saves, export, delete), login/register with guest upgrade, admin (games, reports, flags, audit), info pages, sitemap/robots/manifest, preferences (theme, lite, reduced motion, large text, mute).
- Five original games (Glowworm, Pair Bloom, Sprint Sums, Reflex Lab, Prism Breaker), sandboxed on an isolated origin with strict CSP, talking through SDK protocol v1.
- API (Express + Postgres): guest/real accounts, sessions, CSRF guard, rate limits, server-chosen seeds, replay/plausibility verification, idempotent XP/achievement ledger, daily ranked attempt, leaderboards, saves with optimistic versioning, reports, feature flags, audit log, OpenAPI.

## Owner decisions (ADR-011)
Brand Joyloop · localhost hosting until complete · owner does legal review · owner Gmail as temporary sender (app password needed for real delivery).

## Recently added
2026-12-12: cloud saves in all five games; Challenge Links; independent security review (2 high, 3 medium, 9 low fixed); admin configuration (homepage, categories, badge rules); per-game progress reset; provider import pipeline (flag-gated, drafts only); structured logs; Dependabot; cross-browser E2E in CI (Chromium, Firefox, WebKit).
Prior competitor workbook reconciled: all 84 features mapped, 4 requirements added (research/PRIOR_WORKBOOK_RECONCILIATION.md).
Forgotten-password and change-password flows with an email outbox (USR-019..021).

## Phase 3: what is left (all need the owner or an outside party)
- USR-012 Google/Apple sign-in: needs OAuth app registration with Google and Apple (agreements).
- UX-003 manual WCAG audit with screen readers: needs a specialist (automated axe checks run on 33 pages).
- UX-011 high-fidelity designs: needs a designer or design tool decision (ADR-012).
- SEC-008 separate production games domain, OPS-001 hosting approval, OPS-002 staging/production: wait for the owner's go-live decision (localhost until complete, ADR-011).
- SEC-012 legal review: the owner reviews policy pages (ADR-011).

## Next
Phase 4 (multiplayer and community, tournaments, 7 more originals per ADR-016, innovation items) per ROADMAP.md. Phase 0 sign-off waits for the owner's review of BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD.
