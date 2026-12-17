import { stackfour } from '@h5/games-core';

/** A two-player game the server can referee (SOC-002). Seat 0 and seat 1; the server replays every move. */
export interface RoomEngine {
  /** Replays moves from the start. Returns the seat to move next and the result, or null if a move is illegal. */
  replay(moves: number[], firstSeat: number): { turn: number; winner: number | null } | null;
}

const stackFour: RoomEngine = {
  replay(moves, firstSeat) {
    const s = stackfour.createStack(0, 'easy');
    for (const m of moves) if (!stackfour.drop(s, m)) return null;
    // stackfour numbers discs 1 and 2 in turn order; map them back to seats.
    const seatOf = (disc: 1 | 2) => (disc === 1 ? firstSeat : 1 - firstSeat);
    const winner = s.winner === 0 ? null : s.winner === 'draw' ? -1 : seatOf(s.winner);
    return { turn: seatOf(s.turn), winner };
  },
};

export const ROOM_ENGINES: Record<string, RoomEngine> = { 'stack-four': stackFour };
