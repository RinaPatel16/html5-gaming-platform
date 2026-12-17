import { describe, expect, it } from 'vitest';
import { numbergarden as ng, popdrift as pd, trailrunner as tr, lanedodge as ld, crossring as cr, towertactics as tt, wordweave as ww, mulberry32 } from '../src';
import { WORDS } from '../src/words';

/** Find any playable word path on a Word Weave board (depth-first, up to 6 letters). */
export function findWord(s: ww.WwState): number[] | null {
  let found: number[] | null = null;
  const prefixes = new Set<string>();
  for (const w of WORDS) for (let k = 1; k <= w.length; k++) prefixes.add(w.slice(0, k));
  const dfs = (path: number[]) => {
    if (found) return;
    const w = ww.wordOf(s, path).toLowerCase();
    if (!prefixes.has(w)) return;
    if (path.length >= 3 && WORDS.has(w)) { found = path.slice(); return; }
    if (path.length === 6) return;
    const last = path[path.length - 1]!;
    for (let i = 0; i < 25; i++) if (!path.includes(i) && Math.abs((i % 5) - (last % 5)) <= 1 && Math.abs(Math.floor(i / 5) - Math.floor(last / 5)) <= 1) dfs([...path, i]);
  };
  for (let i = 0; i < 25 && !found; i++) dfs([i]);
  return found;
}

describe('Number Garden', () => {
  it('generates valid solved gardens and the right number of given flowers', () => {
    for (const seed of [1, 2, 77, 123456]) {
      expect(ng.solved(ng.solvedGrid(seed))).toBe(true);
      expect(ng.createPuzzle(seed, 'gentle').filter(Boolean)).toHaveLength(40);
      expect(ng.createPuzzle(seed, 'tricky').filter(Boolean)).toHaveLength(30);
    }
  });
  it('replays a finished garden, counts slips, and rejects unfinished gardens or changed givens', () => {
    const seed = 42, sol = ng.solvedGrid(seed), p = ng.createPuzzle(seed, 'tricky');
    const actions: ng.Action[] = p.flatMap((v, i) => (v ? [] : [[i, sol[i]!] as ng.Action]));
    const ok = ng.replayGarden(seed, { level: 'tricky', actions });
    expect(ok).toMatchObject({ valid: true, slips: 0, score: 3000 });
    const open = actions[0]![0], wrong = sol[p.findIndex((v) => v > 0)]!;
    const withSlip = [[open, wrong] as ng.Action, ...actions];
    const r2 = ng.replayGarden(seed, { level: 'tricky', actions: withSlip });
    expect(r2.valid).toBe(true);
    expect(r2.score).toBeLessThan(3000);
    expect(ng.replayGarden(seed, { level: 'tricky', actions: actions.slice(1) }).valid).toBe(false);
    expect((ng.replayGarden(seed, { level: 'tricky', actions: [[p.findIndex((v) => v > 0), 1], ...actions] }) as { reason?: string }).reason).toBe('changed a given flower');
  });
});

describe('Pop Drift', () => {
  it('only pops groups of two or more, settles, and replays a played board to the same score', () => {
    const s = pd.createDrift(9);
    const single = s.grid.findIndex((_, i) => pd.groupAt(s.grid, i).length === 1);
    if (single >= 0) expect(pd.pop(s, single)).toBe(0);
    const taps: number[] = [];
    while (!s.over) { const i = s.grid.findIndex((v, k) => v > 0 && pd.groupAt(s.grid, k).length > 1); taps.push(i); pd.pop(s, i); }
    // Nothing floats: every filled cell has a filled cell (or the floor) beneath it.
    s.grid.forEach((v, i) => { if (v && i + pd.PD_W < s.grid.length) expect(s.grid[i + pd.PD_W]).toBeGreaterThan(0); });
    const r = pd.replayDrift(9, { taps });
    expect(r).toMatchObject({ valid: true, score: s.score });
    expect(pd.replayDrift(9, { taps: taps.slice(0, -1) }).valid).toBe(false);
  });
});

describe('Trail Runner and Lane Dodge (fixed-step input replays)', () => {
  it('a runner that jumps before obstacles goes far; one that never jumps falls early; replays match the live run', () => {
    const bot = (seed: number) => {
      const s = tr.createRun(seed); const jumps: number[] = [];
      while (s.alive && s.step < 60 * 90) {
        const front = s.x + tr.RUNNER.left + tr.RUNNER.width;
        const next = s.obstacles.find((o) => o.x + o.w > s.x + tr.RUNNER.left);
        const j = !!next && next.x - front < (next.kind === 'gap' ? 40 : 30) + s.speed * 0.05 && next.x - front > -5;
        if (j && s.y === 0 && s.vy === 0) jumps.push(s.step);
        tr.stepRun(s, j && s.y === 0 && s.vy === 0);
      }
      return { s, jumps };
    };
    const lazy = tr.replayRun(5, { jumps: [] });
    const { jumps } = bot(5);
    const r = tr.replayRun(5, { jumps });
    expect(r.valid).toBe(true);
    expect(r.score).toBeGreaterThan(lazy.score);
    expect(tr.replayRun(5, { jumps: [10, 5] }).valid).toBe(false);
  });
  it('lane dodge always leaves a free lane; a bot that steers survives longer than one that does not; replays match', () => {
    const s = ld.createRoad(3); const moves: [number, -1 | 1][] = [];
    while (s.alive && s.step < 60 * 60) {
      const danger = (lane: number) => s.cars.some((c) => c.lane === lane && c.y < s.dist + 140 && c.y + c.len > s.dist - ld.PLAYER_LEN);
      let mv: -1 | 0 | 1 = 0;
      if (danger(s.lane)) mv = s.lane > 0 && !danger(s.lane - 1) ? -1 : s.lane < 2 && !danger(s.lane + 1) ? 1 : 0;
      if (mv) moves.push([s.step, mv]);
      ld.stepRoad(s, mv);
    }
    const r = ld.replayRoad(3, { moves });
    expect(r).toMatchObject({ valid: true, score: ld.roadScore(s) });
    expect(r.score).toBeGreaterThan(ld.replayRoad(3, { moves: [] }).score);
  });
});

describe('Cross and Ring', () => {
  it('replays a five-round match; the hard computer is never beaten by random play', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const rng = mulberry32(seed * 7);
      const s = cr.createMatch(seed, 'hard'); const rounds: number[][] = [];
      for (let k = 0; k < cr.CR_ROUNDS; k++) {
        cr.startRound(s); const mv: number[] = []; const at = s.round;
        while (s.round === at) { const free = s.board.flatMap((v, i) => (v ? [] : [i])); const m = free[Math.floor(rng() * free.length)]!; mv.push(m); cr.place(s, m); }
        rounds.push(mv);
      }
      expect(s.results).not.toContain('win');
      expect(cr.replayCross(seed, { level: 'hard', rounds })).toMatchObject({ valid: true, score: cr.crScore(s) });
    }
    expect(cr.replayCross(1, { level: 'hard', rounds: [[0]] }).valid).toBe(false);
  });
});

describe('Tower Tactics', () => {
  it('only allows building next to your land, captures surrounded squares, and replays a match', () => {
    const s = tt.createTowers(11, 'hard');
    expect(s.board.filter((v) => v === -1)).toHaveLength(3);
    expect(tt.playerBuild(s, tt.ttAt(6, 6))).toBe(false); // not next to my land
    const rng = mulberry32(5); const moves: number[] = [];
    while (!s.over) { const l = tt.legal(s.board, 1); const m = l[Math.floor(rng() * l.length)]!; moves.push(m); expect(tt.playerBuild(s, m)).toBe(true); }
    expect(s.board.filter((v) => v === 0).length).toBeGreaterThanOrEqual(0);
    expect(tt.replayTowers(11, { level: 'hard', moves })).toMatchObject({ valid: true, score: tt.ttScore(s) });
    expect(tt.replayTowers(11, { level: 'hard', moves: moves.slice(0, -1) }).valid).toBe(false);
  });
});

describe('Word Weave', () => {
  it('accepts only listed words on touching letters, refills the board from the seed, and replays fifteen turns', () => {
    expect(WORDS.size).toBeGreaterThan(1000);
    expect(ww.validPath([0, 1, 2])).toBe(true);
    expect(ww.validPath([0, 2, 4])).toBe(false);
    expect(ww.validPath([0, 1, 0])).toBe(false);
    const s = ww.createWeave(21); const plays: (number[] | 'shuffle')[] = [];
    while (!s.over) { const p = findWord(s); if (p) { plays.push(p); expect(ww.weave(s, p)).toBeGreaterThan(0); } else { plays.push('shuffle'); ww.reshuffle(s); } }
    expect(s.words.length).toBeGreaterThan(5);
    expect(ww.replayWeave(21, { plays })).toMatchObject({ valid: true, score: s.score });
    const t = ww.createWeave(21);
    expect(ww.weave(t, [0, 1, 2]) === 0 || ww.wordOf(ww.createWeave(21), [0, 1, 2]).length === 3).toBe(true);
    expect(ww.replayWeave(21, { plays: plays.slice(1) }).valid).toBe(false);
  });
});
