# Known issues and blockers

## Owner decisions needed
1. **Brand name** — working name "Joyloop"; none of the shortlisted names have been trademark/domain checked (BUSINESS_MODEL.md).
2. **Email provider** for password reset and verification (cost/agreement → needs approval).
3. **Hosting / production deployment** — not started; needs approval of provider and spend.
4. **Legal review** — privacy, terms, cookie pages are drafts and labelled as such.
5. **Prior competitor workbook** referenced by the charter was not available; research was rebuilt from scratch (RES-008).

## Technical
- Dockerfiles and compose untested (images unavailable in build environment).
- E2E only on Chromium (desktop + mobile emulation).
- Next CSP allows 'unsafe-inline' scripts (needed for the prefs bootstrap); nonce-based CSP planned.
- Rate limiting is in-memory (single instance); needs shared store before horizontal scale.
- Prism Breaker and Reflex Lab use plausibility checks, not full replay; scores labelled accordingly.
- Requirements % is count-based, not effort-weighted.
