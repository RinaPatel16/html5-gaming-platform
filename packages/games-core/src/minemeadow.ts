/**
 * Mine Meadow — original hidden-hazard logic game. Thistles hide in a meadow; numbers show how many
 * thistles touch a patch. The layout is generated on the server from a secret seed and revealed one
 * patch at a time (server-reveal), so the client cannot learn it in advance. The first patch is always safe.
 */
import { mulberry32, shuffle } from './rng';

export type MeadowSize = 'small' | 'large';
export const MEADOW: Record<MeadowSize, { w: number; h: number; thistles: number }> = {
  small: { w: 9, h: 9, thistles: 10 },
  large: { w: 12, h: 12, thistles: 24 },
};
export const THISTLE = 9;
export const MEADOW_TIME_BONUS_SECONDS = 600;

/** Neighbouring cell indices (8-way). */
export function neighbours(i: number, w: number, h: number): number[] {
  const x = i % w, y = Math.floor(i / w);
  const out: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < w && ny < h) out.push(ny * w + nx);
  }
  return out;
}

/** Field values: 0–8 = thistles touching, 9 = thistle. The first cell and its neighbours never hold a thistle. */
export function createField(seed: number, size: MeadowSize, first: number): number[] {
  const { w, h, thistles } = MEADOW[size];
  const safe = new Set([first, ...neighbours(first, w, h)]);
  const candidates = Array.from({ length: w * h }, (_, i) => i).filter((i) => !safe.has(i));
  const mines = new Set(shuffle(mulberry32(seed), candidates).slice(0, thistles));
  return Array.from({ length: w * h }, (_, i) => (mines.has(i) ? THISTLE : neighbours(i, w, h).filter((n) => mines.has(n)).length));
}

export interface MeadowState { size: MeadowSize; field: number[] | null; open: boolean[]; lost: boolean; won: boolean; safeLeft: number }

export function createMeadow(size: MeadowSize): MeadowState {
  const { w, h, thistles } = MEADOW[size];
  return { size, field: null, open: Array(w * h).fill(false), lost: false, won: false, safeLeft: w * h - thistles };
}

/** Open a patch. Zero patches open their neighbours too. Returns the newly opened indices, or null if invalid. */
export function openPatch(s: MeadowState, seed: number, i: number): number[] | null {
  const { w, h } = MEADOW[s.size];
  if (s.lost || s.won || !Number.isInteger(i) || i < 0 || i >= w * h || s.open[i]) return null;
  if (!s.field) s.field = createField(seed, s.size, i);
  const opened: number[] = [];
  const stack = [i];
  while (stack.length) {
    const c = stack.pop()!;
    if (s.open[c]) continue;
    s.open[c] = true;
    opened.push(c);
    if (s.field[c] === THISTLE) { s.lost = true; break; }
    s.safeLeft--;
    if (s.field[c] === 0) for (const n of neighbours(c, w, h)) if (!s.open[n]) stack.push(n);
  }
  if (!s.lost && s.safeLeft === 0) s.won = true;
  return opened;
}

/** Score: 10 per safe patch opened; clearing the meadow adds 500 plus a bonus for speed (server-timed). */
export function meadowScore(s: MeadowState, seconds: number): number {
  const opened = s.open.filter((o, i) => o && s.field?.[i] !== THISTLE).length;
  const bonus = s.won ? 500 * (s.size === 'large' ? 2 : 1) + Math.max(0, MEADOW_TIME_BONUS_SECONDS - Math.floor(seconds)) * 2 : 0;
  return opened * 10 + bonus;
}
