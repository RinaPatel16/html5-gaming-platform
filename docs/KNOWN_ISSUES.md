# Known issues and blockers

## Owner decisions (answered 2026-12-11, ADR-011)
1. Brand: **Joyloop**. Trademark/domain check and branding work deferred by owner until the product is complete (BUS-001, 2026-12-12).
2. Email: owner's Gmail as temporary sender. Real delivery needs a Gmail app password; until then emails appear in the admin outbox.
3. Hosting: **localhost only** until the project is complete.
4. Legal review: **owner** reviews the policy pages; they stay marked draft until signed off.
5. Prior competitor workbook (84 requirements): owner has it and will upload it; it will then be checked against the register (RES-008).
6. Phase 0 sign-off: RISK_REGISTER reviewed by owner 2026-12-12 (risks to be worked after product completion); BUSINESS_MODEL, research/COMPETITOR_ANALYSIS and PRD still with owner.

## Technical
- Dockerfiles and compose untested (images unavailable in build environment).
- E2E only on Chromium (desktop + mobile emulation).
- Next CSP allows 'unsafe-inline' scripts (needed for the prefs bootstrap); nonce-based CSP planned.
- Rate limiting is in-memory (single instance); needs shared store before horizontal scale.
- Prism Breaker and Reflex Lab use plausibility checks, not full replay; scores labelled accordingly.
- Requirements % is count-based, not effort-weighted.
