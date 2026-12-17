/**
 * Lane Dodge: an original three-lane dodging game. Traffic comes from the seed and the road advances in fixed
 * 60 Hz steps; inputs are lane changes on given steps, so the run replays exactly on the server.
 */
import { mulberry32 } from './rng';

export const LD_DT = 1 / 60;
export const LD_LANES = 3;
export const LD_MAX_STEPS = 60 * 60 * 15;
export interface Car { lane: number; y: number; len: number }
export interface LdState { step: number; lane: number; dist: number; speed: number; alive: boolean; cars: Car[]; nextAt: number; rng: () => number; passed: number }
/** The player's car occupies y 0..60 (distance units measured from the player's front bumper backwards). */
export const PLAYER_LEN = 60;

export function createRoad(seed: number): LdState {
  return { step: 0, lane: 1, dist: 0, speed: 260, alive: true, cars: [], nextAt: 500, rng: mulberry32(seed), passed: 0 };
}

function spawn(s: LdState) {
  while (s.nextAt < s.dist + 1200) {
    const open = Math.floor(s.rng() * LD_LANES); // always leave one lane free in each row
    for (let l = 0; l < LD_LANES; l++) if (l !== open && s.rng() < 0.55) s.cars.push({ lane: l, y: s.nextAt + Math.floor(s.rng() * 40), len: 70 });
    s.nextAt += 220 + Math.floor(s.rng() * 160);
  }
}

/** move: -1 left, +1 right, 0 none. */
export function stepRoad(s: LdState, move: -1 | 0 | 1) {
  if (!s.alive) return;
  spawn(s);
  if (move) s.lane = Math.max(0, Math.min(LD_LANES - 1, s.lane + move));
  s.dist += s.speed * LD_DT;
  s.speed = Math.min(640, 260 + s.step * 0.025);
  for (const c of s.cars) if (c.lane === s.lane && c.y < s.dist && c.y + c.len > s.dist - PLAYER_LEN) s.alive = false;
  const before = s.cars.length;
  s.cars = s.cars.filter((c) => c.y + c.len > s.dist - PLAYER_LEN - 400);
  s.passed += before - s.cars.length;
  s.step++;
}

export const roadScore = (s: LdState) => Math.floor(s.dist / 10) + s.passed * 5;

export interface LdReplay { moves: [step: number, dir: -1 | 1][] }
export function replayRoad(seed: number, r: LdReplay) {
  if (!r || !Array.isArray(r.moves) || r.moves.length > 10_000) return { valid: false as const, reason: 'malformed replay', score: 0, steps: 0 };
  const moves = new Map<number, -1 | 1>();
  let prev = -1;
  for (const m of r.moves) {
    if (!Array.isArray(m) || !Number.isInteger(m[0]) || m[0] <= prev || m[0] > LD_MAX_STEPS || (m[1] !== -1 && m[1] !== 1)) return { valid: false as const, reason: 'bad move', score: 0, steps: 0 };
    moves.set(m[0], m[1]); prev = m[0];
  }
  const s = createRoad(seed);
  while (s.alive && s.step < LD_MAX_STEPS) stepRoad(s, moves.get(s.step) ?? 0);
  return { valid: true as const, score: roadScore(s), steps: s.step, minDurationMs: Math.floor(s.step * LD_DT * 1000 * 0.9) };
}
