import { describe, expect, it } from 'vitest';
import { createField, createMeadow, openPatch, meadowScore, neighbours, MEADOW, THISTLE } from '../src/minemeadow';
import { createOrchard, slide, replayOrchard, canMove, type Move } from '../src/orchard';
import { createStack, drop, computerMove, replayStack, stackScore, dropRow } from '../src/stackfour';

describe('Mine Meadow', () => {
  it('places the right number of thistles and never near the first patch', () => {
    for (const seed of [1, 2, 3, 99]) {
      const f = createField(seed, 'small', 40);
      expect(f.filter((v) => v === THISTLE)).toHaveLength(MEADOW.small.thistles);
      for (const i of [40, ...neighbours(40, 9, 9)]) expect(f[i]).not.toBe(THISTLE);
      // every number counts its thistle neighbours
      f.forEach((v, i) => { if (v !== THISTLE) expect(v).toBe(neighbours(i, 9, 9).filter((n) => f[n] === THISTLE).length); });
    }
  });
  it('flood-opens zero patches, wins when every safe patch is open, and scores the win', () => {
    const s = createMeadow('small');
    const first = openPatch(s, 7, 40)!;
    expect(first.length).toBeGreaterThan(1); // the first patch is a 0 so it opens its area
    const f = s.field!;
    for (let i = 0; i < f.length; i++) if (f[i] !== THISTLE && !s.open[i]) openPatch(s, 7, i);
    expect(s.won).toBe(true);
    expect(meadowScore(s, 100)).toBe(71 * 10 + 500 + (600 - 100) * 2);
    expect(openPatch(s, 7, 0)).toBeNull();
  });
  it('opening a thistle ends the round with no bonus', () => {
    const s = createMeadow('small');
    openPatch(s, 7, 40);
    const t = s.field!.indexOf(THISTLE);
    openPatch(s, 7, t);
    expect(s.lost).toBe(true);
    expect(meadowScore(s, 10)).toBe(s.open.filter((o, i) => o && s.field![i] !== THISTLE).length * 10);
  });
});

describe('Orchard Merge', () => {
  it('merges equal neighbours once per move and scores by level', () => {
    const s = createOrchard(5);
    s.grid = Array(25).fill(0);
    s.grid[0] = 1; s.grid[1] = 1; s.grid[2] = 1; s.grid[3] = 1;
    s.score = 0;
    expect(slide(s, 'L')).toBe(true);
    expect(s.grid.slice(0, 4).filter((v) => v === 2)).toHaveLength(2);
    expect(s.score).toBe(2 * (2 * 2 * 5));
  });
  it('a move that changes nothing is refused', () => {
    const s = createOrchard(5);
    s.grid = Array(25).fill(0); s.grid[0] = 3;
    expect(slide(s, 'L')).toBe(false);
    expect(slide(s, 'U')).toBe(false);
  });
  it('replays deterministically and rejects impossible moves', () => {
    const s = createOrchard(1234);
    const moves: Move[] = [];
    const order: Move[] = ['L', 'D', 'R', 'D'];
    for (let k = 0; k < 400 && !s.over; k++) {
      const m = order.find((x) => { const t = { ...s, grid: s.grid.slice(), rng: () => 0 }; return slide(t, x); });
      if (!m) break;
      slide(s, m); moves.push(m);
    }
    const r = replayOrchard(1234, { moves });
    expect(r).toMatchObject({ valid: true, score: s.score, best: s.best });
    expect(replayOrchard(1234, { moves: [...moves, 'X' as Move] }).valid).toBe(false);
    expect(canMove(s) || s.over).toBe(true);
  });
});

describe('Stack Four', () => {
  it('detects a vertical win and scores it', () => {
    const s = createStack(1, 'easy');
    for (let k = 0; k < 3; k++) { drop(s, 0); drop(s, 6); }
    drop(s, 0);
    expect(s.winner).toBe(1);
    expect(s.line).toHaveLength(4);
    expect(stackScore(s)).toBe(800 + (22 - 4) * 25);
  });
  it('the computer blocks an open three and takes a win', () => {
    const s = createStack(3, 'hard');
    drop(s, 0); drop(s, 6); drop(s, 1); drop(s, 6); drop(s, 2); // player has 0,1,2 on the bottom row; computer to move
    expect(computerMove(s)).toBe(3);
    const w = createStack(3, 'hard');
    drop(w, 0); drop(w, 6); drop(w, 1); drop(w, 6); drop(w, 0); drop(w, 6); drop(w, 5); // computer has three in column 6
    expect(computerMove(w)).toBe(6);
  });
  it('a full match replays exactly from the player columns', () => {
    const s = createStack(77, 'easy');
    const cols: number[] = [];
    while (!s.winner) {
      const c = [3, 2, 4, 1, 5, 0, 6].find((x) => dropRow(s.board, x) >= 0)!;
      drop(s, c); cols.push(c);
      if (!s.winner) drop(s, computerMove(s));
    }
    const r = replayStack(77, { level: 'easy', cols });
    expect(r).toMatchObject({ valid: true, score: stackScore(s), winner: s.winner });
    expect(replayStack(77, { level: 'easy', cols: cols.slice(0, -1) }).valid).toBe(false);
    expect(replayStack(77, { level: 'easy', cols: [...cols, 3] }).valid).toBe(false); // moves after the end
  });
});
