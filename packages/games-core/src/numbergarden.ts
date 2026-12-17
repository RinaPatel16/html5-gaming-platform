/**
 * Number Garden: an original nine-by-nine number-placement puzzle. A seeded generator shuffles a valid
 * solved garden and lifts flowers out of it. Any arrangement that keeps the given flowers and has every row,
 * column and 3 by 3 bed holding 1 to 9 once is a solution, so the verifier never needs a unique answer.
 */
import { mulberry32, shuffle } from './rng';

export type Level = 'gentle' | 'tricky';
export const GIVENS: Record<Level, number> = { gentle: 40, tricky: 30 };
export const NG_MAX_ACTIONS = 600;

/** A solved grid: base pattern with seeded digit, row, column, band and stack shuffles. */
export function solvedGrid(seed: number): number[] {
  const rng = mulberry32(seed);
  const digits = shuffle(rng, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const groups = (n: number) => shuffle(rng, [0, 1, 2]).flatMap((b) => shuffle(rng, [0, 1, 2]).map((r) => b * 3 + r)).slice(0, n);
  const rows = groups(9), cols = groups(9);
  const g: number[] = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    const rr = rows[r]!, cc = cols[c]!;
    g.push(digits[(rr * 3 + Math.floor(rr / 3) + cc) % 9]!);
  }
  return g;
}

export function createPuzzle(seed: number, level: Level): number[] {
  const sol = solvedGrid(seed);
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const keep = new Set(shuffle(rng, Array.from({ length: 81 }, (_, i) => i)).slice(0, GIVENS[level]));
  return sol.map((v, i) => (keep.has(i) ? v : 0));
}

export const peers = (i: number): number[] => {
  const r = Math.floor(i / 9), c = i % 9, br = r - (r % 3), bc = c - (c % 3);
  const out = new Set<number>();
  for (let k = 0; k < 9; k++) { out.add(r * 9 + k); out.add(k * 9 + c); out.add((br + Math.floor(k / 3)) * 9 + bc + (k % 3)); }
  out.delete(i);
  return [...out];
};
export const clashes = (grid: number[], i: number, v: number) => v !== 0 && peers(i).some((p) => grid[p] === v);
export const solved = (grid: number[]) => grid.every((v, i) => v >= 1 && v <= 9 && !clashes(grid, i, v));

/** An action places (v 1..9) or clears (v 0) one open cell. A placement that clashes with a visible flower is a slip. */
export type Action = [cell: number, value: number];
export interface NgReplay { level: Level; actions: Action[] }

export function ngScore(level: Level, slips: number, actions: number) {
  const base = level === 'tricky' ? 3000 : 1500;
  return Math.max(100, base - slips * 100 - Math.max(0, actions - (81 - GIVENS[level])) * 5);
}

export function replayGarden(seed: number, r: NgReplay) {
  const bad = (reason: string) => ({ valid: false as const, reason, score: 0, slips: 0 });
  if (!r || !(r.level in GIVENS) || !Array.isArray(r.actions) || r.actions.length > NG_MAX_ACTIONS) return bad('malformed replay');
  const start = createPuzzle(seed, r.level);
  const g = start.slice();
  let slips = 0;
  for (const a of r.actions) {
    if (!Array.isArray(a) || !Number.isInteger(a[0]) || !Number.isInteger(a[1]) || a[0] < 0 || a[0] > 80 || a[1] < 0 || a[1] > 9) return bad('bad action');
    if (start[a[0]] !== 0) return bad('changed a given flower');
    if (clashes(g, a[0], a[1])) slips++;
    g[a[0]] = a[1];
  }
  if (!solved(g)) return bad('garden not finished');
  return { valid: true as const, score: ngScore(r.level, slips, r.actions.length), slips, minDurationMs: r.actions.length * 250 };
}
