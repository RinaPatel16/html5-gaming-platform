# Joyloop Originals: game design documents and IP roadmap (STU-012)

All eight games are written in-house: code, procedural art and synthesized sound. None uses third-party assets, fonts or audio, and none copies an existing game's name, characters, art or levels. Genres (grid crawler, memory match, sliding merge, hidden-hazard logic, drop-and-connect) are shared conventions; each game has its own theme, rules details and look.

Every game follows the same contract (see `GAME_CAPABILITIES.md`): runs in a sandboxed iframe on the games origin, talks only through the SDK, saves progress through the portal, and has its score checked on the server before it ranks.

| Game | Genre | Verification | Variants | Session | Series |
|---|---|---|---|---|---|
| Glowworm | Grid crawler | Replay | – | 3 min | Light Arcade |
| Pair Bloom | Memory match | Replay + server-revealed cards | Sprout / Bloom / Garden | 3 min | Brain Gym |
| Sprint Sums | Mental arithmetic | Replay | – | 1 min | Brain Gym |
| Reflex Lab | Reaction time | Plausibility | – | 1 min | Brain Gym |
| Prism Breaker | Brick breaker | Plausibility | – | 5 min | Light Arcade |
| Mine Meadow | Hidden-hazard logic | Server-revealed, server-scored | Small / Large | 4 min | Brain Gym |
| Orchard Merge | Sliding merge | Replay | – | 6 min | Brain Gym |
| Stack Four | Drop and connect vs computer | Replay (computer replayed) | Easy / Hard | 4 min | – |

---

## Glowworm
- **Pillars:** one-thumb control, readable speed-up, a reason to take risks (bonus spark).
- **Loop:** steer → eat orb → grow and speed up (150 ms → 65 ms per tick) → every fifth orb spawns a 40-tick spark worth 3.
- **Fail state:** wall or own tail. **Score:** 10 per orb, 30 per spark.
- **Fairness:** deterministic simulation from the seed; the server replays every turn tick. Daily seed is HMAC of a server secret.
- **Accessibility:** keyboard/WASD/swipe, pause on tab switch, reduced motion removes glow.
- **Future:** wall-less mode as a variant; colour-blind orb shapes.

## Pair Bloom
- **Pillars:** calm, no timer, streak reward for memory.
- **Loop:** flip two cards; match keeps them open; streak bonus +25 per consecutive match; miss −10.
- **Hidden information:** the deck is never sent to the browser. Each flip is revealed by the server and logged; the finished replay must equal the log (SCR-013).
- **Hints:** Peek shows every unmatched card for 1.4 s. Default policy: hinted runs don't rank; admins can switch to a per-hint penalty (PLY-020).
- **Variants:** Sprout 12, Bloom 20, Garden 30 cards, each with its own board. Daily uses Bloom.
- **Accessibility:** real buttons; glyphs differ by petal count and centre shape, not colour only.

## Sprint Sums
- **Pillars:** 60-second flow, learnable ramp.
- **Loop:** answer → next question; streak bonus; wrong answer −5 and stays on the question.
- **Fairness:** questions come from the seed; answers are timestamped and replayed.
- **Hints:** a hint reveals the answer and marks the run assisted.

## Reflex Lab
- **Pillars:** honest measurement. Five rounds; early taps are false starts.
- **Fairness:** reaction times are measured in the browser, so the score is plausibility-checked (not verified) and the board says so (SCR-012). Upgrade path: server-timed signal like Mine Meadow.

## Prism Breaker
- **Pillars:** satisfying breaks, four hand-made levels, three lives.
- **Fairness:** physics runs in the browser; the server caps score per level cleared and checks minimum time (plausibility). Upgrade path: fixed-step input replay.

## Mine Meadow (new)
- **Theme:** a meadow with hidden thistles; numbers tell how many touch a patch. Original look (grass, cream patches, violet marks).
- **Pillars:** pure deduction, first patch always safe, mistakes are clear.
- **Loop:** open patch → read numbers → mark suspected thistles → open every safe patch.
- **Score:** 10 per safe patch; a clear adds 500 (1000 on Large) plus 2 per second under 10 minutes.
- **Fairness:** the layout lives on the server and is generated after the first patch; each patch is revealed by the server, which also times the run from first to last reveal and scores it from its own log. The browser's score is ignored.
- **Variants:** Small 9×9 with 10 thistles (daily), Large 12×12 with 24.
- **Accessibility:** every patch is a button with row/column and state; F, right-click, long press or Mark mode to mark.
- **Achievements:** Clear Meadow; Swift Scythe (Large under 5 minutes).

## Orchard Merge (new)
- **Theme:** fruit that grow when two of a kind meet: seed, sprout, blossom, berry, plum, pear, apple, melon, golden melon, star, moon and sun fruit.
- **Pillars:** no timer, one-hand play, clear growth ladder.
- **Rules:** 5×5 orchard; every move slides all fruit; equal neighbours merge once per move; a seed (85%) or sprout lands on a random empty plot after each move; game ends when nothing can move.
- **Score:** each merge into level L scores 5·L².
- **Fairness:** spawns come from the seed; the server replays every move and requires at least 120 ms per move.
- **Accessibility:** tiles have names and level numbers; size grows with level so colour is not needed.
- **Achievements:** First Apple; Golden Harvest.

## Stack Four (new)
- **Theme:** drop-and-connect in a blue frame; gold (solid) discs for the player, violet (ringed) for the computer.
- **Pillars:** quick matches, an opponent that blocks and punishes, readable for screen readers.
- **Rules:** 7×6 frame; four in a row, column or diagonal wins; the player always starts.
- **Opponent:** minimax with alpha-beta (depth 2 Easy, 5 Hard) and a seeded tie-break; Easy also plays a random legal move 30% of the time.
- **Score:** win = 800 (Easy) / 2000 (Hard) + bonus for fewer moves; draw 150 / 400; loss 0.
- **Fairness:** the server replays the player's columns and recomputes every computer move.
- **Variants:** Easy and Hard rank separately.
- **Achievements:** Four Up; Deep Thinker (beat Hard).

## Number Garden (new, Phase 4)
- **Theme:** a walled garden of nine beds; numbers are flowers. Original number-placement logic in the 9×9 tradition (a generic genre; no third-party puzzles or art).
- **Rules:** fill every plot so each row, column and 3×3 bed has 1–9 once. Gentle starts with 40 flowers, Tricky with 30. No timer.
- **Score:** 1500 (Gentle) / 3000 (Tricky), minus 100 per slip and 5 per extra action, never below 100.
- **Fairness:** the seed builds the solved grid and the givens; the server replays every action and only scores a solved garden.
- **Achievements:** First Bloom; Flawless Garden (no slips).

## Word Weave (new, Phase 4)
- **Theme:** a 5×5 loom of letters.
- **Rules:** trace 3–6 touching letters (diagonals count) to make a word; letters lift away and new ones fall. 15 turns; Shuffle costs a turn.
- **Score:** letter points × (length − 2). Words come from a project-owned list in `@h5/games-core/src/words.ts` (see LICENSE_REGISTER).
- **Fairness:** the server replays every path against the same seeded letter bag and word list.
- **Achievements:** Six-Letter Weaver.

## Pop Drift (new, Phase 4)
- **Theme:** a 10×12 tank of bubbles in four colours, each with its own shape for colour-blind play.
- **Rules:** tap a group of two or more matching bubbles; bubbles above fall and empty columns close up. Ends when no group remains.
- **Score:** (group − 1)² × 5 per pop, +1000 for clearing the board. No timer.
- **Fairness:** server replays every tap on the seeded board.
- **Achievements:** Clean Sweep (clear the board).

## Trail Runner (new, Phase 4)
- **Theme:** a desert trail at sunset; one-button jumping over rocks.
- **Rules:** fixed 60 Hz steps; speed rises over time; jump only when grounded.
- **Score:** distance / 10.
- **Fairness:** the replay is the list of jump steps; the server re-simulates the whole run.
- **Achievements:** Long Trail (1000 points).

## Lane Dodge (new, Phase 4)
- **Theme:** a three-lane night road; steer between oncoming cars.
- **Rules:** left/right (keys or tap either half of the screen); speed rises over time.
- **Score:** distance / 10 + 5 per car passed.
- **Fairness:** the replay is a list of [step, direction]; the server re-simulates at fixed steps.
- **Achievements:** Minute on the Road.

## Cross and Ring (new, Phase 4)
- **Theme:** the classic 3×3 line game (public-domain rules), with crosses and rings.
- **Rules:** five rounds against the computer; the player starts rounds 1, 3 and 5.
- **Opponent:** perfect minimax, with a random move 50% (Easy) or 20% (Medium) of the time; Hard never errs.
- **Score:** win 100/250/600, draw 30/80/200 by level.
- **Fairness:** the server replays the player's moves and recomputes the computer's.
- **Achievements:** First Line; Unbeaten (five rounds with no loss).

## Tower Tactics (new, Phase 4)
- **Theme:** an original territory game on a 7×7 board with three rocks; build towers next to your own.
- **Rules:** build on an empty square touching one of yours; squares you surround are captured. Ends when neither side can build.
- **Opponent:** greedy (Easy, 35% random) or two-ply look-ahead (Hard).
- **Score:** 20 per square held, + 600 (Easy) / 1500 (Hard) for a win, + 200 for a tie.
- **Fairness:** server replays every build and recomputes every computer move.
- **Achievements:** First Victory; Hard Ground (beat Hard).

---

## IP roadmap
1. **Now (Phase 3):** eight originals live. Brain Gym and Light Arcade series group them.
2. **Phase 4 (STU-014, done):** Number Garden, Word Weave (self-built word list), Pop Drift, Trail Runner, Lane Dodge, Cross and Ring, Tower Tactics. Each has a seeded core in `@h5/games-core`, a server verifier and tests. A full chess game is not planned; Tower Tactics covers the strategy-board slot with original rules.
3. **Recurring characters:** none yet. Before adding mascots, do a trademark search (BUS-001 deferred with the brand).
4. **Seasonal skins:** cosmetic only, never paid random rewards (charter scope rules).
5. **Upgrades:** move Reflex Lab to a server-timed signal and Prism Breaker to fixed-step input replay so every original is verified.
