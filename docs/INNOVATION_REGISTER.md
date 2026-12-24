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

### INN-018 Game of the Day
- **Hypothesis:** one clearly presented game per day lifts the share of visitors who start a game from the home page, and spreads play across the catalogue instead of the same three titles.
- **Built:** `GET /game-of-the-day` with a fair rotation (published games in slug order, one per UTC day, same for everyone) and staff pins with a note (audited). Home card above the rails, link on `/daily`, admin pin/unpin. See `apps/api/src/routes/daily.ts`, `apps/web/components/GameOfTheDay.tsx`.
- **Measure:** home-page game starts per visit; share of starts that go to the Game of the Day; catalogue spread (Gini of plays across games) week on week.
- **Experiment:** A/B via `experiment_assignments` on the home card (shown vs hidden, rotation still runs). 2 weeks, 1,000 visitors per arm. Guardrail: total plays per visitor must not fall.
- **Status:** built and tested; experiment not started (needs real visitors).

### INN-004 Game Remix Collections / playlists
- **Hypothesis:** players who make or remix a playlist play more distinct games per week, and shared playlists bring in new visitors through links.
- **Built:** player playlists (up to 20, 30 games each), private by default, shareable by unlisted link, "Remix into my playlists" copies a shared list and remembers its source; titles are screened; included in data export and deleted with the account. See `apps/api/src/routes/daily.ts`, `apps/web/app/playlists/`, `apps/web/app/playlist/[code]/`.
- **Measure:** distinct games played per week by playlist makers vs similar players without one; visits arriving on `/playlist/*` links; remix rate per shared list.
- **Experiment:** A/B on the "Add to playlist" button on game pages (shown vs hidden) for registered players. 3 weeks, 400 players per arm. Guardrail: reports on playlist titles.
- **Status:** built and tested; experiment not started. Public listing of playlists is deliberately not built until reporting for playlists exists.

### INN-005 Play Party synchronized playlists
- **Hypothesis:** friends who play the same short playlist together in one session (one person picks the next game, everyone follows) stay longer than friends who play separately.
- **What exists to build on:** playlists (INN-004), private rooms and live room events (MP-series), friends and presence.
- **Proposed build:** a "party" room type holding a playlist code; the host advances; every member's page follows the current game via room events; each member's runs are normal verified sessions; an end-of-party summary.
- **Measure:** session length and games per session for party members vs friends who were online at the same time without a party.
- **Experiment:** opt-in beta to Beta Club members (INN-012) first, then A/B on the "Start a party" button. Guardrail: room abuse reports.
- **Status:** hypothesis and design only; not built.

### INN-006 Regional Gaming Festivals / Festival Game Worlds
- **Hypothesis:** time-boxed festivals themed on a region's holidays (cosmetic skins, a festival event board, an editorial collection) raise return visits in that region during the festival.
- **What exists to build on:** events with boards and challenges, seasons, cosmetic items (never paid random rewards), editorial collections, live-ops calendar.
- **Proposed build:** a festival = an event + collection + cosmetic set scheduled for a locale, shown to visitors whose chosen language/region matches (no IP geolocation without consent).
- **Measure:** 7-day return rate of players in the festival region vs the same weeks without a festival (and vs other regions).
- **Experiment:** run one festival in one region with a holdout of 20% who see the normal home page. Guardrail: complaints and cultural review by someone from that region before launch.
- **Status:** hypothesis and design only; needs regional editorial input and localisation (Phase 6).

### INN-007 World vs World regional competitions
- **Hypothesis:** grouping verified scores by region into a friendly weekly region-vs-region total gives solo players a team to play for and raises weekly ranked runs.
- **What exists to build on:** verified scores, weekly boards, team boards and rankings (SOC-006).
- **Proposed build:** players choose a home region in their profile (optional, never inferred); a weekly board sums each region's best verified runs per player, capped per player so a few players can't dominate; cosmetic-only reward.
- **Measure:** weekly ranked runs per player who picked a region vs those who did not.
- **Experiment:** A/B on the region prompt. Guardrails: no prizes of value; region is optional and can be cleared; under-16s see region totals but not other players' regions.
- **Status:** hypothesis and design only; not built.

### INN-011 Custom Gaming Rooms
- **Hypothesis:** letting room hosts set rules (variant, number of rounds, who can join) makes private rooms a reason to come back with friends.
- **What exists to build on:** private rooms by code, family rooms, board variants, quick match.
- **Proposed build:** room settings (variant, best-of-N, invite-only vs friends-can-join, spectators on/off), saved as a reusable room template.
- **Measure:** rooms per host per week, and rematches per room, vs default rooms.
- **Experiment:** settings shown to half of hosts. Guardrail: room reports and chat-free by default for under-16s.
- **Status:** hypothesis and design only; basic private and family rooms are already built and tested.

### INN-012 GameLab / Beta Club playtesting
- **Hypothesis:** an opt-in Beta Club that plays unreleased games and answers two questions gives better launch quality (fewer crash and bug reports in the first week) than releasing without it.
- **What exists to build on:** upcoming games and wishlists, feature flags, structured bug reports, game status (draft/hidden/published).
- **Proposed build:** a Beta Club opt-in (16+); beta games visible only to members, never ranked; a two-question feedback card after a run; staff view of feedback.
- **Measure:** first-week bug reports and load failures per game, beta-tested vs not.
- **Experiment:** alternate new releases between beta-first and direct launch. Guardrail: beta runs never touch leaderboards or rewards.
- **Status:** hypothesis and design only; not built.

### INN-013 Game Performance Lab benchmarks
- **Hypothesis:** publishing honest per-game size and load numbers makes the team keep games small and helps players on slow connections choose.
- **Built:** `/performance` page and `GET /performance`: download size measured at build (`games/dist/perf.json`), and real 7-day load success and average load time from anonymous load reports, shown only once a game has 20+ loads ("Not enough data" otherwise). Linked from the footer.
- **Measure:** median game download size over time; load failure rate; starts by players on slow connections (Lite mode users).
- **Experiment:** none needed for the page itself; track the size trend per release and fail CI if a game grows over its budget (planned).
- **Status:** built and tested; numbers are real or absent, never estimated.

### INN-015 Developer Sponsorship (approval)
- **Hypothesis:** a transparent, approved sponsorship (a studio pays to have a game featured, clearly labelled "Sponsored") could fund originals without ads that track players.
- **Proposed build:** a sponsored slot with a visible label, separate from editorial picks and from rankings; never affects scores, ratings or recommendations; admin approval and audit.
- **Measure:** click-through and play of sponsored games vs editorial picks; complaint rate.
- **Experiment:** only after the owner approves commercial terms and a contract template (charter: owner approval for agreements and monetisation).
- **Status:** hypothesis only; blocked on owner commercial approval. No code.

### INN-016 Create & Challenge
- **Hypothesis:** letting a player make their own challenge (pick a game, a seed and a target, then send the link) drives more friend invites than plain challenge links.
- **What exists to build on:** verified challenge links with a target score (Beat My Game), seeded games, deep links to levels.
- **Proposed build:** for seeded puzzles (Number Garden, Pop Drift, Word Weave) the creator plays a board and sends that exact board with their verified score as the target; friends' runs are verified against the same seed.
- **Measure:** challenge links created per player, and sign-ups from challenge links, vs plain challenge links.
- **Experiment:** A/B on the "Challenge a friend to this board" button after a run. Guardrail: rate limits on links (already in place).
- **Status:** hypothesis and design only; challenge links themselves are built and tested.

### INN-017 Game Time Machine (licensed retro)
- **Hypothesis:** a small, properly licensed set of classic browser games with history notes would bring nostalgic players who then try the originals.
- **Rule:** only games we hold a written licence for; no emulation of games we have no rights to; no recreations of specific existing games.
- **Proposed build:** a "Time Machine" collection of licensed titles through the provider framework, each with a short history note and licence entry in LICENSE_REGISTER.
- **Measure:** visits to the collection and crossover into originals.
- **Experiment:** only after licences are signed (owner approval for agreements).
- **Status:** hypothesis only; blocked on licensing and owner approval. No code.

## Phase 8 entries

No results are recorded; each experiment needs real players (localhost only, ADR-011).

### INN-001 AI Play Concierge
- **Hypothesis:** players who can't decide start a game sooner when they can describe a mood in their own words and get two or three real games with a reason each.
- **Built:** `POST /concierge` reads the message with the same parser as plain-language search, returns only published games with "why", drops the weakest condition out loud when nothing fits, and abstains when unsure. Rule-based; no AI service. `apps/api/src/routes/innovation.ts`, `apps/web/app/concierge`.
- **Measure:** share of concierge sessions that start a game within 2 minutes; abstain rate; games started from search for comparison.
- **Experiment:** flag A/B of the sidebar link (shown vs hidden), 2 weeks, 500 visitors per arm. Guardrail: search starts must not fall.

### INN-002 Yearbook
- **Hypothesis:** an opt-in year summary brings lapsed players back in December and January.
- **Built:** `GET/PUT /me/yearbook`, `/yearbook`; nothing is shown until the player opts in.
- **Measure:** opt-in rate; 28-day return rate of opted-in players against similar players who did not open it.
- **Experiment:** home prompt shown vs not shown, December–January.

### INN-003 Skill Journey
- **Hypothesis:** showing the next stage and its target score lifts repeat runs of the same game.
- **Built:** `GET /me/skill-journey`, stages from percentiles of verified scores (3 own runs, 5 players minimum), `/journey`.
- **Measure:** runs per player per game in the week after first seeing a stage.
- **Experiment:** journey link on the result screen shown vs hidden, 2 weeks.

### INN-008 Universal Game Profile
- **Hypothesis:** partners will show Joyloop profiles if players can share them safely.
- **Built:** revocable profile codes (max 5, stored hashed), `GET /partner/v1/profiles/:code`.
- **Measure:** codes made, partner reads per code, revocations.
- **Experiment:** pilot with one publisher once the portal is live.

### INN-009 AI Game Coach
- **Hypothesis:** a short tip after a practice run lifts the next practice score and the move to ranked play.
- **Built:** `GET /game-sessions/:id/coach`, practice only (ranked returns 403), shown on the result screen.
- **Measure:** score change on the next practice run; share of players who go on to ranked within a day.
- **Experiment:** tip shown vs hidden on practice results, 2 weeks, 500 players per arm.

### INN-010 Replay Studio
- **Hypothesis:** sharing a verified run brings new visitors who trust the score.
- **Built:** `/me/replays` (private until shared), `/replay/<id>` public view with the verification note.
- **Measure:** shares per active player; visits and first plays from shared links.
- **Experiment:** share button on the result screen shown vs only in /replays.
