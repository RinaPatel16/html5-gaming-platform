# Known issues and blockers

## Owner decisions (answered 2026-12-11, ADR-011)
1. Brand: **Joyloop**. Trademark/domain check and branding work deferred by owner until the product is complete (BUS-001, 2026-12-12).
2. Email: owner's Gmail as temporary sender. Real delivery needs a Gmail app password; until then emails appear in the admin outbox.
3. Hosting: **localhost only** until the project is complete.
4. Legal review: **owner** reviews the policy pages; they stay marked draft until signed off.
5. Prior competitor workbook: received 2026-12-12 and reconciled; all 84 features mapped (RES-008 closed).
6. Phase 0 sign-off: RISK_REGISTER reviewed by owner 2026-12-12 (risks to be worked after product completion); BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD still with owner.

## Technical
- Dockerfiles and compose untested (images unavailable in build environment).
- Locally, E2E runs only on Chromium (desktop + mobile emulation); Firefox and WebKit run in CI.
- Offline vault E2E: full offline visit tested on Chromium; on Firefox the test checks the caches instead (Playwright's offline mode also blocks service-worker responses there); skipped on WebKit (service workers on http://localhost); Web Vitals budget test is Chromium-only (LCP/CLS entries).
- Suspended players' existing leaderboard entries stay visible; staff can remove individual scores.
- Newsletter campaigns cannot be sent until an email provider is approved; signups and confirmations work locally through the outbox.
- Dependabot npm updates failed on their first run (GitHub Actions updates work; 4 Dependabot PRs for action versions are open and not merged).
- Next CSP allows 'unsafe-inline' scripts (needed for the prefs bootstrap); nonce-based CSP planned.
- Rate limiting is in-memory (single instance); needs shared store before horizontal scale.
- Prism Breaker and Reflex Lab use plausibility checks, not full replay; scores labelled accordingly.
- Requirements % is count-based, not effort-weighted.
- Live room updates (SSE hub) live in one API process; a second instance needs a shared pub/sub first.
- Shared clips (MP4/WebM) keep their container metadata; pictures are stripped. Every clip is checked by a moderator before it is public. Shared files are stored on the API's local disk (`MEDIA_DIR`) until object storage is approved.
- Rate limits are keyed per IP address, so players behind one shared address share a limit.
