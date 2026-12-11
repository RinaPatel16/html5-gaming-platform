/**
 * Pair Bloom — original memory-matching game with procedurally drawn "bloom" glyphs.
 * Deterministic deck from a seed; score is computed purely from the flip sequence.
 */
import { mulberry32, shuffle } from './rng';

export type PairBloomLevel = 'sprout' | 'bloom' | 'garden';
export const PAIRBLOOM_PAIRS: Record<PairBloomLevel, number> = { sprout: 6, bloom: 10, garden: 15 };
export const PAIRBLOOM_GLYPHS = 15;

export function createDeck(seed: number, level: PairBloomLevel): number[] {
  const pairs = PAIRBLOOM_PAIRS[level];
  const rng = mulberry32(seed);
  const glyphs = shuffle(rng, Array.from({ length: PAIRBLOOM_GLYPHS }, (_, i) => i)).slice(0, pairs);
  return shuffle(rng, [...glyphs, ...glyphs]);
}

export interface PairBloomState {
  deck: number[];
  matched: boolean[];
  open: number[]; // indices currently face-up and unresolved (0..2)
  moves: number; // pairs of flips
  misses: number;
  streak: number;
  bestStreak: number;
  score: number;
  peeks: number; // hint uses => assisted
  done: boolean;
}

export function createPairBloom(seed: number, level: PairBloomLevel): PairBloomState {
  const deck = createDeck(seed, level);
  return { deck, matched: deck.map(() => false), open: [], moves: 0, misses: 0, streak: 0, bestStreak: 0, score: 0, peeks: 0, done: false };
}

/** Flip a card. Returns 'invalid' | 'first' | 'match' | 'miss'. A miss leaves both open until the next flip. */
export function flip(s: PairBloomState, index: number): 'invalid' | 'first' | 'match' | 'miss' {
  if (s.done || !Number.isInteger(index) || index < 0 || index >= s.deck.length || s.matched[index]) return 'invalid';
  if (s.open.length === 2) s.open = []; // close previous miss
  if (s.open.includes(index)) return 'invalid';
  s.open.push(index);
  if (s.open.length === 1) return 'first';
  s.moves++;
  const [a, b] = s.open as [number, number];
  if (s.deck[a] === s.deck[b]) {
    s.matched[a] = s.matched[b] = true;
    s.open = [];
    s.streak++;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
    s.score += 100 + (s.streak - 1) * 25;
    if (s.matched.every(Boolean)) s.done = true;
    return 'match';
  }
  s.misses++;
  s.streak = 0;
  s.score = Math.max(0, s.score - 10);
  return 'miss';
}

export interface PairBloomReplay { level: PairBloomLevel; flips: number[]; peeks: number }

export function replayPairBloom(seed: number, r: PairBloomReplay) {
  if (!r || !(r.level in PAIRBLOOM_PAIRS) || !Array.isArray(r.flips) || r.flips.length > 2000 || !Number.isInteger(r.peeks) || r.peeks < 0) {
    return { valid: false as const, reason: 'malformed replay', score: 0, done: false, assisted: false, moves: 0, misses: 0 };
  }
  const s = createPairBloom(seed, r.level);
  for (const f of r.flips) {
    if (flip(s, f) === 'invalid') return { valid: false as const, reason: 'invalid flip', score: s.score, done: s.done, assisted: r.peeks > 0, moves: s.moves, misses: s.misses };
  }
  // Each move needs a human-plausible minimum of ~350ms (two flips + reveal).
  return { valid: true as const, score: s.score, done: s.done, assisted: r.peeks > 0, moves: s.moves, misses: s.misses, minDurationMs: s.moves * 350 };
}
