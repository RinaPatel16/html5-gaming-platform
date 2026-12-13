/**
 * Original how-to-play guides (SEO-005). Written in-house from our own game design documents; every rule and
 * number here matches the game's code. No scraped or AI-spun filler: if a game changes, its guide changes with it.
 */
export interface Guide { slug: string; game: string; title: string; summary: string; updated: string; sections: [heading: string, body: string][] }

export const GUIDES: Guide[] = [
  { slug: 'glowworm', game: 'Glowworm', title: 'Glowworm: how to play and score higher', summary: 'Steer, grow and chase sparks without tangling yourself.', updated: '2026-12-13', sections: [
    ['The basics', 'Steer the glowworm with the arrow keys, WASD or a swipe. Each orb you eat makes you longer and a little faster, from a relaxed pace at the start to a quick one later on. Hitting a wall or your own tail ends the run.'],
    ['Scoring', 'An orb is worth 10 points. After every fifth orb a spark appears for a short time and is worth 30. Sparks are the fastest way up the board, but they often sit in awkward places.'],
    ['Tips', 'Keep to the edges early and leave the middle open, so you always have room to turn. When a spark appears, check that you have a way out before you go for it. A long body is a wall you made yourself: plan your loops so the tail clears the way you need next.'],
    ['Fair scores', 'Every turn you make is replayed on our server from the same starting seed, so a score only ranks if the replay matches. The daily challenge gives everyone the same starting layout.'],
  ] },
  { slug: 'pair-bloom', game: 'Pair Bloom', title: 'Pair Bloom: a memory game guide', summary: 'Match flower cards, build streaks, and choose your board size.', updated: '2026-12-13', sections: [
    ['The basics', 'Turn over two cards. If they show the same flower, they stay open. If not, they turn back. Match every pair to finish. There is no timer.'],
    ['Board sizes', 'Sprout has 12 cards, Bloom has 20 and Garden has 30. Each size has its own leaderboard. The daily challenge uses Bloom.'],
    ['Scoring', 'Each match in a row adds a streak bonus of 25. A miss costs 10 points. A careful run with long streaks beats a fast, sloppy one.'],
    ['Telling flowers apart', 'Flowers differ by the number of petals and the shape of the centre, not only by colour, so you can play comfortably with any kind of colour vision. Each card is a real button, so the game works with a keyboard and screen reader.'],
    ['Peek and fairness', 'Peek shows every unmatched card for a moment. Runs that use Peek are marked as assisted and do not rank. The cards are dealt on our server and revealed one at a time, so nobody can read the deck from the page.'],
  ] },
  { slug: 'sprint-sums', game: 'Sprint Sums', title: 'Sprint Sums: quick mental arithmetic', summary: 'Sixty seconds of sums that start easy and ramp up.', updated: '2026-12-13', sections: [
    ['The basics', 'Answer as many sums as you can in 60 seconds. Questions start easy and get harder as you go.'],
    ['Scoring', 'Correct answers in a row build a streak bonus. A wrong answer costs 5 points and the same question stays until you get it right, so guessing rarely pays.'],
    ['Tips', 'Type your answer and press Enter, or use the on-screen keypad. Round and adjust for sums like 49 + 37 (50 + 37, then take away 1). On a keyboard, typing is usually faster than the keypad.'],
  ] },
  { slug: 'reflex-lab', game: 'Reflex Lab', title: 'Reflex Lab: test your reaction time', summary: 'Five rounds, one honest measurement.', updated: '2026-12-13', sections: [
    ['The basics', 'Wait for the panel to turn green, then tap, click or press Space as fast as you can. There are five rounds. Pressing before the panel turns green is a false start, and that round is repeated.'],
    ['About the leaderboard', 'Reaction times are measured on your device, so we check them for plausibility rather than verifying them exactly, and the leaderboard says so. Treat it as a friendly comparison.'],
    ['Tips', 'Rest your finger on the key or screen and focus on the signal, not on the clock. Screens and keyboards add their own delay, so compare your times on the same device.'],
  ] },
  { slug: 'prism-breaker', game: 'Prism Breaker', title: 'Prism Breaker: clear the four levels', summary: 'Bounce, break and keep your three lives.', updated: '2026-12-13', sections: [
    ['The basics', 'Move the paddle to keep the ball in play and break every block to clear the level. There are four hand-made levels and you have three lives.'],
    ['Tips', 'Where the ball hits the paddle changes its angle: the edges send it wide. Getting the ball through a gap and behind a row lets it bounce between blocks and the top wall, breaking several before it comes back.'],
    ['About the leaderboard', 'The physics runs on your device, so scores are checked for plausibility against the levels you cleared and the time you took.'],
  ] },
  { slug: 'mine-meadow', game: 'Mine Meadow', title: 'Mine Meadow: deduction guide', summary: 'Read the numbers, mark the thistles, open every safe patch.', updated: '2026-12-13', sections: [
    ['The basics', 'The meadow hides thistles. Open a patch: if it is safe, it shows how many thistles touch it, including diagonally. Use the numbers to work out where the thistles are, mark them, and open every safe patch to clear the meadow. Your first patch is always safe.'],
    ['Controls', 'Click or tap to open. To mark a thistle, press F, right-click, long-press, or switch on Mark mode. Every patch is a button that announces its row, column and state.'],
    ['Sizes and scoring', 'Small is 9 by 9 with 10 thistles and is used for the daily challenge. Large is 12 by 12 with 24 thistles. Each safe patch scores 10. Clearing the meadow adds 500 on Small or 1,000 on Large, plus a speed bonus.'],
    ['Tips', 'A 1 next to exactly one closed patch means that patch is a thistle. Once a number has all its thistles marked, every other patch around it is safe. Work outward from the edges of what you have opened.'],
    ['Fair scores', 'The meadow is laid out on our server after your first patch, and each patch is revealed by the server, which also times and scores the run. What your browser reports is ignored.'],
  ] },
  { slug: 'orchard-merge', game: 'Orchard Merge', title: 'Orchard Merge: growing the golden melon', summary: 'Slide the orchard and merge matching fruit up the growth ladder.', updated: '2026-12-13', sections: [
    ['The basics', 'Each move slides every fruit on the 5 by 5 orchard in one direction. Two matching fruit that meet merge into the next fruit up. After each move a seed (or sometimes a sprout) lands on an empty plot. The game ends when nothing can move.'],
    ['The growth ladder', 'Seed, sprout, blossom, berry, plum, pear, apple, melon, golden melon, then star, moon and sun fruit. Each tile shows its name and level, and bigger fruit are drawn bigger, so you never need to rely on colour.'],
    ['Scoring', 'A merge into level L scores 5 × L × L, so high merges are worth far more than many small ones.'],
    ['Tips', 'Pick a corner and keep your biggest fruit there. Favour two directions and use the others only when you must. Build a chain of fruit in descending order along one edge so merges cascade.'],
  ] },
  { slug: 'stack-four', game: 'Stack Four', title: 'Stack Four: beating the computer', summary: 'Drop discs and connect four before the computer does.', updated: '2026-12-13', sections: [
    ['The basics', 'Take turns with the computer to drop discs into a 7 by 6 frame. Four in a row, column or diagonal wins. You always start. Your discs are solid gold; the computer’s are ringed violet.'],
    ['Easy and Hard', 'Easy looks two moves ahead and sometimes plays a random move. Hard looks five moves ahead. Each has its own leaderboard.'],
    ['Scoring', 'A win is worth 800 on Easy and 2,000 on Hard, with a bonus for winning in fewer moves. A draw is worth 150 or 400.'],
    ['Tips', 'The centre column is part of the most possible lines, so start there. Look for moves that create two threats at once: the computer can block only one. Before every move, check whether the computer has a three that you must block.'],
  ] },
];

export const guideFor = (slug: string) => GUIDES.find((g) => g.slug === slug);
