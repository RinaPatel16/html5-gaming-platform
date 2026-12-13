/**
 * Canonical catalogue for the studio's original games plus the category taxonomy.
 * This is real product data (our own games), not fabricated activity: no play counts,
 * ratings or players are seeded.
 */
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
    capabilities: ['save', 'pause', 'mute', 'score', 'replay', 'daily', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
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
    capabilities: ['save', 'pause', 'mute', 'score', 'levels', 'practice', 'keyboard', 'touch', 'reduced-motion', 'achievements'],
    verification: 'plausibility', minDurationMs: 3000, featured: true, releaseDate: '2026-12-11', series: 'light-arcade', updates: [FIRST_RELEASE, CLOUD_SAVES],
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
];

export const HOMEPAGE_SECTIONS: [key: string, title: string, kind: string, config: object, sort: number][] = [
  ['continue', 'Continue playing', 'continue', {}, 10],
  ['daily', "Today's daily challenges", 'daily', {}, 20],
  ['featured', 'Featured', 'featured', {}, 30],
  ['originals', 'Studio originals', 'originals', {}, 40],
  ['quick', 'Got a minute?', 'time', { maxMinutes: 1 }, 50],
  ['relax', 'Play to relax', 'mood', { mood: 'relax' }, 60],
  ['brain', 'Brain games', 'category', { category: 'brain' }, 70],
  ['new', 'New games', 'new', {}, 80],
  ['for-you', 'Picked for you', 'for-you', {}, 15],
  ['device', 'Great on this device', 'device', {}, 25],
  ['editor-picks', "Editor's picks", 'collection', { collection: 'editors-picks' }, 35],
  ['exclusives', 'Only on Joyloop', 'exclusives', {}, 45],
  ['top-rated', 'Top rated by players', 'top-rated', {}, 85],
  ['rising', 'Rising this week', 'rising', {}, 90],
  ['hidden-gems', 'Hidden gems', 'hidden-gems', {}, 95],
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
  ['lite-mode', true, 'Lite Gaming Mode toggle in the portal.'],
  ['daily-challenges', true, 'Daily seeded challenges.'],
];
