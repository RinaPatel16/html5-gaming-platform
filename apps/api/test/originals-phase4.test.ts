import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { numbergarden as ng, popdrift as pd, trailrunner as tr, lanedodge as ld, crossring as cr, towertactics as tt, wordweave as ww, mulberry32 } from '@h5/games-core';
import { setup, guest, auth, age } from './helpers';

let pool: pg.Pool;
let app: Express;
beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { await pool.end(); });
const H = { 'x-h5-client': 'web' };

/** Deterministic bots that produce genuine replays for each STU-014 original. */
const bots: Record<string, (seed: number) => { score: number; replay: unknown; minDurationMs?: number }> = {
  'number-garden'(seed) {
    const sol = ng.solvedGrid(seed), p = ng.createPuzzle(seed, 'gentle');
    const replay = { level: 'gentle' as const, actions: p.flatMap((v, i) => (v ? [] : [[i, sol[i]!] as ng.Action])) };
    return { ...ng.replayGarden(seed, replay), replay };
  },
  'pop-drift'(seed) {
    const s = pd.createDrift(seed); const taps: number[] = [];
    while (!s.over) { const i = s.grid.findIndex((v, k) => v > 0 && pd.groupAt(s.grid, k).length > 1); taps.push(i); pd.pop(s, i); }
    return { ...pd.replayDrift(seed, { taps }), replay: { taps } };
  },
  'trail-runner'(seed) {
    const s = tr.createRun(seed); const jumps: number[] = [];
    while (s.alive && s.step < 60 * 60) {
      const front = s.x + tr.RUNNER.left + tr.RUNNER.width;
      const next = s.obstacles.find((o) => o.x + o.w > s.x + tr.RUNNER.left);
      const j = !!next && next.x - front < (next.kind === 'gap' ? 40 : 30) + s.speed * 0.05 && next.x - front > -5 && s.y === 0 && s.vy === 0;
      if (j) jumps.push(s.step);
      tr.stepRun(s, j);
    }
    return { ...tr.replayRun(seed, { jumps }), replay: { jumps } };
  },
  'lane-dodge'(seed) {
    const s = ld.createRoad(seed); const moves: [number, -1 | 1][] = [];
    while (s.alive && s.step < 60 * 40) {
      const danger = (lane: number) => s.cars.some((c) => c.lane === lane && c.y < s.dist + 140 && c.y + c.len > s.dist - ld.PLAYER_LEN);
      let mv: -1 | 0 | 1 = 0;
      if (danger(s.lane)) mv = s.lane > 0 && !danger(s.lane - 1) ? -1 : s.lane < 2 && !danger(s.lane + 1) ? 1 : 0;
      if (mv) moves.push([s.step, mv]);
      ld.stepRoad(s, mv);
    }
    return { ...ld.replayRoad(seed, { moves }), replay: { moves } };
  },
  'cross-and-ring'(seed) {
    const rng = mulberry32(seed); const s = cr.createMatch(seed, 'easy'); const rounds: number[][] = [];
    for (let k = 0; k < cr.CR_ROUNDS; k++) {
      cr.startRound(s); const mv: number[] = []; const at = s.round;
      while (s.round === at) { const free = s.board.flatMap((v, i) => (v ? [] : [i])); const m = free[Math.floor(rng() * free.length)]!; mv.push(m); cr.place(s, m); }
      rounds.push(mv);
    }
    const replay = { level: 'easy' as const, rounds };
    return { ...cr.replayCross(seed, replay), replay };
  },
  'tower-tactics'(seed) {
    const s = tt.createTowers(seed, 'easy'); const rng = mulberry32(seed); const moves: number[] = [];
    while (!s.over) { const l = tt.legal(s.board, 1); const m = l[Math.floor(rng() * l.length)]!; moves.push(m); tt.playerBuild(s, m); }
    const replay = { level: 'easy' as const, moves };
    return { ...tt.replayTowers(seed, replay), replay };
  },
  'word-weave'(seed) {
    const prefixes = new Set<string>();
    for (const w of ww.WORDS) for (let k = 1; k <= w.length; k++) prefixes.add(w.slice(0, k));
    const s = ww.createWeave(seed); const plays: (number[] | 'shuffle')[] = [];
    const find = (): number[] | null => {
      let found: number[] | null = null;
      const dfs = (path: number[]) => {
        if (found) return;
        const w = ww.wordOf(s, path).toLowerCase();
        if (!prefixes.has(w)) return;
        if (path.length >= 3 && ww.WORDS.has(w)) { found = path.slice(); return; }
        if (path.length === 6) return;
        const last = path[path.length - 1]!;
        for (let i = 0; i < 25; i++) if (!path.includes(i) && Math.abs((i % 5) - (last % 5)) <= 1 && Math.abs(Math.floor(i / 5) - Math.floor(last / 5)) <= 1) dfs([...path, i]);
      };
      for (let i = 0; i < 25 && !found; i++) dfs([i]);
      return found;
    };
    while (!s.over) { const p = find(); if (p) { plays.push(p); ww.weave(s, p); } else { plays.push('shuffle'); ww.reshuffle(s); } }
    return { ...ww.replayWeave(seed, { plays }), replay: { plays } };
  },
};

async function play(token: string, slug: string, tamper = 0) {
  const start = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: slug }).expect(201);
  const run = bots[slug]!(start.body.seed);
  await age(pool, start.body.sessionId, (run.minDurationMs ?? 0) + 500);
  const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set(H).set(auth(token))
    .send({ score: run.score + tamper, durationMs: (run.minDurationMs ?? 0) + 500, replay: run.replay }).expect(200);
  return { run, fin: fin.body };
}

describe('STU-014: seven more originals, each verified by server replay', () => {
  for (const slug of Object.keys(bots)) {
    it(`${slug}: a genuine replay is verified and ranked; a changed score is rejected`, async () => {
      const g = await guest(app);
      const detail = await request(app).get(`/api/v1/games/${slug}`).expect(200);
      expect(detail.body.entryUrl).toBe(`http://localhost:4100/${slug}/index.html`);
      expect(detail.body.achievements.length).toBeGreaterThan(0);
      const { run, fin } = await play(g.token, slug);
      expect(fin).toMatchObject({ status: 'finished', integrity: 'verified', score: run.score });
      const bad = await play(g.token, slug, 7);
      expect(bad.fin.status).toBe('rejected');
    });
  }

  it('variant games rank by the level in the replay', async () => {
    const g = await guest(app);
    await play(g.token, 'cross-and-ring');
    const easy = await request(app).get('/api/v1/leaderboards/cross-and-ring?period=weekly&variant=easy').set(auth(g.token)).expect(200);
    expect(easy.body.me?.integrity).toBe('verified');
  });

  it('PLY-028: a level deep-link start is only accepted in practice mode', async () => {
    const g = await guest(app);
    const ranked = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'prism-breaker' }).expect(201);
    await age(pool, ranked.body.sessionId, 5000);
    const r1 = await request(app).post(`/api/v1/game-sessions/${ranked.body.sessionId}/finish`).set(H).set(auth(g.token))
      .send({ score: 0, durationMs: 5000, replay: { levelsCleared: 0, startLevel: 3 } }).expect(200);
    expect(r1.body.status).toBe('rejected');
    const practice = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'prism-breaker', mode: 'practice' }).expect(201);
    await age(pool, practice.body.sessionId, 5000);
    const r2 = await request(app).post(`/api/v1/game-sessions/${practice.body.sessionId}/finish`).set(H).set(auth(g.token))
      .send({ score: 0, durationMs: 5000, replay: { levelsCleared: 0, startLevel: 3 } }).expect(200);
    expect(r2.body, JSON.stringify(r2.body)).toMatchObject({ status: 'finished' });
  });
});
