/**
 * Glowworm — original grid-crawler. Pure deterministic simulation shared by the
 * game client and the server-side replay verifier.
 */
import { mulberry32, type Rng } from './rng';

export type Dir = 'U' | 'D' | 'L' | 'R';
export interface Point { x: number; y: number }
export interface GlowwormConfig { width: number; height: number; walls: boolean }
export const GLOWWORM_DEFAULT: GlowwormConfig = { width: 20, height: 20, walls: true };
export const GLOWWORM_MAX_TICKS = 20_000;

export interface GlowwormState {
  cfg: GlowwormConfig;
  body: Point[]; // head first
  dir: Dir;
  orb: Point;
  /** Bonus orb (worth 3) appears every 5 orbs for 40 ticks. */
  bonus: { p: Point; ttl: number } | null;
  orbs: number;
  score: number;
  tick: number;
  alive: boolean;
  rng: Rng;
}

const VEC: Record<Dir, Point> = { U: { x: 0, y: -1 }, D: { x: 0, y: 1 }, L: { x: -1, y: 0 }, R: { x: 1, y: 0 } };
const OPPOSITE: Record<Dir, Dir> = { U: 'D', D: 'U', L: 'R', R: 'L' };

export function isDir(v: unknown): v is Dir {
  return v === 'U' || v === 'D' || v === 'L' || v === 'R';
}

function freeCell(s: Pick<GlowwormState, 'cfg' | 'body' | 'rng'>, avoid: Point[] = []): Point {
  const occupied = new Set([...s.body, ...avoid].map((p) => p.y * s.cfg.width + p.x));
  const free: number[] = [];
  for (let i = 0; i < s.cfg.width * s.cfg.height; i++) if (!occupied.has(i)) free.push(i);
  const idx = free[Math.floor(s.rng() * free.length)] ?? 0;
  return { x: idx % s.cfg.width, y: Math.floor(idx / s.cfg.width) };
}

export function createGlowworm(seed: number, cfg: GlowwormConfig = GLOWWORM_DEFAULT): GlowwormState {
  const rng = mulberry32(seed);
  const cx = Math.floor(cfg.width / 2);
  const cy = Math.floor(cfg.height / 2);
  const body = [{ x: cx, y: cy }, { x: cx - 1, y: cy }, { x: cx - 2, y: cy }];
  const partial = { cfg, body, rng };
  return { cfg, body, dir: 'R', orb: freeCell(partial), bonus: null, orbs: 0, score: 0, tick: 0, alive: true, rng };
}

/** Milliseconds per tick: speeds up as more orbs are eaten. */
export function glowwormTickMs(orbs: number): number {
  return Math.max(65, 150 - orbs * 4);
}

/** Advance one tick, optionally turning first. Returns the new state (mutates in place for speed). */
export function stepGlowworm(s: GlowwormState, turn?: Dir): GlowwormState {
  if (!s.alive) return s;
  if (turn && turn !== OPPOSITE[s.dir] && turn !== s.dir) s.dir = turn;
  const head = s.body[0]!;
  let nx = head.x + VEC[s.dir].x;
  let ny = head.y + VEC[s.dir].y;
  if (!s.cfg.walls) {
    nx = (nx + s.cfg.width) % s.cfg.width;
    ny = (ny + s.cfg.height) % s.cfg.height;
  }
  s.tick++;
  const hitsWall = nx < 0 || ny < 0 || nx >= s.cfg.width || ny >= s.cfg.height;
  const eating = nx === s.orb.x && ny === s.orb.y;
  // Tail moves away this tick unless we grow, so it is not a collision.
  const bodyToCheck = eating ? s.body : s.body.slice(0, -1);
  const hitsSelf = bodyToCheck.some((p) => p.x === nx && p.y === ny);
  if (hitsWall || hitsSelf || s.tick >= GLOWWORM_MAX_TICKS) {
    s.alive = false;
    return s;
  }
  s.body.unshift({ x: nx, y: ny });
  if (eating) {
    s.orbs++;
    s.score += 10;
    s.orb = freeCell(s, s.bonus ? [s.bonus.p] : []);
    if (s.orbs % 5 === 0) s.bonus = { p: freeCell(s, [s.orb]), ttl: 40 };
  } else {
    s.body.pop();
  }
  if (s.bonus) {
    if (s.bonus.p.x === nx && s.bonus.p.y === ny) {
      s.score += 30;
      s.bonus = null;
    } else if (--s.bonus.ttl <= 0) {
      s.bonus = null;
    }
  }
  return s;
}

/** Replay format: list of [tick, dir] turns, applied at the start of that tick, plus final tick. */
export interface GlowwormReplay { turns: [number, Dir][]; ticks: number }

export interface ReplayResult { score: number; ticks: number; minDurationMs: number; valid: boolean; reason?: string }

export function replayGlowworm(seed: number, replay: GlowwormReplay, cfg: GlowwormConfig = GLOWWORM_DEFAULT): ReplayResult {
  if (!Array.isArray(replay.turns) || !Number.isInteger(replay.ticks) || replay.ticks < 0 || replay.ticks > GLOWWORM_MAX_TICKS) {
    return { score: 0, ticks: 0, minDurationMs: 0, valid: false, reason: 'malformed replay' };
  }
  const s = createGlowworm(seed, cfg);
  let ti = 0;
  let lastTick = -1;
  let minDurationMs = 0;
  while (s.alive && s.tick < replay.ticks) {
    let turn: Dir | undefined;
    const t = replay.turns[ti];
    if (t && t[0] === s.tick) {
      if (!isDir(t[1]) || t[0] <= lastTick) return { score: 0, ticks: s.tick, minDurationMs, valid: false, reason: 'bad turn' };
      turn = t[1];
      lastTick = t[0];
      ti++;
    }
    minDurationMs += glowwormTickMs(s.orbs);
    stepGlowworm(s, turn);
  }
  if (ti !== replay.turns.length) return { score: s.score, ticks: s.tick, minDurationMs, valid: false, reason: 'unused turns' };
  return { score: s.score, ticks: s.tick, minDurationMs, valid: true };
}
