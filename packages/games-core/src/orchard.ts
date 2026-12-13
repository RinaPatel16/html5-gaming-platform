/**
 * Orchard Merge — original sliding-merge game. Fruit of the same kind merge into the next kind
 * (seed → sprout → blossom → berry → plum → pear → apple → melon → golden melon …). A new seed
 * lands after every move at a place chosen by the seeded RNG, so a replay of moves fully determines the score.
 */
import { mulberry32, type Rng } from './rng';

export type Move = 'U' | 'D' | 'L' | 'R';
export const ORCHARD_SIZE = 5;
export const ORCHARD_MAX_MOVES = 5000;
export const FRUIT = ['seed', 'sprout', 'blossom', 'berry', 'plum', 'pear', 'apple', 'melon', 'golden melon', 'star fruit', 'moon fruit', 'sun fruit'];

export interface OrchardState { grid: number[]; score: number; moves: number; over: boolean; best: number; rng: Rng }

function spawn(s: OrchardState) {
  const empty = s.grid.flatMap((v, i) => (v === 0 ? [i] : []));
  if (!empty.length) return;
  const at = empty[Math.floor(s.rng() * empty.length)]!;
  s.grid[at] = s.rng() < 0.85 ? 1 : 2; // level 1 (seed) mostly, sometimes a sprout
}

export function createOrchard(seed: number): OrchardState {
  const s: OrchardState = { grid: Array(ORCHARD_SIZE * ORCHARD_SIZE).fill(0), score: 0, moves: 0, over: false, best: 0, rng: mulberry32(seed) };
  spawn(s); spawn(s); spawn(s);
  s.best = Math.max(...s.grid);
  return s;
}

const lineIndices = (move: Move, k: number): number[] => {
  const n = ORCHARD_SIZE;
  const idx = Array.from({ length: n }, (_, j) => (move === 'L' || move === 'R' ? k * n + j : j * n + k));
  return move === 'R' || move === 'D' ? idx.reverse() : idx;
};

/** Slide everything one way. Equal neighbours merge once per move. Returns false when nothing moved. */
export function slide(s: OrchardState, move: Move): boolean {
  if (s.over) return false;
  let moved = false;
  for (let k = 0; k < ORCHARD_SIZE; k++) {
    const idx = lineIndices(move, k);
    const vals = idx.map((i) => s.grid[i]!).filter((v) => v > 0);
    const out: number[] = [];
    for (let j = 0; j < vals.length; j++) {
      if (vals[j] === vals[j + 1]) {
        const lvl = vals[j]! + 1;
        out.push(lvl);
        s.score += lvl * lvl * 5; // bigger fruit are worth much more
        j++;
      } else out.push(vals[j]!);
    }
    while (out.length < ORCHARD_SIZE) out.push(0);
    idx.forEach((i, j) => { if (s.grid[i] !== out[j]) moved = true; s.grid[i] = out[j]!; });
  }
  if (!moved) return false;
  s.moves++;
  spawn(s);
  s.best = Math.max(...s.grid);
  if (!canMove(s)) s.over = true;
  return true;
}

export function canMove(s: OrchardState): boolean {
  const n = ORCHARD_SIZE;
  for (let i = 0; i < n * n; i++) {
    if (s.grid[i] === 0) return true;
    if (i % n < n - 1 && s.grid[i] === s.grid[i + 1]) return true;
    if (i + n < n * n && s.grid[i] === s.grid[i + n]) return true;
  }
  return false;
}

export interface OrchardReplay { moves: Move[] }

export function replayOrchard(seed: number, r: OrchardReplay) {
  if (!r || !Array.isArray(r.moves) || r.moves.length > ORCHARD_MAX_MOVES) return { valid: false as const, reason: 'malformed replay', score: 0, best: 0, moves: 0 };
  const s = createOrchard(seed);
  for (const m of r.moves) {
    if (!['U', 'D', 'L', 'R'].includes(m)) return { valid: false as const, reason: 'bad move', score: s.score, best: s.best, moves: s.moves };
    if (!slide(s, m)) return { valid: false as const, reason: 'move did nothing', score: s.score, best: s.best, moves: s.moves };
  }
  // ~120ms per move is the fastest a person can plausibly swipe and read the board.
  return { valid: true as const, score: s.score, best: s.best, moves: s.moves, over: s.over, minDurationMs: s.moves * 120 };
}
