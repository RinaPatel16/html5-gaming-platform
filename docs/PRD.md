# Product requirements (PRD)

**Product:** original, mobile-first browser gaming portal with instant play and fair competition.
**Initial scope:** free-to-play casual games, non-cash virtual rewards, no real-money mechanics.
**Source of truth for requirements:** `docs/requirements/REQUIREMENTS.csv` (376 atomic requirements, IDs stable). This PRD summarizes goals, users, journeys and screens.

## Goals (MVP, Phase 2)
1. Any visitor can find and start a suitable game in under 10 seconds without signing up.
2. Leaderboards players can trust (verified or clearly labelled).
3. Reasons to return daily without pressure (daily challenges, Passport, achievements).
4. Accessible by default (WCAG 2.2 AA target), fast on low-end phones (Lite Mode, tiny originals).

## Personas
| Persona | Need | Key features |
|---|---|---|
| Commuter casual (18–35, phone) | 1–5 minute fun, one hand | Smart Play time filters, one-hand filter, portrait games |
| Puzzle lover | Daily brain challenge, progress | Daily challenges, archive, Passport, achievements |
| Competitive player | Fair rankings | Verified scores, practice mode, daily ranked attempt |
| Parent / family | Safe, ad-free, no chat | Parents page, no PII for guests, family filters |
| Student / teacher | Learning games, quick setup | Maths/educational categories; educator programme later |
| Indie developer (later) | Distribution, fair review, analytics | SDK, inspector, developer portal (Phase 6) |
| Publisher / enterprise (later) | Licensed catalogue, white-label | Distribution API, tenants (Phase 7) |

## Key journeys
J1 **Instant play:** Home → card → game page → Play now (guest created silently) → result with verification badge → play again / challenge a friend.
J2 **Smart Play:** Home → "I have 1 min" or mood chip → filtered list → play.
J3 **Daily:** /daily → play daily (ranked once) → stamp → see daily ranking → practise again.
J4 **Keep progress:** play as guest → Register (progress kept) or Sign in (merge or discard).
J5 **Something broke:** player error panel → Try again / Play something else → Report a problem → admin triage.
J6 **Staff:** sign in → /admin → hide/feature a game with reason → audit log.

## Sitemap and screen inventory (implemented screens marked ✓)
| ID | Route | Screen | Roles | States | Status |
|---|---|---|---|---|---|
| S-01 | `/` | Home | all | loading via SSR, API-down notice, empty sections hidden | ✓ |
| S-02 | `/games` | All games + filters | all | results, empty, error, paginated | ✓ |
| S-03 | `/category/{slug}` | Category | all | 404 unknown | ✓ |
| S-04 | `/categories` | Category index | all | coming-soon list | ✓ |
| S-05 | `/a-z`, `/a-z/{letter}` | A–Z directory | all | disabled empty letters | ✓ |
| S-06 | `/search?q=` | Search results (noindex) | all | empty | ✓ |
| S-07 | `/game/{slug}` | Game detail + player | all | idle, loading, ready, playing, submitting, result, error | ✓ |
| S-08 | `/daily` | Daily challenges, Passport, archive | all | played/unplayed, archived day | ✓ |
| S-09 | `/leaderboards` | Leaderboards | all | empty board | ✓ |
| S-10 | `/profile` | Profile (overview/history/privacy) | guest, player | guest prompt, empty states | ✓ |
| S-11 | `/login`, `/register` | Auth | all | field errors, guest merge choice | ✓ |
| S-12 | `/admin` | Admin console | editor, admin | access denied | ✓ |
| S-13 | `/about` `/help` `/accessibility` `/parents` `/guidelines` `/privacy` `/terms` `/cookies` `/copyright` `/developers` `/roadmap` `/status` | Info & legal (legal = draft) | all | | ✓ |
| S-14 | `/surprise` | Surprise me redirect | all | | ✓ |
| S-15 | 404 / error | Not found / error boundary | all | | ✓ |
| S-16 | `/new` `/trending` `/popular` `/top-rated` `/exclusive` `/multiplayer` | Dedicated listing pages | all | | Planned (P1) |
| S-17 | `/series/{slug}` | Franchise pages | all | | Planned (GAP-P01) |
| S-18 | `/collections`, `/collections/{id}` | Collections/playlists | all | | Planned |
| S-19 | `/tournaments`, `/community`, `/news`, `/guides`, `/developers/{slug}` | Community & content | all | | Planned |
| S-20 | `/me/friends`, `/me/notifications`, `/me/settings`, `/me/parental`, `/support` | Player area extras | player | | Planned |
| S-21 | `/publish`, developer dashboard, `/advertise`, `/partners`, `/press` | Business | developer/publisher | | Planned (Phases 6–7) |

## Non-functional
Performance budgets (§38), accessibility (WCAG 2.2 AA), privacy (minimal data), security (SECURITY.md), browser matrix (OPS-007).
