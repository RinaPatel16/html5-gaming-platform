/**
 * Stack Four — original drop-and-connect strategy game against a computer opponent.
 * Players drop discs into a 7×6 frame; four in a line wins. The opponent is deterministic
 * (minimax with a seeded tie-break), so the server can replay the whole match from the player's columns.
 */
import { mulberry32 } from './rng';

export const COLS = 7, ROWS = 6;
export type Level = 'easy' | 'hard';
export const DEPTH: Record<Level, number> = { easy: 2, hard: 5 };
export type Cell = 0 | 1 | 2; // 1 = player, 2 = computer

export interface StackState { board: Cell[]; turn: 1 | 2; winner: 0 | 1 | 2 | 'draw'; moves: number; playerMoves: number; level: Level; seed: number; line: number[] }

export function createStack(seed: number, level: Level): StackState {
  return { board: Array(COLS * ROWS).fill(0), turn: 1, winner: 0, moves: 0, playerMoves: 0, level, seed, line: [] };
}

const at = (c: number, r: number) => r * COLS + c;
export function dropRow(board: Cell[], col: number): number {
  for (let r = ROWS - 1; r >= 0; r--) if (board[at(col, r)] === 0) return r;
  return -1;
}

const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
function winLine(board: Cell[], c: number, r: number): number[] {
  const who = board[at(c, r)];
  for (const [dx, dy] of DIRS) {
    const line = [at(c, r)];
    for (const sgn of [1, -1]) {
      let x = c + dx * sgn, y = r + dy * sgn;
      while (x >= 0 && x < COLS && y >= 0 && y < ROWS && board[at(x, y)] === who) { line.push(at(x, y)); x += dx * sgn; y += dy * sgn; }
    }
    if (line.length >= 4) return line;
  }
  return [];
}

/** Drop a disc for whoever's turn it is. Returns false if the column is full or the game is over. */
export function drop(s: StackState, col: number): boolean {
  if (s.winner || !Number.isInteger(col) || col < 0 || col >= COLS) return false;
  const r = dropRow(s.board, col);
  if (r < 0) return false;
  s.board[at(col, r)] = s.turn;
  s.moves++;
  if (s.turn === 1) s.playerMoves++;
  const line = winLine(s.board, col, r);
  if (line.length) { s.winner = s.turn; s.line = line; }
  else if (s.moves === COLS * ROWS) s.winner = 'draw';
  s.turn = s.turn === 1 ? 2 : 1;
  return true;
}

function scoreWindow(w: Cell[], me: Cell): number {
  const opp = me === 1 ? 2 : 1;
  const mine = w.filter((x) => x === me).length, theirs = w.filter((x) => x === opp).length, empty = 4 - mine - theirs;
  if (mine === 4) return 1000;
  if (mine === 3 && empty === 1) return 6;
  if (mine === 2 && empty === 2) return 2;
  if (theirs === 3 && empty === 1) return -5;
  return 0;
}

function evaluate(board: Cell[], me: Cell): number {
  let total = 0;
  for (let r = 0; r < ROWS; r++) if (board[at(3, r)] === me) total += 3;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) for (const [dx, dy] of DIRS) {
    const ex = c + dx * 3, ey = r + dy * 3;
    if (ex < 0 || ex >= COLS || ey < 0 || ey >= ROWS) continue;
    total += scoreWindow([0, 1, 2, 3].map((k) => board[at(c + dx * k, r + dy * k)]!), me);
  }
  return total;
}

const ORDER = [3, 2, 4, 1, 5, 0, 6];
function minimax(board: Cell[], depth: number, alpha: number, beta: number, maximising: boolean, lastCol: number, lastRow: number): number {
  if (lastCol >= 0 && winLine(board, lastCol, lastRow).length) return maximising ? -100000 - depth : 100000 + depth;
  if (board.every((x) => x !== 0)) return 0;
  if (depth === 0) return evaluate(board, 2) - evaluate(board, 1);
  const who: Cell = maximising ? 2 : 1;
  let best = maximising ? -Infinity : Infinity;
  for (const c of ORDER) {
    const r = dropRow(board, c);
    if (r < 0) continue;
    board[at(c, r)] = who;
    const v = minimax(board, depth - 1, alpha, beta, !maximising, c, r);
    board[at(c, r)] = 0;
    if (maximising) { best = Math.max(best, v); alpha = Math.max(alpha, v); } else { best = Math.min(best, v); beta = Math.min(beta, v); }
    if (beta <= alpha) break;
  }
  return best;
}

/** The computer's column. Equal moves are broken by a seeded RNG so each match feels different but replays exactly. */
export function computerMove(s: StackState): number {
  const rng = mulberry32((s.seed ^ (s.moves * 2654435761)) >>> 0);
  let bestScore = -Infinity;
  let options: number[] = [];
  for (const c of ORDER) {
    const r = dropRow(s.board, c);
    if (r < 0) continue;
    s.board[at(c, r)] = 2;
    const v = minimax(s.board, DEPTH[s.level] - 1, -Infinity, Infinity, false, c, r);
    s.board[at(c, r)] = 0;
    if (v > bestScore) { bestScore = v; options = [c]; } else if (v === bestScore) options.push(c);
  }
  // Easy mode sometimes picks any legal column so beginners can win.
  if (s.level === 'easy' && rng() < 0.3) options = ORDER.filter((c) => dropRow(s.board, c) >= 0);
  return options[Math.floor(rng() * options.length)] ?? -1;
}

/** Score: a win is worth more when it takes fewer moves and on Hard; a draw scores a little. */
export function stackScore(s: StackState): number {
  if (s.winner === 1) return (s.level === 'hard' ? 2000 : 800) + Math.max(0, 22 - s.playerMoves) * (s.level === 'hard' ? 60 : 25);
  if (s.winner === 'draw') return s.level === 'hard' ? 400 : 150;
  return 0;
}

export interface StackReplay { level: Level; cols: number[] }

export function replayStack(seed: number, r: StackReplay) {
  if (!r || !(r.level in DEPTH) || !Array.isArray(r.cols) || r.cols.length > 21) return { valid: false as const, reason: 'malformed replay', score: 0, winner: 0 as const, playerMoves: 0 };
  const s = createStack(seed, r.level);
  for (const c of r.cols) {
    if (s.winner || !drop(s, c)) return { valid: false as const, reason: 'illegal move', score: 0, winner: s.winner, playerMoves: s.playerMoves };
    if (!s.winner) drop(s, computerMove(s));
  }
  if (!s.winner) return { valid: false as const, reason: 'match not finished', score: 0, winner: s.winner, playerMoves: s.playerMoves };
  return { valid: true as const, score: stackScore(s), winner: s.winner, playerMoves: s.playerMoves, minDurationMs: s.playerMoves * 400 };
}
