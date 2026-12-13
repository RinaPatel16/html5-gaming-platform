# Demand validation experiments plan (BUS-006)

Every number below is a **hypothesis threshold to test**, not a measurement or forecast. Results will be recorded here only from real data in the analytics dashboard (`/admin` → Analytics, ANA-002) or the experiments tool (ANA-003). Nothing runs on real players until the site is public, which needs owner approval (OPS-001).

## How experiments run
- **Tool:** the built-in experiments service (`/admin/experiments`). Players are bucketed by a stable hash, only with analytics consent, and every start, stop and change is audited.
- **Guardrail:** each experiment declares a guardrail (by default the game finish rate). If the variant falls more than the set margin below control, the experiment stops itself (ANA-003).
- **Decision rule:** decide only after the minimum sample in the table. If a result is inconclusive, keep the simpler option. Record the outcome, including "no difference", in the log at the end of this file.
- **Ethics:** no dark patterns, no fake scarcity, no fake social proof, no tests on players under 16 that change what they see beyond layout, no tests involving money until monetization is approved (Phase 5).

## Hypotheses

| ID | Question | Hypothesis (to test) | Metric | Minimum sample | Method | Phase |
|---|---|---|---|---|---|---|
| E1 | Do people want instant play without sign-up? | Most first-time visitors start a game without registering | Start conversion (visits → game starts), share of starts by guests | 500 first visits | Funnel in ANA-002, no variant | 3–4 (private alpha) |
| E2 | Do verified scores matter to players? | Showing "verified" on boards increases leaderboard visits per player | Leaderboard views per active player | 2 × 300 players | A/B: badge shown vs hidden | 4 |
| E3 | Does the daily challenge bring people back? | Players who finish a daily return the next day more often than those who don't | D1 retention split by daily finishers | 300 daily finishers | Cohort comparison | 3–4 |
| E4 | Is "pick by time and mood" useful? | Smart Play filters lead to more game starts per visit than plain browsing | Starts per session that used Smart Play vs not | 400 sessions each | Cohort comparison, then A/B of homepage placement | 4 |
| E5 | Does Lite Mode matter in low-bandwidth markets? | A meaningful share of players on slow connections turn on Lite Mode, and their load success rises | Lite Mode share; load success with and without | 1,000 loads on slow connections | Telemetry (PRF-005, ANA-002) | 4 |
| E6 | Do challenge links spread? | A share of finished runs are shared, and a share of opened links lead to a game start | Shares per finished run; starts per opened link | 200 shares | Funnel | 4 |
| E7 | Which original deserves a sequel? | One or two originals clearly lead on finish rate and replays | Finish rate, replays per player, likes | 8 games × 200 players | Ranking, no variant | 4 |
| E8 | Would players accept ads, and of which kind? | Rewarded, opt-in ads are acceptable to adults; interstitials cut retention | Survey answers; later D7 retention | 200 survey answers | Opt-in survey first; real ad tests only after Phase 5 approval | 5 |
| E9 | Is there demand for premium (ad-light, cosmetics)? | A small but real share of adults would pay | Waitlist sign-ups (no payment taken) | 1,000 active players | Fake-door test is **not** used; an honest "coming later, tell me" list only | 5 |
| E10 | Do developers want to publish here? | Indie developers will submit games for fair review | Developer waitlist sign-ups; submissions | 30 developers | Developer page interest form | 6 |

## Sequencing
1. **Private alpha (owner approval needed):** E1, E3, E7 with 20–50 invited testers.
2. **Public beta:** E2, E4, E5, E6.
3. **Monetization decision (Phase 5):** E8, E9 inform the owner's approval decision; nothing is switched on without it.
4. **Platform (Phase 6):** E10.

## Results log
| Date | ID | Result | Decision |
|---|---|---|---|
| – | – | No experiments have run yet; the site is local only. | – |
