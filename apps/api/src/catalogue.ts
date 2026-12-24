/**
 * Canonical catalogue for the studio's original games plus the category taxonomy.
 * This is real product data (our own games), not fabricated activity: no play counts,
 * ratings or players are seeded.
 */
import type { QuestGoal } from './services/engagement';
export const CATEGORIES: [slug: string, name: string, description: string][] = [
  ['action', 'Action', 'Fast reactions and quick decisions.'],
  ['adventure', 'Adventure', 'Explore, discover and progress.'],
  ['arcade', 'Arcade', 'Pick-up-and-play classics-style fun.'],
  ['racing', 'Racing', 'Speed, lanes and finish lines.'],
  ['sports', 'Sports', 'Ball games, athletics and more.'],
  ['puzzle', 'Puzzle', 'Logic, patterns and problem solving.'],
  ['strategy', 'Strategy', 'Plan ahead and outthink.'],
  ['casual', 'Casual', 'Relaxed games for any moment.'],
  ['educational', 'Educational', 'Learn something while you play.'],
  ['maths', 'Maths', 'Numbers, arithmetic and number sense.'],
  ['word', 'Word', 'Letters, spelling and vocabulary.'],
  ['brain', 'Brain', 'Memory, focus and quick thinking.'],
  ['simulation', 'Simulation', 'Build, manage and simulate.'],
  ['card', 'Card', 'Card games of all kinds.'],
  ['board', 'Board', 'Board games for one or more players.'],
  ['chess', 'Chess', 'Chess and chess variants.'],
  ['solitaire', 'Solitaire', 'Patience card games.'],
  ['sudoku', 'Sudoku', 'Number-placement logic puzzles.'],
  ['mahjong', 'Mahjong', 'Tile-matching games.'],
  ['match-3', 'Match 3', 'Swap and match tiles.'],
  ['bubble-shooter', 'Bubble Shooter', 'Aim, shoot and pop.'],
  ['platformer', 'Platformer', 'Run and jump.'],
  ['tower-defence', 'Tower Defence', 'Build defences, hold the line.'],
  ['fighting', 'Fighting', 'Head-to-head combat.'],
  ['shooting', 'Shooting', 'Aim and fire.'],
  ['idle', 'Idle', 'Progress even while you rest.'],
  ['cooking', 'Cooking', 'Kitchen and food games.'],
  ['dress-up', 'Dress Up', 'Style and fashion.'],
  ['drawing', 'Drawing', 'Draw, paint and create.'],
  ['rhythm', 'Rhythm & Music', 'Play to the beat.'],
  ['2d', '2D', 'Two-dimensional games.'],
  ['3d', '3D', 'Three-dimensional games.'],
  ['io', 'IO', 'Massive online arena games.'],
  ['multiplayer', 'Multiplayer', 'Play with others online.'],
  ['two-player', 'Two Player', 'Two players, one game.'],
  ['family', 'Family', 'Suitable for all ages.'],
  ['seasonal', 'Seasonal', 'Holiday and seasonal games.'],
];

export interface SeedGame {
  slug: string; title: string; short: string; description: string; howToPlay: string;
  controls: Record<string, string>; categories: string[]; tags: string[]; orientation: 'portrait' | 'landscape' | 'any';
  devices: string[]; inputs: string[]; sessionMinutes: number; difficulty: 'easy' | 'medium' | 'hard';
  moods: string[]; accessibility: string[]; capabilities: string[]; verification: 'replay' | 'plausibility' | 'none';
  minDurationMs: number; featured: boolean; releaseDate: string;
  players?: 'single' | 'local-multi' | 'online-multi'; series?: string;
  updates?: [version: string, date: string, notes: string][];
  /** Separately-ranked variants (PLY-021). The first listed is used for daily and event boards unless defaultVariant says otherwise. */
  variants?: string[]; defaultVariant?: string;
}

/** Series (DIS-038): our own groupings of related originals. */
export const SERIES: [slug: string, title: string, description: string][] = [
  ['brain-gym', 'Joyloop Brain Gym', 'Short workouts for memory, maths and reactions. Every game takes a minute or three.'],
  ['light-arcade', 'Light Arcade', 'Glowing arcade games about light, speed and quick hands.'],
];

const FIRST_RELEASE: [string, string, string] = ['1.0', '2026-12-11', 'First release.'];
const CLOUD_SAVES: [string, string, string] = ['1.1', '2026-12-12', 'Your best score, play count and settings now save to your profile and follow you across devices.'];

export const ORIGINAL_GAMES: SeedGame[] = [
  {
    slug: 'glowworm', title: 'Glowworm', short: 'Guide a growing glowworm to light orbs without tangling yourself.',
    description: 'Glowworm is an original grid-crawler from our studio. Each light orb makes your worm longer and a little faster. Every fifth orb spawns a short-lived bonus spark worth triple. Daily mode gives everyone the same orb pattern for the day.',
    howToPlay: 'Steer with arrow keys, WASD or by swiping. Eat orbs to grow. Avoid the walls and your own tail. Press P or Space to pause.',
    controls: { keyboard: 'Arrow keys / WASD to steer, P or Space to pause', touch: 'Swipe to steer, tap the pause button' },
    categories: ['arcade', 'casual', 'action', '2d', 'family'], tags: ['snake', 'grid', 'retro', 'daily', 'one-hand'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'touch'], sessionMinutes: 3, difficulty: 'medium',
    moods: ['excitement', 'focus'], accessibility: ['keyboard-only', 'one-hand', 'reduced-motion', 'colour-friendly'],
    capabilities: ['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'ghost', 'screenshot'],
    verification: 'replay', minDurationMs: 1000, featured: true, releaseDate: '2026-12-11', series: 'light-arcade', updates: [FIRST_RELEASE, CLOUD_SAVES],
  },
  {
    slug: 'pair-bloom', title: 'Pair Bloom', short: 'Flip petals and match bloom pairs in a calm memory garden.',
    description: 'Pair Bloom is an original memory game with procedurally drawn flowers. Match pairs to build streak bonuses. Choose Sprout, Bloom or Garden size. An optional Peek hint reveals all cards briefly, and hinted rounds are marked as assisted.',
    howToPlay: 'Click, tap or use the arrow keys and Enter to flip two cards. Matching pairs stay open. Clear the garden with as few misses as you can.',
    controls: { keyboard: 'Arrow keys to move, Enter/Space to flip, H for Peek hint', touch: 'Tap cards to flip', mouse: 'Click cards to flip' },
    categories: ['puzzle', 'brain', 'casual', 'family', 'educational'], tags: ['memory', 'matching', 'cards', 'relaxing', 'daily'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 3, difficulty: 'easy',
    moods: ['relax', 'brain', 'family'], accessibility: ['keyboard-only', 'no-time-pressure', 'reduced-motion', 'colour-friendly', 'one-hand'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'hints', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'server-reveal'],
    verification: 'replay', minDurationMs: 2000, featured: true, releaseDate: '2026-12-11', series: 'brain-gym',
    updates: [FIRST_RELEASE, ['1.1', '2026-12-12', 'Progress now saves to your profile, and the game remembers the garden size you played last.'],
      ['1.2', '2026-12-13', 'Each garden size now has its own leaderboard. Cards are revealed by the server one at a time, so nobody can peek at the layout.']],
    variants: ['sprout', 'bloom', 'garden'], defaultVariant: 'bloom',
  },
  {
    slug: 'sprint-sums', title: 'Sprint Sums', short: 'Solve as many sums as you can in 60 seconds.',
    description: 'Sprint Sums is an original 60-second arithmetic sprint. Questions start easy and ramp up through subtraction, multiplication and division. Streaks add bonus points; wrong answers cost a few. The daily sprint uses the same questions for everyone.',
    howToPlay: 'Type the answer and press Enter, or use the on-screen keypad. A wrong answer keeps the same question. The round ends after 60 seconds.',
    controls: { keyboard: 'Number keys, Enter to submit, Backspace to delete', touch: 'On-screen keypad' },
    categories: ['maths', 'educational', 'brain', 'puzzle'], tags: ['arithmetic', 'quick-maths', 'timed', 'daily', 'learning'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'touch'], sessionMinutes: 1, difficulty: 'medium',
    moods: ['brain', 'focus', 'competition'], accessibility: ['keyboard-only', 'reduced-motion', 'colour-friendly', 'screen-reader-friendly'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 5000, featured: true, releaseDate: '2026-12-11', series: 'brain-gym', updates: [FIRST_RELEASE, CLOUD_SAVES],
  },
  {
    slug: 'reflex-lab', title: 'Reflex Lab', short: 'Five rounds. Wait for the signal, then tap as fast as you can.',
    description: 'Reflex Lab is an original reaction-time test. Wait for the panel to change, then react. Five rounds make one run. Tapping early is a false start. Reaction times are measured in your browser, so scores are plausibility-checked rather than verified.',
    howToPlay: 'Press Space or tap the panel when it turns to GO. Do not press early.',
    controls: { keyboard: 'Space or Enter', touch: 'Tap the panel', mouse: 'Click the panel' },
    categories: ['action', 'casual', 'brain', 'arcade'], tags: ['reaction', 'speed', 'reflex', 'quick'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 1, difficulty: 'easy',
    moods: ['excitement', 'competition'], accessibility: ['keyboard-only', 'one-hand', 'reduced-motion'],
    capabilities: ['save', 'mute', 'score', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'plausibility', minDurationMs: 5000, featured: false, releaseDate: '2026-12-11', series: 'brain-gym', updates: [FIRST_RELEASE, CLOUD_SAVES],
  },
  {
    slug: 'prism-breaker', title: 'Prism Breaker', short: 'Bounce light through brick walls and shatter the prisms.',
    description: 'Prism Breaker is an original brick-breaking game with four hand-made levels. Prism bricks are worth five times a normal brick. Tough bricks take several hits. You have three lives.',
    howToPlay: 'Move the paddle with the mouse, touch or arrow keys. Press Space or tap to launch. Clear every brick to advance.',
    controls: { keyboard: 'Left/Right arrows to move, Space to launch, P to pause', touch: 'Drag to move, tap to launch', mouse: 'Move to steer, click to launch' },
    categories: ['arcade', 'action', 'casual', '2d'], tags: ['breakout', 'bricks', 'paddle', 'levels'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 5, difficulty: 'medium',
    moods: ['excitement', 'focus'], accessibility: ['keyboard-only', 'reduced-motion'],
    capabilities: ['save', 'pause', 'mute', 'score', 'levels', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot'],
    verification: 'plausibility', minDurationMs: 3000, featured: true, releaseDate: '2026-12-11', series: 'light-arcade', updates: [FIRST_RELEASE, CLOUD_SAVES],
  },
  {
    slug: 'mine-meadow', title: 'Mine Meadow', short: 'Open meadow patches and use the numbers to avoid hidden thistles.',
    description: 'Mine Meadow is an original logic game. Thistles hide in the grass. Each patch you open shows how many thistles touch it, so you can work out where they are. Your first patch is always safe. The meadow is laid out by our server and revealed one patch at a time, so nobody can know it in advance.',
    howToPlay: 'Open patches with Enter, a click or a tap. Mark a patch you think hides a thistle with F, a right-click or a long press. Open every safe patch to clear the meadow. Faster clears earn a time bonus.',
    controls: { keyboard: 'Arrow keys to move, Enter or Space to open, F to mark', mouse: 'Click to open, right-click to mark', touch: 'Tap to open, long-press to mark' },
    categories: ['puzzle', 'brain', 'strategy', 'casual'], tags: ['logic', 'grid', 'deduction', 'daily'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 4, difficulty: 'medium',
    moods: ['focus'], accessibility: ['keyboard-only', 'screen-reader-friendly', 'reduced-motion'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'server-reveal'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-13', series: 'brain-gym', updates: [['1.0', '2026-12-13', 'First release.']],
    variants: ['small', 'large'], defaultVariant: 'small',
  },
  {
    slug: 'orchard-merge', title: 'Orchard Merge', short: 'Slide the orchard and merge matching fruit into ever bigger harvests.',
    description: 'Orchard Merge is an original sliding puzzle. Every swipe moves all the fruit. Two of the same kind merge into the next kind, from seed to sprout to blossom and on to the golden melon. A new seed lands after every move. Bigger fruit score far more.',
    howToPlay: 'Swipe or use the arrow keys to slide every fruit one way. Matching fruit that meet merge. The game ends when nothing can move.',
    controls: { keyboard: 'Arrow keys or WASD to slide', touch: 'Swipe to slide' },
    categories: ['puzzle', 'casual', 'brain'], tags: ['merge', 'sliding', 'numbers', 'daily'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'touch'], sessionMinutes: 6, difficulty: 'easy',
    moods: ['focus'], accessibility: ['keyboard-only', 'one-hand', 'no-time-pressure', 'reduced-motion'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-13', series: 'brain-gym', updates: [['1.0', '2026-12-13', 'First release.']],
  },
  {
    slug: 'stack-four', title: 'Stack Four', short: 'Drop discs, line up four and outthink the computer.',
    description: 'Stack Four is an original drop-and-connect strategy game against a computer opponent. Take turns dropping discs into the frame; the first to line up four in a row, column or diagonal wins. Easy and Hard opponents have separate leaderboards. Quicker wins score more. You can also play a friend live: open a room, share its code, and take turns; others can watch.',
    howToPlay: 'Choose a column with the arrow keys and press Enter, or tap a column. Block the computer when it has three in a line.',
    controls: { keyboard: 'Left/Right to choose a column, Enter or Space to drop', mouse: 'Click a column', touch: 'Tap a column' },
    categories: ['strategy', 'board', 'brain', 'family', 'two-player'], tags: ['connect', 'board-game', 'versus-computer', 'turn-based', 'two-player'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 4, difficulty: 'medium',
    moods: ['focus', 'competition'], accessibility: ['keyboard-only', 'no-time-pressure', 'screen-reader-friendly', 'colour-friendly'],
    capabilities: ['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'multiplayer'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-13', updates: [['1.1', '2026-12-17', 'Play a friend live in a two-player room, or find an opponent with quick match.'], ['1.0', '2026-12-13', 'First release.']], players: 'online-multi',
    variants: ['easy', 'hard'], defaultVariant: 'hard',
  },
  // STU-014 originals (Phase 4 batch F). Released together; every one is checked by an exact server replay.
  {
    slug: 'number-garden', title: 'Number Garden', short: 'Plant the numbers 1 to 9 so every row, column and bed has each one once.',
    description: 'Number Garden is an original number-placement logic puzzle on a nine-by-nine garden split into nine beds. Some flowers are already planted; fill the rest so that every row, every column and every 3 by 3 bed holds each number from 1 to 9 exactly once. Gentle gardens give you more flowers to start with; Tricky ones fewer. No timer: fewer slips score more.',
    howToPlay: 'Pick a plot, then a number. A number that repeats one in the same row, column or bed is marked as a slip. Clear a plot with 0 or Delete. Finish the garden to score.',
    controls: { keyboard: 'Arrow keys to move, 1 to 9 to plant, 0 or Delete to clear', mouse: 'Click a plot, then a number', touch: 'Tap a plot, then a number' },
    categories: ['puzzle', 'sudoku', 'brain', 'maths'], tags: ['logic', 'numbers', 'grid', 'daily', 'no-timer'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 12, difficulty: 'medium',
    moods: ['brain', 'focus'], accessibility: ['keyboard-only', 'no-time-pressure', 'screen-reader-friendly', 'colour-friendly'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 5000, featured: false, releaseDate: '2026-12-17', series: 'brain-gym', updates: [['1.0', '2026-12-17', 'First release.']],
    variants: ['gentle', 'tricky'], defaultVariant: 'gentle',
  },
  {
    slug: 'word-weave', title: 'Word Weave', short: 'Link touching letters into words. Fifteen words, no timer.',
    description: 'Word Weave is an original letter-linking word game. Trace a word through letters that touch, including on the diagonal. The letters lift away, the ones above fall and new letters drop in. You have fifteen turns; longer words and rarer letters score more. Stuck? Spend a turn to shuffle the board. Words come from our own everyday word list.',
    howToPlay: 'Tap letters in order (or drag across them), then press Weave. Each word needs three to six touching letters, each used once. Press Shuffle to swap the whole board for one turn.',
    controls: { keyboard: 'Type the letters of a word, Enter to weave, Backspace to undo', mouse: 'Click letters in order, then Weave', touch: 'Tap or drag across letters, then Weave' },
    categories: ['word', 'puzzle', 'brain', 'educational'], tags: ['letters', 'spelling', 'vocabulary', 'daily', 'no-timer'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 6, difficulty: 'medium',
    moods: ['brain', 'focus'], accessibility: ['keyboard-only', 'no-time-pressure', 'screen-reader-friendly', 'colour-friendly'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 5000, featured: false, releaseDate: '2026-12-17', series: 'brain-gym', updates: [['1.0', '2026-12-17', 'First release.']],
  },
  {
    slug: 'pop-drift', title: 'Pop Drift', short: 'Pop groups of matching bubbles and clear the board.',
    description: 'Pop Drift is an original tap-to-pop bubble puzzle. Tap two or more touching bubbles of the same colour to pop them. The bubbles above drift down and empty columns close up. Bigger groups score far more, and clearing every bubble earns a big bonus. Each colour also has its own shape.',
    howToPlay: 'Tap or click a group of two or more matching bubbles. Plan ahead to build big groups. The board ends when no group is left.',
    controls: { keyboard: 'Arrow keys to move, Enter or Space to pop', mouse: 'Click a group', touch: 'Tap a group' },
    categories: ['puzzle', 'casual', 'bubble-shooter', 'family'], tags: ['bubbles', 'colours', 'matching', 'daily', 'no-timer'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 4, difficulty: 'easy',
    moods: ['relax', 'family'], accessibility: ['keyboard-only', 'no-time-pressure', 'one-hand', 'colour-friendly', 'reduced-motion'],
    capabilities: ['save', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot'],
    verification: 'replay', minDurationMs: 2000, featured: false, releaseDate: '2026-12-17', updates: [['1.0', '2026-12-17', 'First release.']],
  },
  {
    slug: 'trail-runner', title: 'Trail Runner', short: 'Run the endless trail and jump the rocks and gaps.',
    description: 'Trail Runner is an original endless runner. Your runner speeds along a hillside trail; jump over rocks and across gaps. The trail gets faster the further you go. Every run is recorded step by step, so scores on the board are checked exactly.',
    howToPlay: 'Press Space, Up or tap to jump. Jump early for gaps and late for rocks. One jump at a time.',
    controls: { keyboard: 'Space or Up arrow to jump, P to pause', touch: 'Tap to jump' },
    categories: ['action', 'arcade', 'platformer', '2d'], tags: ['runner', 'endless', 'reflex', 'one-button', 'daily'],
    orientation: 'landscape', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'touch'], sessionMinutes: 3, difficulty: 'medium',
    moods: ['excitement', 'competition'], accessibility: ['keyboard-only', 'one-hand', 'reduced-motion'],
    capabilities: ['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-17', series: 'light-arcade', updates: [['1.0', '2026-12-17', 'First release.']],
  },
  {
    slug: 'lane-dodge', title: 'Lane Dodge', short: 'Swap lanes to dodge traffic on a road that keeps speeding up.',
    description: 'Lane Dodge is an original three-lane driving game. Traffic fills the road, but there is always one free lane in every row. Swap lanes to stay clear as the road speeds up. Distance and cars passed both score. Every run is replayed exactly on our server.',
    howToPlay: 'Press Left and Right (or A and D, or swipe) to change lane. Look ahead for the free lane.',
    controls: { keyboard: 'Left/Right or A/D to change lane, P to pause', touch: 'Swipe or tap the left or right side' },
    categories: ['racing', 'action', 'arcade', '2d'], tags: ['driving', 'lanes', 'dodge', 'reflex', 'daily'],
    orientation: 'portrait', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'touch'], sessionMinutes: 3, difficulty: 'easy',
    moods: ['excitement', 'competition'], accessibility: ['keyboard-only', 'one-hand', 'reduced-motion', 'colour-friendly'],
    capabilities: ['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements', 'screenshot'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-17', updates: [['1.0', '2026-12-17', 'First release.']],
  },
  {
    slug: 'cross-and-ring', title: 'Cross and Ring', short: 'Three in a row against a computer with three levels.',
    description: 'Cross and Ring is our take on the classic three-in-a-row grid game, played as a match of five rounds against the computer. You are the cross; the computer is the ring. Rounds take turns on who starts. Easy, Medium and Hard computers have separate leaderboards; on Hard, a draw is an achievement.',
    howToPlay: 'Pick a square with the arrow keys and press Enter, or tap a square. Get three in a row, column or diagonal before the computer does.',
    controls: { keyboard: 'Arrow keys to choose, Enter or Space to place', mouse: 'Click a square', touch: 'Tap a square' },
    categories: ['board', 'strategy', 'family', 'brain'], tags: ['three-in-a-row', 'board-game', 'versus-computer', 'turn-based'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 3, difficulty: 'easy',
    moods: ['relax', 'family'], accessibility: ['keyboard-only', 'no-time-pressure', 'screen-reader-friendly', 'colour-friendly', 'one-hand'],
    capabilities: ['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-17', updates: [['1.0', '2026-12-17', 'First release.']],
    variants: ['easy', 'medium', 'hard'], defaultVariant: 'medium',
  },
  {
    slug: 'tower-tactics', title: 'Tower Tactics', short: 'Build towers, surround squares and claim more land than the computer.',
    description: 'Tower Tactics is an original territory strategy game on a 7 by 7 board. You start in one corner and the computer in the other, with a few rocks in between. Each turn, raise a tower on an empty square next to your land. Any enemy square you surround is captured. When nobody can build, whoever holds more land wins.',
    howToPlay: 'Choose a highlighted square next to your land. Surround the computer’s squares to capture them, and keep room to grow.',
    controls: { keyboard: 'Arrow keys to choose, Enter or Space to build', mouse: 'Click a square', touch: 'Tap a square' },
    categories: ['strategy', 'board', 'brain'], tags: ['territory', 'board-game', 'versus-computer', 'turn-based'],
    orientation: 'any', devices: ['desktop', 'mobile', 'tablet'], inputs: ['keyboard', 'mouse', 'touch'], sessionMinutes: 5, difficulty: 'medium',
    moods: ['brain', 'focus', 'competition'], accessibility: ['keyboard-only', 'no-time-pressure', 'screen-reader-friendly', 'colour-friendly'],
    capabilities: ['save', 'mute', 'score', 'replay', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'replay', minDurationMs: 1000, featured: false, releaseDate: '2026-12-17', updates: [['1.0', '2026-12-17', 'First release.']],
    variants: ['easy', 'hard'], defaultVariant: 'hard',
  },
];

export const ACHIEVEMENTS: [id: string, gameSlug: string | null, name: string, description: string, xp: number][] = [
  ['first-play', null, 'First Steps', 'Finish your first game.', 20],
  ['daily-debut', null, 'Daily Debut', 'Complete your first daily challenge.', 30],
  ['glowworm-20', 'glowworm', 'Long Glow', 'Reach 20 orbs in one verified Glowworm run.', 50],
  ['glowworm-bonus', 'glowworm', 'Spark Catcher', 'Collect a bonus spark in Glowworm.', 20],
  ['pairbloom-perfect', 'pair-bloom', 'Perfect Garden', 'Clear a Pair Bloom garden with no misses and no hints.', 60],
  ['pairbloom-garden', 'pair-bloom', 'Head Gardener', 'Clear the largest Garden board.', 40],
  ['sprintsums-streak10', 'sprint-sums', 'Hot Streak', 'Answer 10 sums in a row correctly.', 40],
  ['sprintsums-30', 'sprint-sums', 'Thirty Club', 'Answer 30 sums correctly in one sprint.', 60],
  ['reflex-sub250', 'reflex-lab', 'Quick Draw', 'Average under 250 ms over a full run.', 40],
  ['prism-level2', 'prism-breaker', 'Through the Prism', 'Clear the first Prism Breaker level.', 40],
  ['meadow-clear', 'mine-meadow', 'Clear Meadow', 'Open every safe patch in a Mine Meadow.', 40],
  ['meadow-swift', 'mine-meadow', 'Swift Scythe', 'Clear the large meadow in under five minutes.', 60],
  ['orchard-apple', 'orchard-merge', 'First Apple', 'Grow an apple in Orchard Merge.', 30],
  ['orchard-golden', 'orchard-merge', 'Golden Harvest', 'Grow a golden melon in Orchard Merge.', 80],
  ['stack-win', 'stack-four', 'Four Up', 'Beat the computer in Stack Four.', 30],
  ['stack-hard', 'stack-four', 'Deep Thinker', 'Beat the Hard computer in Stack Four.', 60],
  ['garden-bloom', 'number-garden', 'In Bloom', 'Finish a Number Garden.', 30],
  ['garden-flawless', 'number-garden', 'Green Fingers', 'Finish a Tricky garden without a slip.', 80],
  ['weave-six', 'word-weave', 'Long Thread', 'Weave a six-letter word in Word Weave.', 40],
  ['drift-clear', 'pop-drift', 'Clear Skies', 'Pop every bubble on a Pop Drift board.', 60],
  ['trail-1000', 'trail-runner', 'Trailblazer', 'Score 1000 in Trail Runner.', 40],
  ['lane-minute', 'lane-dodge', 'Steady Hands', 'Last a minute in Lane Dodge.', 40],
  ['cross-win', 'cross-and-ring', 'Three in a Row', 'Win a round of Cross and Ring.', 20],
  ['cross-unbeaten', 'cross-and-ring', 'Unbeaten', 'Finish a Hard match of Cross and Ring without losing a round.', 60],
  ['tower-win', 'tower-tactics', 'Landholder', 'Beat the computer in Tower Tactics.', 30],
  ['tower-hard', 'tower-tactics', 'Grand Strategist', 'Beat the Hard computer in Tower Tactics.', 70],
];

export const HOMEPAGE_SECTIONS: [key: string, title: string, kind: string, config: object, sort: number][] = [
  ['continue', 'Continue playing', 'continue', {}, 10],
  ['daily', "Today's daily challenges", 'daily', {}, 20],
  ['featured', 'Featured', 'featured', {}, 30],
  ['originals', 'Studio originals', 'originals', {}, 40],
  ['quick', 'Got a minute?', 'time', { maxMinutes: 1 }, 50],
  ['relax', 'Play to relax', 'mood', { mood: 'relax' }, 60],
  ['brain', 'Brain games', 'category', { category: 'brain' }, 70],
  ['two-player', 'Play with a friend', 'category', { category: 'two-player' }, 75],
  ['new', 'New games', 'new', {}, 80],
  ['for-you', 'Picked for you', 'for-you', {}, 15],
  ['device', 'Great on this device', 'device', {}, 25],
  ['editor-picks', "Editor's picks", 'collection', { collection: 'editors-picks' }, 35],
  ['exclusives', 'Only on Joyloop', 'exclusives', {}, 45],
  ['top-rated', 'Top rated by players', 'top-rated', {}, 85],
  ['rising', 'Rising this week', 'rising', {}, 90],
  ['hidden-gems', 'Hidden gems', 'hidden-gems', {}, 95],
  ['game-of-the-day', 'Game of the Day', 'game-of-the-day', {}, 5],
];

/** Editorial collections (DIS-014). Notes are our own editorial words. */
export const COLLECTIONS: [slug: string, title: string, description: string, kind: 'editor-picks' | 'playlist', games: [slug: string, note: string][]][] = [
  ['editors-picks', "Editor's picks", 'Games our team keeps coming back to this month.', 'editor-picks', [
    ['pair-bloom', 'The calmest three minutes on the site.'],
    ['glowworm', 'Easy to learn, and the daily pattern makes it a ritual.'],
    ['sprint-sums', 'A proper brain warm-up before work or school.'],
  ]],
  ['coffee-break', 'Coffee break', 'Done before your drink cools down.', 'playlist', [
    ['reflex-lab', 'Five rounds, about a minute.'],
    ['sprint-sums', 'Sixty seconds, flat.'],
    ['pair-bloom', 'Pick the small garden for a two-minute round.'],
  ]],
];

export const FEATURE_FLAGS: [key: string, enabled: boolean, description: string][] = [
  ['ads', false, 'Advertising. Off until an ad provider, consent flow and commercial approval exist.'],
  ['subscriptions', false, 'Premium plans. Off until payment provider and owner approval.'],
  ['multiplayer', false, 'Online rooms. Off until the realtime service ships (Phase 4).'],
  ['provider-catalogue', false, 'Third-party provider games. Off until an authorised provider agreement and credentials exist.'],
  ['coins', false, 'Virtual coins earned from quests (no cash value, never bought, sold or transferred). Off until the owner approves.'],
  ['item-shop', false, 'Item shop: cosmetics and streak shields for coins (and, with Premium payments approved, money). Off until the owner approves.'],
  ['gifting', false, 'Gifting shop items to friends with earned coins. Off until fraud, privacy and commercial review.'],
  ['developer-portal', false, 'Developer sign-up, build uploads and review. Off until the owner approves the developer terms.'],
  ['marketplace', false, 'Store for developer games and asset packs, bundles and payouts. Test payments only; off until the owner approves a payment provider, the revenue share and the store terms.'],
  ['educator-programme', false, 'Teacher accounts, classrooms and class reports. Off until the owner completes the schools privacy review.'],
  ['phone-login', false, 'Sign in with a one-time code to a verified phone. Off until the owner picks an SMS provider (only a test outbox exists).'],
  ['carrier-billing', false, 'Pay for Premium from a mobile balance. Off until the owner signs a carrier agreement (only a test adapter exists).'],
  ['publisher-portal', false, 'Publisher sign-up, API keys, embeds and the partner API. Off until the owner approves the publisher terms.'],
  ['lite-mode', true, 'Lite Gaming Mode toggle in the portal.'],
  ['daily-challenges', true, 'Daily seeded challenges.'],
];

/** Cosmetic items (USR-016). Earned by playing only: never sold, never random. style is a CSS colour used to draw the frame or badge. */
export const COSMETICS: [id: string, kind: 'frame' | 'title' | 'badge', name: string, description: string, source: 'starter' | 'level' | 'season' | 'event' | 'tournament' | 'premium' | 'shop', unlockLevel: number | null, style: string][] = [
  ['frame-meadow', 'frame', 'Meadow frame', 'From the shop. Exactly this frame, nothing random.', 'shop', null, '#8fcf6b'],
  ['title-collector', 'title', 'Collector', 'From the shop. Exactly this title, nothing random.', 'shop', null, ''],
  ['frame-aurora', 'frame', 'Aurora frame', 'A Premium frame. Yours to use while Premium lasts.', 'premium', null, '#7fd8be'],
  ['title-patron', 'title', 'Patron', 'A Premium title. Yours to use while Premium lasts.', 'premium', null, ''],
  ['frame-plain', 'frame', 'Plain frame', 'Everyone starts with this one.', 'starter', null, '#9aa4b2'],
  ['title-newcomer', 'title', 'Newcomer', 'Everyone starts with this one.', 'starter', null, ''],
  ['frame-bronze', 'frame', 'Bronze frame', 'Reach level 3.', 'level', 3, '#cd7f32'],
  ['title-regular', 'title', 'Regular', 'Reach level 5.', 'level', 5, ''],
  ['frame-silver', 'frame', 'Silver frame', 'Reach level 8.', 'level', 8, '#c0c7d1'],
  ['title-veteran', 'title', 'Veteran', 'Reach level 12.', 'level', 12, ''],
  ['frame-gold', 'frame', 'Gold frame', 'Reach level 15.', 'level', 15, '#f5c542'],
  ['frame-aurora', 'frame', 'Aurora frame', 'Reach level 20.', 'level', 20, '#7ef0c7'],
  ['badge-s1-spark', 'badge', 'Winter spark', 'Season 1 reward track, tier 1.', 'season', null, '#ffd27a'],
  ['frame-s1-frost', 'frame', 'Frost frame', 'Season 1 reward track, tier 2.', 'season', null, '#a7d8ff'],
  ['title-s1-lantern', 'title', 'Lantern Keeper', 'Season 1 reward track, tier 3.', 'season', null, ''],
  ['badge-s1-snow', 'badge', 'Snowflake', 'Season 1 reward track, tier 4.', 'season', null, '#e8f4ff'],
  ['frame-s1-ice', 'frame', 'Ice frame', 'Season 1 reward track, tier 5.', 'season', null, '#6fc3ff'],
  ['title-s1-glow', 'title', 'Glow Chaser', 'Season 1 reward track, tier 6.', 'season', null, ''],
  ['badge-s1-star', 'badge', 'North star', 'Season 1 reward track, tier 7.', 'season', null, '#fff3b0'],
  ['frame-s1-crown', 'frame', 'Winter crown frame', 'Season 1 reward track, final tier.', 'season', null, '#b9a7ff'],
  ['badge-community', 'badge', 'Community spirit', 'Helped the community reach a shared goal.', 'event', null, '#ff9db5'],
  ['badge-festival', 'badge', 'Festival goer', 'Took part in a Joyloop festival.', 'event', null, '#ffb86b'],
  ['title-champion', 'title', 'Champion', 'Won a Joyloop tournament.', 'tournament', null, ''],
  ['frame-champion', 'frame', 'Champion frame', 'Won a Joyloop tournament.', 'tournament', null, '#ff6b6b'],
];

/** Seasons (GAM-011, TRN-009). Every tier is free; points come from playing and from seasonal challenges. Seeded once; admins own them after. */
export const SEASONS: { id: string; title: string; theme: string; startsAt: string; endsAt: string; tiers: { tier: number; points: number; item: string }[]; challenges: { id: string; title: string; goal: QuestGoal; points: number }[] }[] = [
  {
    id: 's1-winter-lights', title: 'Season 1: Winter Lights', theme: 'Long nights, bright games.', startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-03-01T00:00:00Z',
    tiers: [
      { tier: 1, points: 100, item: 'badge-s1-spark' }, { tier: 2, points: 250, item: 'frame-s1-frost' }, { tier: 3, points: 450, item: 'title-s1-lantern' },
      { tier: 4, points: 700, item: 'badge-s1-snow' }, { tier: 5, points: 1000, item: 'frame-s1-ice' }, { tier: 6, points: 1400, item: 'title-s1-glow' },
      { tier: 7, points: 1900, item: 'badge-s1-star' }, { tier: 8, points: 2500, item: 'frame-s1-crown' },
    ],
    challenges: [
      { id: 'finish-30', title: 'Finish 30 games this season', goal: { type: 'finish', n: 30 }, points: 100 },
      { id: 'daily-10', title: 'Complete 10 daily challenges', goal: { type: 'daily', n: 10 }, points: 150 },
      { id: 'distinct-6', title: 'Play 6 different games', goal: { type: 'distinct', n: 6 }, points: 100 },
      { id: 'verified-20', title: 'Set 20 confirmed scores without hints', goal: { type: 'verified', n: 20 }, points: 120 },
      { id: 'glowworm-10', title: 'Finish 10 runs of Glowworm', goal: { type: 'game', n: 10, game: 'glowworm' }, points: 80 },
      { id: 'stack-four-5', title: 'Finish 5 games of Stack Four', goal: { type: 'game', n: 5, game: 'stack-four' }, points: 80 },
      { id: 'pair-bloom-10', title: 'Finish 10 rounds of Pair Bloom', goal: { type: 'game', n: 10, game: 'pair-bloom' }, points: 80 },
      { id: 'finish-100', title: 'Finish 100 games this season', goal: { type: 'finish', n: 100 }, points: 250 },
    ],
  },
];

/** Cross-game ranking rules (SCR-008). Published versions are never edited; add a new version instead. */
export const RANKING_RULES: [version: string, description: string, config: { perGame: number; minPlayers: number; topGames: number }, activeFrom: string][] = [
  ['v1', 'Each game board gives up to 1000 points: 1000 × (players − your rank + 1) ÷ players, using your best confirmed ranked score without hints in the period. A board needs at least 3 players to count. Your best 5 games are added up.',
    { perGame: 1000, minPlayers: 3, topGames: 5 }, '2026-12-01T00:00:00Z'],
];

/** Forum categories (SOC-013). Announcements are staff-only. */
export const FORUM_CATEGORIES: [slug: string, name: string, description: string, staffOnly: boolean][] = [
  ['announcements', 'Announcements', 'News from the Joyloop team.', true],
  ['general', 'General chat', 'Anything about playing on Joyloop.', false],
  ['game-talk', 'Game talk', 'Strategies, high scores and favourite moments, game by game.', false],
  ['tips', 'Tips and guides', 'Share how you play better. The best tips show on game pages.', false],
  ['feedback', 'Feedback and bugs', 'Tell us what to fix or improve.', false],
];

/** Contributor badges (SOC-015): granted automatically for helping the community. */
export const CONTRIBUTOR_BADGES: [id: string, name: string, description: string, style: string][] = [
  ['badge-first-review', 'Critic', 'Wrote a review that other players can read.', '#ffd6a5'],
  ['badge-helpful-reviewer', 'Helpful reviewer', 'Your reviews were marked helpful 5 times.', '#caffbf'],
  ['badge-forum-regular', 'Forum regular', 'Wrote 10 forum posts that stayed up.', '#9bf6ff'],
  ['badge-idea-planned', 'Idea maker', 'One of your ideas made it onto the roadmap.', '#bdb2ff'],
];

/** Announced originals (DIS-039, STU-014). When a published game takes the same slug, the entry closes as released. */
export const UPCOMING: [slug: string, title: string, description: string, expected: string][] = [
  ['number-garden', 'Number Garden', 'Fill a nine-by-nine garden so every row, column and bed holds each number once. Daily seeds and gentle hints.', 'Early 2027'],
  ['word-weave', 'Word Weave', 'Link neighbouring letters into words before the loom fills up. Uses an openly licensed word list.', 'Early 2027'],
  ['pop-drift', 'Pop Drift', 'Aim and match drifting bubbles of the same colour to clear the board.', 'Early 2027'],
  ['trail-runner', 'Trail Runner', 'An endless runner over hills and gaps, with a fixed-step replay so high scores can be checked.', 'Early 2027'],
  ['lane-dodge', 'Lane Dodge', 'Swap lanes to dodge traffic on a road that keeps speeding up.', 'Early 2027'],
  ['cross-and-ring', 'Cross and Ring', 'The classic three-in-a-row grid game, against a friend or a computer opponent with three levels.', 'Early 2027'],
  ['tower-tactics', 'Tower Tactics', 'A short turn-based strategy board game against a deterministic computer opponent.', 'Early 2027'],
];

/**
 * Evergreen daily items (DIS-028): facts and trivia about our own games, so every statement is true by
 * construction (checked against the catalogue and docs/games/GAME_DESIGN.md). Used on days with no scheduled item.
 */
export const EDITORIAL: { key: string; kind: 'trivia' | 'fact'; body: string; choices?: string[]; answer?: number; explanation?: string; source: string }[] = [
  { key: 'fact-garden-beds', kind: 'fact', body: 'A Number Garden has 81 plots split into nine beds of 3 by 3. Gentle gardens start with 40 flowers planted, Tricky ones with 30.', source: 'Number Garden rules' },
  { key: 'fact-pop-shapes', kind: 'fact', body: 'Every bubble colour in Pop Drift also has its own shape, so you can play without telling colours apart.', source: 'Pop Drift design' },
  { key: 'fact-replay', kind: 'fact', body: 'For most Joyloop originals the server replays your moves from the same seed before a score goes on a leaderboard.', source: 'Fair Play Passport' },
  { key: 'fact-cross-starts', kind: 'fact', body: 'In Cross and Ring you start rounds 1, 3 and 5, and the computer starts rounds 2 and 4.', source: 'Cross and Ring rules' },
  { key: 'fact-weave-words', kind: 'fact', body: 'Word Weave words come from our own hand-built list of everyday words of three to six letters.', source: 'Word Weave design' },
  { key: 'trivia-stack-four', kind: 'trivia', body: 'How many discs in a line do you need to win Stack Four?', choices: ['Three', 'Four', 'Five'], answer: 1, explanation: 'Four in a row, column or diagonal wins.', source: 'Stack Four rules' },
  { key: 'trivia-pop-bonus', kind: 'trivia', body: 'What bonus do you get for clearing every bubble in Pop Drift?', choices: ['100 points', '500 points', '1000 points', 'An extra board'], answer: 2, explanation: 'Clearing the board adds 1000 points.', source: 'Pop Drift rules' },
  { key: 'trivia-weave-turns', kind: 'trivia', body: 'How many turns do you get in a game of Word Weave?', choices: ['10', '12', '15', '20'], answer: 2, explanation: 'Fifteen turns; a shuffle uses one of them.', source: 'Word Weave rules' },
  { key: 'trivia-tower-rocks', kind: 'trivia', body: 'How many rocks are on a Tower Tactics board?', choices: ['None', 'Three', 'Five', 'Seven'], answer: 1, explanation: 'Three rocks sit on the 7 by 7 board, placed by the seed.', source: 'Tower Tactics rules' },
  { key: 'trivia-lanes', kind: 'trivia', body: 'How many lanes does the road have in Lane Dodge?', choices: ['Two', 'Three', 'Four'], answer: 1, explanation: 'Three lanes, and every row of traffic always leaves one free.', source: 'Lane Dodge rules' },
];

/** House ads (MON-001): our own promotions, used until an ad provider is approved. Only shown when the 'ads' flag is on. */
export const HOUSE_ADS: { key: string; name: string; format: 'banner' | 'native' | 'interstitial' | 'rewarded'; title: string; body: string; link: string; durationS: number }[] = [
  { key: 'house-daily', name: 'Daily trivia', format: 'banner', title: 'New daily trivia every day', body: 'One question, one fact and a reaction test. Takes a minute.', link: '/daily', durationS: 0 },
  { key: 'house-garden', name: 'Number Garden', format: 'native', title: 'Number Garden', body: 'Plant 1 to 9 so every row, column and bed has each once. No timer.', link: '/game/number-garden', durationS: 0 },
  { key: 'house-playlists', name: 'Playlists', format: 'interstitial', title: 'Line up your favourites', body: 'Make a playlist of games and share it with a link.', link: '/playlists', durationS: 5 },
  { key: 'house-originals', name: 'Originals', format: 'rewarded', title: 'Fifteen original games, all free', body: 'Every score on our boards is checked by the server. Find your next favourite.', link: '/games', durationS: 15 },
];

/**
 * Premium plans (MON-003). Prices are the owner's decision and are not set: a plan without a price can't be offered.
 * Seeded inactive; an admin sets the price and turns a plan on (audited), and the 'subscriptions' flag must be on too.
 */
export const PLANS: { id: string; name: string; period: 'month' | 'year'; benefits: string[] }[] = [
  { id: 'premium-monthly', name: 'Premium (monthly)', period: 'month', benefits: ['ad-free', 'extra-save-slots', 'premium-cosmetics', 'detailed-stats', 'subscriber-games'] },
  { id: 'premium-yearly', name: 'Premium (yearly)', period: 'year', benefits: ['ad-free', 'extra-save-slots', 'premium-cosmetics', 'detailed-stats', 'subscriber-games'] },
];

/** The item shop (MON-005, MON-006). Fixed contents, shown up front; prices in earned coins. Money prices are unset. */
export const SHOP_ITEMS: { id: string; kind: 'cosmetic' | 'consumable'; name: string; description: string; cosmeticItemId?: string; consumable?: 'streak-shield'; quantity?: number; priceCoins: number; maxPerUser?: number }[] = [
  { id: 'shop-frame-meadow', kind: 'cosmetic', name: 'Meadow frame', description: 'A green profile frame.', cosmeticItemId: 'frame-meadow', priceCoins: 150 },
  { id: 'shop-title-collector', kind: 'cosmetic', name: 'Collector title', description: 'Show "Collector" under your name.', cosmeticItemId: 'title-collector', priceCoins: 100 },
  { id: 'shop-streak-shield', kind: 'consumable', name: 'Streak shield', description: 'Covers one day you missed, so your play streak keeps going. One use.', consumable: 'streak-shield', quantity: 1, priceCoins: 40, maxPerUser: 10 },
];
