# Analytics (ANA-001, ANA-002, ANA-003)

## Principles
- **Opt-in only.** Product events are stored only for players whose latest consent record allows analytics (SEC-013). The browser does not even queue events without consent, and the server checks again.
- **No personal data in events.** Each event's properties are validated against a fixed schema; free text (such as search words), emails and query strings are rejected. Paths are stored without query strings.
- **De-duplication.** Every event has a client-generated UUID; a retry with the same id is ignored.
- **Retention.** Events older than 395 days (13 months, `ANALYTICS_RETENTION_DAYS`) are deleted daily. Withdrawing consent deletes that player's events at once; deleting the account deletes them too; data export includes them.
- **Operational data is separate.** Active players, conversion and retention come from game sessions the service needs anyway. Game-load outcomes are stored as anonymous daily counters per game (no user, no IP), so they need no consent.

## Event taxonomy
| Event | Properties | Sent when |
|---|---|---|
| `page_view` | `section` (home, games, game, category, collection, daily, quests, leaderboards, profile, search, other) | Route change |
| `game_open` | `game` | Player starts loading a game frame |
| `game_start` | `game`, `mode` | Game reports GAME_START |
| `game_finish` | `game`, `mode`, `counted` | Server verdict received |
| `search` | `results` (count), `length` (characters, not the text) | Suggestions returned |
| `challenge_share` | `game` | Challenge link created |
| `quest_claim` | `quest` | Quest reward claimed |
| `favourite` | `game`, `on` | Favourite toggled |
| `experiment_exposure` | `experiment`, `variant` | A variant is shown |

Adding an event: add its schema in `apps/api/src/services/analytics.ts`, add a row here, and call `track()` from the web app.

## Dashboard (ANA-002)
Admin → Analytics: active players (day/week/month), game load success, runs started per successful load, finish rate, day-1/day-7 retention for players who started in the period, per-day and per-game breakdowns, and counts of opted-in events. All figures are counts from the database; nothing is estimated or seeded.

## Experiments (ANA-003)
- Created as drafts by admins with a reason; start/stop are audited.
- Variants: `control` first, 2–5 arms with weights. A player's arm is a hash of experiment key and player id, stored on first request, so it never changes.
- **Guardrail:** finish rate (finished ÷ started runs after assignment). When every compared arm has at least `minSample` runs and an arm's finish rate is more than `maxDrop` (relative) below control, viewing results stops the experiment automatically and audits why. A stopped experiment serves control to everyone.
- Only cosmetic or flow changes may be tested. Never prices, rewards odds or anything that would make outcomes random for money (charter scope rules).
