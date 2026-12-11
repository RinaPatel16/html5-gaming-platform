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
