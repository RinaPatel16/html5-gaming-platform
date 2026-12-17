/**
 * Tower Tactics: an original territory strategy game on a 7 by 7 board. You start in one corner and the
 * computer in the opposite one. Each turn, raise a tower on an empty square next to your land. Any enemy
 * square left with all its neighbours yours is captured. When neither side can build, most land wins.
 * The computer is deterministic for a seed, so the match replays on the server.
 */
import { mulberry32, type Rng } from './rng';

export type Level = 'easy' | 'hard';
export const TT_N = 7;
export const ttAt = (x: number, y: number) => y * TT_N + x;
const nbrs = (i: number) => { const x = i % TT_N, y = Math.floor(i / TT_N); return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([a, b]) => a! >= 0 && b! >= 0 && a! < TT_N && b! < TT_N).map(([a, b]) => ttAt(a!, b!)); };
export interface TtState { board: number[]; level: Level; rng: Rng; turn: 1 | 2; over: boolean; playerMoves: number }

export function createTowers(seed: number, level: Level): TtState {
  const board = Array(TT_N * TT_N).fill(0);
  board[ttAt(0, TT_N - 1)] = 1; board[ttAt(TT_N - 1, 0)] = 2;
  // A few seeded rocks (3) in the middle band make each board different. Rocks are -1 and never change.
  const rng = mulberry32(seed);
  let placed = 0;
  while (placed < 3) { const i = ttAt(1 + Math.floor(rng() * 5), 1 + Math.floor(rng() * 5)); if (!board[i]) { board[i] = -1; placed++; } }
  return { board, level, rng, turn: 1, over: false, playerMoves: 0 };
}
export const legal = (b: number[], who: 1 | 2) => b.flatMap((v, i) => (v === 0 && nbrs(i).some((n) => b[n] === who) ? [i] : []));
function capture(b: number[], who: 1 | 2) {
  const foe = who === 1 ? 2 : 1;
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === foe && nbrs(i).every((k) => b[k] === who || b[k] === -1)) { b[i] = who; n++; }
  return n;
}
export const count = (b: number[], who: 1 | 2) => b.filter((v) => v === who).length;
function build(s: TtState, who: 1 | 2, i: number) { s.board[i] = who; capture(s.board, who); }

/** Easy: greedy with a random slip; Hard: two-ply search on land difference plus mobility. */
export function computerMove(s: TtState): number {
  const opts = legal(s.board, 2);
  if (!opts.length) return -1;
  if (s.level === 'easy' && s.rng() < 0.35) return opts[Math.floor(s.rng() * opts.length)]!;
  const evalB = (b: number[]) => count(b, 2) - count(b, 1) + 0.2 * (legal(b, 2).length - legal(b, 1).length);
  let best = -Infinity, pick: number[] = [];
  for (const i of opts) {
    const b = s.board.slice(); b[i] = 2; capture(b, 2);
    let v = evalB(b);
    if (s.level === 'hard') {
      let worst = Infinity;
      for (const j of legal(b, 1)) { const c = b.slice(); c[j] = 1; capture(c, 1); worst = Math.min(worst, evalB(c)); }
      if (worst !== Infinity) v = worst;
    }
    if (v > best + 1e-9) { best = v; pick = [i]; } else if (Math.abs(v - best) < 1e-9) pick.push(i);
  }
  return pick[Math.floor(s.rng() * pick.length)]!;
}

function settle(s: TtState) {
  // Whoever can't build passes; the game ends when neither can.
  while (!s.over) {
    if (s.turn === 2) {
      const m = computerMove(s);
      if (m >= 0) build(s, 2, m);
      s.turn = 1;
    }
    if (legal(s.board, 1).length) return;
    if (!legal(s.board, 2).length) { s.over = true; return; }
    s.turn = 2;
  }
}
/** Player builds; the computer answers (and keeps building while the player is stuck). */
export function playerBuild(s: TtState, i: number): boolean {
  if (s.over || s.turn !== 1 || !legal(s.board, 1).includes(i)) return false;
  build(s, 1, i); s.playerMoves++;
  s.turn = 2;
  settle(s);
  if (!s.over && !legal(s.board, 1).length && !legal(s.board, 2).length) s.over = true;
  return true;
}
export function ttScore(s: TtState) {
  const me = count(s.board, 1), ai = count(s.board, 2);
  const bonus = me > ai ? (s.level === 'hard' ? 1500 : 600) : me === ai ? 200 : 0;
  return me * 20 + bonus;
}
export interface TtReplay { level: Level; moves: number[] }
export function replayTowers(seed: number, r: TtReplay) {
  if (!r || (r.level !== 'easy' && r.level !== 'hard') || !Array.isArray(r.moves) || r.moves.length > TT_N * TT_N) return { valid: false as const, reason: 'malformed replay', score: 0, won: 0 };
  const s = createTowers(seed, r.level);
  for (const m of r.moves) if (!playerBuild(s, m)) return { valid: false as const, reason: 'illegal move', score: 0, won: 0 };
  if (!s.over) return { valid: false as const, reason: 'match not finished', score: 0, won: 0 };
  return { valid: true as const, score: ttScore(s), won: count(s.board, 1) > count(s.board, 2) ? 1 : 0, land: count(s.board, 1), minDurationMs: r.moves.length * 350 };
}
