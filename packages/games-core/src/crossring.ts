/**
 * Cross and Ring: the classic three-in-a-row grid game against a computer with three levels, played as a
 * match of five rounds with alternating first move. The computer is deterministic for a seed, so the whole
 * match replays on the server.
 */
import { mulberry32, type Rng } from './rng';

export type Level = 'easy' | 'medium' | 'hard';
export const CR_ROUNDS = 5;
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
export function winnerOf(b: number[]): 0 | 1 | 2 | 'draw' {
  for (const [a, c, d] of LINES) if (b[a!] && b[a!] === b[c!] && b[a!] === b[d!]) return b[a!] as 1 | 2;
  return b.every(Boolean) ? 'draw' : 0;
}
function minimax(b: number[], turn: 1 | 2): number {
  const w = winnerOf(b);
  if (w === 2) return 10; if (w === 1) return -10; if (w === 'draw') return 0;
  let best = turn === 2 ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) if (!b[i]) {
    b[i] = turn; const v = minimax(b, turn === 2 ? 1 : 2) * 0.9; b[i] = 0;
    best = turn === 2 ? Math.max(best, v) : Math.min(best, v);
  }
  return best;
}
/** Computer (2) move. Easy plays randomly half the time; medium a fifth of the time; hard never errs. */
export function computerMove(b: number[], level: Level, rng: Rng): number {
  const free = b.flatMap((v, i) => (v ? [] : [i]));
  const roll = rng();
  if ((level === 'easy' && roll < 0.5) || (level === 'medium' && roll < 0.2)) return free[Math.floor(rng() * free.length)]!;
  let best = -Infinity, opts: number[] = [];
  for (const i of free) { b[i] = 2; const v = minimax(b, 1); b[i] = 0; if (v > best) { best = v; opts = [i]; } else if (v === best) opts.push(i); }
  return opts[Math.floor(rng() * opts.length)]!;
}

export interface CrState { level: Level; round: number; board: number[]; results: ('win' | 'loss' | 'draw')[]; rng: Rng; over: boolean }
/** Rounds alternate who starts: the player starts rounds 1, 3 and 5. */
export const playerStarts = (round: number) => round % 2 === 0;
export function createMatch(seed: number, level: Level): CrState {
  const s: CrState = { level, round: 0, board: Array(9).fill(0), results: [], rng: mulberry32(seed), over: false };
  return s;
}
/** Start a round: if the computer moves first, it does so now. */
export function startRound(s: CrState) {
  s.board = Array(9).fill(0);
  if (!playerStarts(s.round)) s.board[computerMove(s.board, s.level, s.rng)] = 2;
}
function endRound(s: CrState, w: 1 | 2 | 'draw') {
  s.results.push(w === 1 ? 'win' : w === 2 ? 'loss' : 'draw');
  s.round++;
  if (s.round >= CR_ROUNDS) s.over = true;
}
/** Player places at a cell; the computer answers. Returns false for an illegal move. Call startRound after a round ends. */
export function place(s: CrState, i: number): boolean {
  if (s.over || !Number.isInteger(i) || i < 0 || i > 8 || s.board[i]) return false;
  s.board[i] = 1;
  let w = winnerOf(s.board);
  if (!w) { s.board[computerMove(s.board, s.level, s.rng)] = 2; w = winnerOf(s.board); }
  if (w) endRound(s, w);
  return true;
}
export const roundOver = (s: CrState) => !!winnerOf(s.board);
const PTS: Record<Level, { win: number; draw: number }> = { easy: { win: 100, draw: 30 }, medium: { win: 250, draw: 80 }, hard: { win: 600, draw: 200 } };
export const crScore = (s: CrState) => s.results.reduce((a, r) => a + (r === 'win' ? PTS[s.level].win : r === 'draw' ? PTS[s.level].draw : 0), 0);

export interface CrReplay { level: Level; rounds: number[][] }
export function replayCross(seed: number, r: CrReplay) {
  if (!r || !(r.level in PTS) || !Array.isArray(r.rounds) || r.rounds.length !== CR_ROUNDS) return { valid: false as const, reason: 'malformed replay', score: 0, wins: 0 };
  const s = createMatch(seed, r.level);
  for (const moves of r.rounds) {
    startRound(s);
    const roundAt = s.round;
    if (!Array.isArray(moves) || moves.length > 5) return { valid: false as const, reason: 'malformed round', score: 0, wins: 0 };
    for (const m of moves) if (s.round !== roundAt || !place(s, m)) return { valid: false as const, reason: 'illegal move', score: 0, wins: 0 };
    if (s.round === roundAt) return { valid: false as const, reason: 'round not finished', score: 0, wins: 0 };
  }
  const wins = s.results.filter((x) => x === 'win').length;
  return { valid: true as const, score: crScore(s), wins, draws: s.results.filter((x) => x === 'draw').length, minDurationMs: r.rounds.flat().length * 300 };
}
