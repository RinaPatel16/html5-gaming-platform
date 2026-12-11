# Security & threat model

## Assets
Player accounts and sessions; leaderboard integrity; reward ledger; admin capabilities; personal data (emails); game builds and licences; brand trust.

## Trust boundaries
1. Browser ↔ portal/API (untrusted client). 2. Portal ↔ game iframe (untrusted game code, cross-origin). 3. API ↔ database. 4. Staff ↔ admin endpoints. 5. Future: partners/providers/developers.

## Threats and controls (STRIDE)
| Threat | Control | Status |
|---|---|---|
| Score forgery (S/T) | Server-chosen seeds, session ownership, replay re-simulation, min-duration and timing bounds, assisted/practice excluded | Tested |
| Duplicate reward claims (T) | Row lock on session, unique ledger idempotency key, single transaction | Tested (concurrency test) |
| Game frame stealing tokens (I/E) | Cross-origin sandboxed iframe, httpOnly cookie, CORS allows portal only, games CSP `connect-src 'self'` | Tested (E2E) |
| Malicious postMessage (T) | Source-window + origin + schema + nonce + seq + rate checks; size limits | Tested (unit) |
| CSRF (T) | SameSite=Lax cookie + required custom header (forces CORS preflight) | Tested |
| Credential stuffing / enumeration (S/I) | scrypt hashing, timing-equalised verify, generic errors, rate limits | Tested (errors), Implemented (limits) |
| Session theft (S) | httpOnly, Secure in prod, revocable server sessions, logout-all | Tested |
| Admin abuse (E/R) | RBAC, reason required, audit log with before/after | Tested |
| XSS (T/I) | React escaping, JSON-LD escaped, CSP on portal (unsafe-inline remains: SEC-011) | Partial |
| SQL injection (T) | Parameterised queries only | Implemented (review) |
| DoS (D) | Body size limit 64 KB, rate limits, statement timeout 10 s | Implemented; CDN/WAF before launch |
| Clickjacking (T) | `frame-ancestors 'none'` portal; games framable only by portal | Implemented |
| Child safety (I) | No chat/messaging, no ads, no PII for guests | Implemented by design |

## Open items before production
Separate games registrable domain (SEC-008); nonce-based CSP (SEC-011); Redis-backed rate limits (FND-015); admin MFA and separate admin origin (ADM-007, FND-016); dependency scanning gate (SEC-009); backups/restore drills (SEC-015); counsel review of privacy/terms (SEC-012); responsible-disclosure policy (SEC-014).

## Reporting a vulnerability
Until a public policy exists, report privately to the project owner. Do not test against production systems.
