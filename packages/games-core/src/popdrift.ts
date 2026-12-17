/**
 * Pop Drift: an original tap-to-pop bubble puzzle. Tap a group of two or more touching bubbles of the same
 * colour to pop them; bubbles above drift down and empty columns close up. Bigger groups score far more.
 */
import { mulberry32 } from './rng';

export const PD_W = 10, PD_H = 12, PD_COLOURS = 4;
export interface PdState { grid: number[]; score: number; pops: number; over: boolean }
export const at = (x: number, y: number) => y * PD_W + x;

export function createDrift(seed: number): PdState {
  const rng = mulberry32(seed);
  return { grid: Array.from({ length: PD_W * PD_H }, () => 1 + Math.floor(rng() * PD_COLOURS)), score: 0, pops: 0, over: false };
}

export function groupAt(grid: number[], i: number): number[] {
  const c = grid[i];
  if (!c) return [];
  const seen = new Set([i]), stack = [i];
  while (stack.length) {
    const k = stack.pop()!, x = k % PD_W, y = Math.floor(k / PD_W);
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= PD_W || ny >= PD_H) continue;
      const n = at(nx, ny);
      if (!seen.has(n) && grid[n] === c) { seen.add(n); stack.push(n); }
    }
  }
  return [...seen];
}

export const hasMoves = (grid: number[]) => grid.some((v, i) => v > 0 && groupAt(grid, i).length > 1);

function settle(grid: number[]) {
  const cols: number[][] = [];
  for (let x = 0; x < PD_W; x++) {
    const col: number[] = [];
    for (let y = PD_H - 1; y >= 0; y--) if (grid[at(x, y)]) col.push(grid[at(x, y)]!);
    if (col.length) cols.push(col);
  }
  grid.fill(0);
  cols.forEach((col, x) => col.forEach((v, k) => { grid[at(x, PD_H - 1 - k)] = v; }));
}

/** Pop the group at a cell. Returns the number popped (0 if not a legal pop). */
export function pop(s: PdState, i: number): number {
  if (s.over || i < 0 || i >= s.grid.length) return 0;
  const g = groupAt(s.grid, i);
  if (g.length < 2) return 0;
  for (const k of g) s.grid[k] = 0;
  s.score += (g.length - 1) * (g.length - 1) * 5;
  s.pops++;
  settle(s.grid);
  if (!hasMoves(s.grid)) {
    s.over = true;
    const left = s.grid.filter(Boolean).length;
    if (left === 0) s.score += 1000; // cleared the whole board
  }
  return g.length;
}

export interface PdReplay { taps: number[] }
export function replayDrift(seed: number, r: PdReplay) {
  if (!r || !Array.isArray(r.taps) || r.taps.length > PD_W * PD_H) return { valid: false as const, reason: 'malformed replay', score: 0, cleared: 0 };
  const s = createDrift(seed);
  for (const t of r.taps) if (!Number.isInteger(t) || !pop(s, t)) return { valid: false as const, reason: 'illegal tap', score: 0, cleared: 0 };
  if (!s.over) return { valid: false as const, reason: 'board not finished', score: 0, cleared: 0 };
  return { valid: true as const, score: s.score, cleared: s.grid.every((v) => !v) ? 1 : 0, left: s.grid.filter(Boolean).length, minDurationMs: r.taps.length * 200 };
}
