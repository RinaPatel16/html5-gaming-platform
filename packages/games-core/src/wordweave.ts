/**
 * Word Weave: an original letter-linking word game. Link touching letters (including diagonals) into a word
 * from the list; the letters lift away, the ones above fall and new seeded letters drop in. Fifteen words
 * per game, no timer. Longer words and rarer letters score more.
 */
import { mulberry32, type Rng } from './rng';
import { WORDS } from './words';
export { WORDS };

export const WW_N = 5, WW_TURNS = 15;
// A letter bag weighted roughly by how often letters appear in everyday words.
const BAG = 'EEEEEEEEEEEAAAAAAAAIIIIIIIOOOOOOONNNNNNRRRRRRTTTTTTLLLLSSSSSUUUDDDDGGGBBCCMMPPFFHHVVWWYYKJXQZ';
export const POINTS: Record<string, number> = { A: 1, E: 1, I: 1, O: 1, U: 1, N: 1, R: 1, T: 1, L: 1, S: 1, D: 2, G: 2, B: 3, C: 3, M: 3, P: 3, F: 4, H: 4, V: 4, W: 4, Y: 4, K: 5, J: 8, X: 8, Q: 10, Z: 10 };
export interface WwState { grid: string[]; rng: Rng; score: number; turns: number; words: string[]; over: boolean }
const draw = (rng: Rng) => BAG[Math.floor(rng() * BAG.length)]!;

export function createWeave(seed: number): WwState {
  const rng = mulberry32(seed);
  return { grid: Array.from({ length: WW_N * WW_N }, () => draw(rng)), rng, score: 0, turns: 0, words: [], over: false };
}
const adjacent = (a: number, b: number) => a !== b && Math.abs((a % WW_N) - (b % WW_N)) <= 1 && Math.abs(Math.floor(a / WW_N) - Math.floor(b / WW_N)) <= 1;
export const wordOf = (s: WwState, path: number[]) => path.map((i) => s.grid[i] ?? '').join('');
export function validPath(path: unknown): path is number[] {
  if (!Array.isArray(path) || path.length < 3 || path.length > 6) return false;
  if (!path.every((i) => Number.isInteger(i) && i >= 0 && i < WW_N * WW_N) || new Set(path).size !== path.length) return false;
  return path.every((v, k) => k === 0 || adjacent(path[k - 1]!, v));
}
export const wordScore = (w: string) => [...w.toUpperCase()].reduce((a, c) => a + (POINTS[c] ?? 1), 0) * (w.length - 2);

/** Play one word. Returns its score, or 0 when the path or word isn't allowed. */
export function weave(s: WwState, path: number[]): number {
  if (s.over || !validPath(path)) return 0;
  const w = wordOf(s, path).toLowerCase();
  if (!WORDS.has(w)) return 0;
  const pts = wordScore(w);
  s.score += pts; s.turns++; s.words.push(w);
  const gone = new Set(path);
  for (let x = 0; x < WW_N; x++) {
    const keep: string[] = [];
    for (let y = WW_N - 1; y >= 0; y--) if (!gone.has(y * WW_N + x)) keep.push(s.grid[y * WW_N + x]!);
    for (let y = WW_N - 1, k = 0; y >= 0; y--, k++) s.grid[y * WW_N + x] = keep[k] ?? '';
  }
  // New letters drop in top-down, left to right, from the seeded bag.
  for (let i = 0; i < s.grid.length; i++) if (!s.grid[i]) s.grid[i] = draw(s.rng);
  if (s.turns >= WW_TURNS) s.over = true;
  return pts;
}
/** Shuffle the board for a turn when stuck (costs the turn, scores nothing). */
export function reshuffle(s: WwState) {
  if (s.over) return;
  s.grid = s.grid.map(() => draw(s.rng));
  s.turns++;
  if (s.turns >= WW_TURNS) s.over = true;
}

export interface WwReplay { plays: (number[] | 'shuffle')[] }
export function replayWeave(seed: number, r: WwReplay) {
  if (!r || !Array.isArray(r.plays) || r.plays.length !== WW_TURNS) return { valid: false as const, reason: 'malformed replay', score: 0, longest: 0 };
  const s = createWeave(seed);
  for (const p of r.plays) {
    if (p === 'shuffle') { reshuffle(s); continue; }
    if (!weave(s, p)) return { valid: false as const, reason: 'word not allowed', score: 0, longest: 0 };
  }
  return { valid: true as const, score: s.score, longest: Math.max(0, ...s.words.map((w) => w.length)), words: s.words.length, minDurationMs: s.words.length * 800 };
}
