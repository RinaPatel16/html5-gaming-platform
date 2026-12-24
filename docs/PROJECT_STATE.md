# Project state

Last updated: 2026-12-24 (Phase 6 complete apart from DEV-014's Construct and Unity guides, untested, and FND-017's publisher portal, which comes with MKT-006 in Phase 7)

## Progress (count-based, see ADR-010)
**Overall: 84.2% complete** (330 of 392 requirements tested; 16 more implemented but not yet fully tested; 4 intentionally excluded and tracked)

| Phase | Requirements | Tested | Implemented (untested) | % complete |
|---|---|---|---|---|
| 0 | 18 | 2 | 13 | 11.1% |
| 1 | 14 | 13 | 1 | 92.9% |
| 2 | 145 | 145 | 0 | 100% |
| 3 | 70 | 63 | 0 | 90% |
| 4 | 53 | 52 | 0 | 98.1% |
| 5 | 20 | 19 | 0 | 95% |
| 6 | 38 | 36 | 2 | 94.7% |
| 7 | 21 | 0 | 0 | 0% |
| 8 | 13 | 0 | 0 | 0% |

| Priority | Requirements | Tested | % complete |
|---|---|---|---|
| P0 | 167 | 149 | 89.2% |
| P1 | 79 | 70 | 88.6% |
| P2 | 100 | 84 | 84% |
| P3 | 40 | 26 | 65% |
| P4 | 6 | 1 | 16.7% |

% = requirements with status **Tested** ÷ all non-excluded requirements in `docs/requirements/REQUIREMENTS.csv`. Regenerate with `pnpm req:stats --md`.

## What works today (locally verified)
- Phase 6 additions (developer platform; the portal and the store are behind flags that are off): developer sign-up, studios, build upload with file checks and headless certification, human review and appeals, previews, playtest links, staged rollouts and rollback; SDK services (identity tokens, game data, relay rooms, analytics) and the SDK inspector; devlogs, game jams, playtests, academy and starter kits; player level editor and mini game creator with moderation; store for games and asset packs with pay what you want, bundles, revenue contracts, settlements and two-person payout approval (test payments only); optional Redis for shared limits, rooms and jobs; OpenTelemetry error and trace export; web push; a separate admin site option.
- Phase 5 additions (monetization, every part off by default behind a feature flag, test setup only, no money moves): provider sync history, versions, health checks with quarantine, licence and territory rights enforcement; house ads (banner, native, interstitial, rewarded XP) with an ad-consent opt-in, caps, no ads for under-16s, invalid-traffic flags and network reconciliation; Premium plans (no price set) with a test payment provider, signed webhooks, renewals, grace period, cancel/resume, receipts, refunds and enforced benefits (ad-free, 6 save slots, premium cosmetics, detailed stats, Premium games); contracts register; earned-only coins, item shop with fixed contents, streak shields, gifting between friends, sponsored events with second-admin approval.
- Phase 4 additions: 15 original games (new: Number Garden, Word Weave, Pop Drift, Trail Runner, Lane Dodge, Cross and Ring, Tower Tactics, each server-verified by replay); friends, presence, rooms and quick match; events, seasons, tournaments, rankings; forums, reviews, polls and ideas with moderation; teams and clubs; follows, upcoming games and wishlists; screenshot and clip sharing with moderation; family profiles with PIN, shared devices, time limits; level deep links and QR handoff; Game of the Day; daily trivia and facts with two-person review; player playlists with share and remix; Performance Lab; innovation experiments documented (INNOVATION_REGISTER).
- Phase 3 additions: 8 original games (new: Mine Meadow, Orchard Merge, Stack Four); server-revealed cards and patches; board variants, resets, snapshots, history; hint policy; score review and player appeals; 3 save slots with export/import; controls remapping, left-handed layout, theatre mode, back-button guard; offline vault and service worker; consented first-party analytics and A/B experiments with guardrails; support centre with structured bug reports; admin players/staff (suspend, roles), health, bulk changes, CSV exports, trash and settings rollback; game guides, double opt-in newsletter, press kit, code of conduct; backups and restore; Web Vitals budget and load test.
- Portal (Next.js): home with Smart Play chips and rails, catalogue with filters, search + autocomplete, 37 categories, A–Z directory, Surprise me, game pages with JSON-LD, daily hub with Passport and archive, leaderboards, profile (favourites, recents, history, saves, export, delete), login/register with guest upgrade, admin (games, reports, flags, audit), info pages, sitemap/robots/manifest, preferences (theme, lite, reduced motion, large text, mute).
- Five original games (Glowworm, Pair Bloom, Sprint Sums, Reflex Lab, Prism Breaker), sandboxed on an isolated origin with strict CSP, talking through SDK protocol v1.
- API (Express + Postgres): guest/real accounts, sessions, CSRF guard, rate limits, server-chosen seeds, replay/plausibility verification, idempotent XP/achievement ledger, daily ranked attempt, leaderboards, saves with optimistic versioning, reports, feature flags, audit log, OpenAPI.

## Owner decisions (ADR-011)
Brand Joyloop · localhost hosting until complete · owner does legal review · owner Gmail as temporary sender (app password needed for real delivery).

## Recently added
2026-12-24: Phase 6 complete (94.7%). Docker check, competitor rechecks, Phase 7 and Phase 8 are next.
2026-12-17: Phase 4 complete apart from CMP-007 (official community space: owner must create the server and name moderators). CI green on Chromium, Firefox and WebKit (run 50128611055: 158 passed, 15 skipped by design).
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
Phase 7 (languages, regions, publisher portal and distribution, compliance) and Phase 8 (innovation) per ROADMAP.md, carried on without stopping between phases at the owner's request. Phase 0 sign-off still waits for the owner's review of BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD.
