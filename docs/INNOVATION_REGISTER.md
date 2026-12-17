# Innovation register & feasibility ranking

Hypotheses, not industry-first claims. Score = value (1–5) × feasibility (1–5) − risk (1–5).

| Rank | Idea | Value | Feasibility | Risk | Score | Overlap noted in research | Status / experiment |
|---|---|---|---|---|---|---|---|
| 1 | Fair Play Passport (verified scores) | 5 | 5 | 1 | 24 | Few portals explain score integrity | **Built** for 3 originals; measure leaderboard engagement |
| 2 | Smart Play (time + mood + device + accessibility) | 5 | 5 | 1 | 24 | Time-based collections exist elsewhere | **Built** (chips + filters); measure start conversion from chips |
| 3 | Daily Game Passport | 4 | 5 | 1 | 19 | Daily challenges common | **Built** (stamps); add weekly collection |
| 4 | Lite Gaming Mode | 4 | 5 | 1 | 19 | Rare | **Built** (toggle); measure bytes saved |
| 5 | Accessibility Game Finder | 4 | 5 | 1 | 19 | itch.io has accessibility tags | **Built** |
| 6 | Challenge Link / Beat My Game | 5 | 4 | 2 | 18 | Share buttons common; verified challenge rarer | Next (Phase 3) |
| 7 | Surprise Me | 3 | 5 | 1 | 14 | Arkadium, Play123 | **Built** |
| 8 | Ghost Challenge (replays) | 4 | 4 | 2 | 14 | | Replays already stored for verified games |
| 9 | Family Game Night | 4 | 3 | 2 | 10 | | Phase 4 |
| 10 | AI Play Concierge | 4 | 3 | 3 | 9 | AI game guides exist | Phase 8; must cite real catalogue only |
| 11 | Gaming Wrapped | 3 | 4 | 2 | 10 | Spotify-style recaps common outside games | Phase 8 (opt-in) |
| 12 | Phone as Controller | 3 | 2 | 3 | 3 | AirConsole | Phase 8 |
| 13 | Offline Game Vault | 3 | 3 | 2 | 7 | | Phase 3 PWA |
| 14 | Instant Mini Game Creator | 4 | 2 | 4 | 4 | Many creation tools | Phase 6, moderated |
Remaining §20 ideas are tracked as INN-001…018 in the register.

## Hypotheses and experiments (Phase 4 onward)

Each entry states a hypothesis, what is built, the measure, and how the experiment runs. No results are recorded until real traffic exists; the platform still runs on localhost (ADR-011).

### INN-014 Gaming Clubs
- **Hypothesis:** players who join a club or team come back more often than similar players who don't, because they have people to play for (team boards) and talk to (members-only discussions).
- **Built:** teams (up to 20, invite code only, weekly team board, team leaderboard scope, weekly team rankings) and clubs (up to 500, open to 16+ or invite code), roles (owner, officer, member), hand-over, members-only threads, reports and moderation. Under-16s join only by code. See `apps/api/src/routes/groups.ts`, `apps/web/app/groups/`.
- **Measure:** 7-day and 28-day return rate of players in at least one group against players with the same number of finished runs in their first week who are in none; secondary: ranked runs per week for team members.
- **Experiment:** a feature flag A/B on the "Teams & clubs" prompt shown after a player's third finished run (shown vs not shown), using the existing experiments service (`experiment_assignments`). Minimum 2 weeks and 500 players per arm before reading the result. Guardrails: report rate on group content and number of under-16 code joins per group.
- **Status:** built and tested; experiment not started (needs real players).
