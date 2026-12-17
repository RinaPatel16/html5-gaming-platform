/**
 * Trail Runner: an original endless runner over hills and gaps. The world comes from the seed and advances in
 * fixed 60 Hz steps; the only input is "jump" on a given step, so the run replays exactly on the server.
 */
import { mulberry32 } from './rng';

export const TR_DT = 1 / 60;
export const TR_MAX_STEPS = 60 * 60 * 15; // 15 minutes
export const TR_GROUND = 0, TR_GRAVITY = -2400, TR_JUMP = 820;
export interface Obstacle { x: number; w: number; kind: 'rock' | 'gap' }
export interface TrState { step: number; x: number; y: number; vy: number; speed: number; alive: boolean; obstacles: Obstacle[]; nextAt: number; rng: () => number; jumps: number }

export function createRun(seed: number): TrState {
  return { step: 0, x: 0, y: TR_GROUND, vy: 0, speed: 300, alive: true, obstacles: [], nextAt: 700, rng: mulberry32(seed), jumps: 0 };
}

function spawn(s: TrState) {
  while (s.nextAt < s.x + 1400) {
    const gap = s.rng() < 0.35;
    const w = gap ? 60 + Math.floor(s.rng() * 50) : 26 + Math.floor(s.rng() * 22);
    s.obstacles.push({ x: s.nextAt, w, kind: gap ? 'gap' : 'rock' });
    s.nextAt += w + 260 + Math.floor(s.rng() * 320) + Math.min(200, s.speed * 0.15);
  }
  while (s.obstacles.length && s.obstacles[0]!.x + s.obstacles[0]!.w < s.x - 200) s.obstacles.shift();
}

/** The runner's feet are at x+20..x+44 (runner 24 wide, 20 from the left of the view origin). */
export const RUNNER = { left: 20, width: 24, height: 40 };

export function stepRun(s: TrState, jump: boolean) {
  if (!s.alive) return;
  spawn(s);
  const grounded = s.y === TR_GROUND && s.vy === 0;
  if (jump && grounded) { s.vy = TR_JUMP; s.jumps++; }
  s.vy += TR_GRAVITY * TR_DT;
  s.y = Math.max(TR_GROUND - 400, s.y + s.vy * TR_DT);
  s.x += s.speed * TR_DT;
  s.speed = Math.min(720, 300 + s.step * 0.02);
  const l = s.x + RUNNER.left, r = l + RUNNER.width;
  let overGap = false;
  for (const o of s.obstacles) {
    if (r <= o.x || l >= o.x + o.w) continue;
    if (o.kind === 'rock' && s.y < 34) s.alive = false;
    if (o.kind === 'gap' && l >= o.x && r <= o.x + o.w) overGap = true;
  }
  if (!overGap && s.y < TR_GROUND && s.vy < 0) { s.y = TR_GROUND; s.vy = 0; }
  if (overGap && s.y < -60) s.alive = false;
  s.step++;
}

export const runScore = (s: TrState) => Math.floor(s.x / 10);

export interface TrReplay { jumps: number[] }
export function replayRun(seed: number, r: TrReplay) {
  if (!r || !Array.isArray(r.jumps) || r.jumps.length > 5000) return { valid: false as const, reason: 'malformed replay', score: 0, steps: 0 };
  const jumps = new Set<number>();
  let prev = -1;
  for (const j of r.jumps) { if (!Number.isInteger(j) || j <= prev || j > TR_MAX_STEPS) return { valid: false as const, reason: 'bad jump step', score: 0, steps: 0 }; jumps.add(j); prev = j; }
  const s = createRun(seed);
  while (s.alive && s.step < TR_MAX_STEPS) stepRun(s, jumps.has(s.step));
  return { valid: true as const, score: runScore(s), steps: s.step, minDurationMs: Math.floor(s.step * TR_DT * 1000 * 0.9) };
}
