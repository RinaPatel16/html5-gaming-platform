# Risk register

Review status: **reviewed by owner (Rina) on 2026-12-12.** Each risk will be worked through once the product is complete; mitigations already built stay in place.

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
|---|---|---|---|---|---|
| R1 | Score cheating on leaderboards | High | Med | Server seeds, replay verification, plausibility caps, verification badge, reports | Eng |
| R2 | Malicious/broken third-party game code | Med | High | Isolated origin, sandbox, CSP, message validation, rate limits; provider catalogue flag off | Eng |
| R3 | Licensing/IP issues in catalogue | Med | High | Originals only so far; LICENSE_REGISTER; no copying competitor assets | Owner |
| R4 | Children's privacy (COPPA/GDPR-K) | Med | High | No ads/tracking by default, minimal data, guest accounts, legal review pending | Owner |
| R5 | Brand/trademark conflict | Med | Med | Clearance before launch | Owner |
| R6 | Thin content vs competitors with thousands of games | High | High | Daily rituals, verified scores, quality over quantity; partner pipeline Phase 5 | Product |
| R7 | Scope creep from 376-item register | High | Med | Phase gates, P0-first, % reporting | PM |
| R8 | Unapproved spend or production change | Low | High | Charter approval rule; nothing deployed | All |
