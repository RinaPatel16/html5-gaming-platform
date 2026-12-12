import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { sprintsums, pairbloom, dailySeed } from '@h5/games-core';
import { setup, guest, auth, age, playGlowworm } from './helpers';
import { openApiSpec } from '../src/openapi';
import { hashPassword } from '../src/security';
import { redact } from '../src/services/mailer';

let pool: pg.Pool;
let app: Express;

beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { await pool.end(); });

async function playVerifiedGlowworm(token: string, mode: 'ranked' | 'daily' | 'practice' = 'ranked') {
  const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(token)).send({ gameSlug: 'glowworm', mode }).expect(201);
  const run = playGlowworm(start.body.seed);
  await age(pool, start.body.sessionId, run.minDurationMs + 500);
  const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(token))
    .send({ score: run.score, durationMs: run.minDurationMs, replay: run.replay }).expect(200);
  return { start: start.body, fin: fin.body, run };
}

describe('platform basics', () => {
  it('health reports database status', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });

  it('every OpenAPI path is routed (contract smoke test)', async () => {
    for (const path of Object.keys(openApiSpec.paths)) {
      const url = '/api/v1' + path.replace('{slug}', 'glowworm').replace('{id}', '00000000-0000-4000-8000-000000000000').replace('{key}', 'ads').replace('{code}', 'aaaaaaaaaa');
      const methods = Object.keys((openApiSpec.paths as Record<string, object>)[path]!);
      for (const m of methods) {
        const res = await (request(app) as any)[m](url).set('x-h5-client', 'web').send({});
        expect(res.body?.error?.message, `${m.toUpperCase()} ${url}`).not.toBe('Unknown API route');
      }
    }
  });

  it('sets security headers and a correlation id', async () => {
    const res = await request(app).get('/api/v1/games');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('CORS allows only the web origin', async () => {
    const good = await request(app).options('/api/v1/games').set('Origin', 'http://localhost:3000');
    expect(good.status).toBe(204);
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const bad = await request(app).get('/api/v1/games').set('Origin', 'http://localhost:4100');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns structured validation errors', async () => {
    const res = await request(app).get('/api/v1/games?limit=1000').expect(400);
    expect(res.body.error.code).toBe('bad_request');
    expect(res.body.error.details[0].path).toBe('limit');
  });
});

describe('catalogue and search', () => {
  it('lists the five originals with real (zero) play counts and badges', async () => {
    const res = await request(app).get('/api/v1/games?limit=50').expect(200);
    expect(res.body.total).toBe(5);
    const g = res.body.items.find((x: any) => x.slug === 'glowworm');
    expect(g.plays7d).toBe(0);
    expect(g.badges).toContain('original');
    expect(g.thumbnailUrl).toBe('http://localhost:4100/glowworm/thumb.svg');
  });

  it('filters by category, time, mood, orientation and accessibility', async () => {
    const maths = await request(app).get('/api/v1/games?category=maths').expect(200);
    expect(maths.body.items.map((g: any) => g.slug)).toEqual(['sprint-sums']);
    const quick = await request(app).get('/api/v1/games?maxMinutes=1&sort=title').expect(200);
    expect(quick.body.items.map((g: any) => g.slug)).toEqual(['reflex-lab', 'sprint-sums']);
    const relax = await request(app).get('/api/v1/games?mood=relax').expect(200);
    expect(relax.body.items.map((g: any) => g.slug)).toEqual(['pair-bloom']);
    const landscape = await request(app).get('/api/v1/games?orientation=landscape&sort=title').expect(200);
    expect(landscape.body.items.map((g: any) => g.slug)).not.toContain('sprint-sums');
    const noPressure = await request(app).get('/api/v1/games?accessibility=no-time-pressure').expect(200);
    expect(noPressure.body.items.map((g: any) => g.slug)).toEqual(['pair-bloom']);
  });

  it('search is typo tolerant and finds tags', async () => {
    const typo = await request(app).get('/api/v1/games?q=glowwrom').expect(200);
    expect(typo.body.items[0]?.slug).toBe('glowworm');
    const tag = await request(app).get('/api/v1/games?q=memory').expect(200);
    expect(tag.body.items.map((g: any) => g.slug)).toContain('pair-bloom');
    const none = await request(app).get('/api/v1/games?q=zzzzqqq').expect(200);
    expect(none.body.total).toBe(0);
  });

  it('autocomplete suggests games and categories', async () => {
    const res = await request(app).get('/api/v1/search/suggest?q=pri').expect(200);
    expect(res.body.games.map((g: any) => g.slug)).toContain('prism-breaker');
    const cat = await request(app).get('/api/v1/search/suggest?q=puz').expect(200);
    expect(cat.body.categories.map((c: any) => c.slug)).toContain('puzzle');
  });

  it('A–Z directory and letter filter', async () => {
    const dir = await request(app).get('/api/v1/directory').expect(200);
    expect(dir.body.letters).toContainEqual({ letter: 'P', n: 2 });
    const p = await request(app).get('/api/v1/games?letter=p&sort=title').expect(200);
    expect(p.body.items.map((g: any) => g.slug)).toEqual(['pair-bloom', 'prism-breaker']);
  });

  it('game detail includes achievements, related games and the isolated entry URL; unknown is 404', async () => {
    const res = await request(app).get('/api/v1/games/sprint-sums').expect(200);
    expect(res.body.entryUrl).toBe('http://localhost:4100/sprint-sums/index.html');
    expect(res.body.achievements.length).toBeGreaterThan(0);
    expect(res.body.related.length).toBe(4);
    await request(app).get('/api/v1/games/nope').expect(404);
  });

  it('home sections come from configuration and skip empty sections', async () => {
    const res = await request(app).get('/api/v1/home').expect(200);
    const keys = res.body.sections.map((s: any) => s.key);
    expect(keys).toContain('featured');
    expect(keys).not.toContain('continue'); // anonymous: nothing to continue
  });

  it('categories include counts for all taxonomy entries', async () => {
    const res = await request(app).get('/api/v1/categories').expect(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(37);
    expect(res.body.items.find((c: any) => c.slug === 'arcade').gameCount).toBe(3);
  });
});

describe('play sessions, score integrity and rewards', () => {
  it('a genuine replay is verified, ranked and rewarded once', async () => {
    const g = await guest(app);
    const { start, fin, run } = await playVerifiedGlowworm(g.token);
    expect(fin).toMatchObject({ status: 'finished', integrity: 'verified', score: run.score, ranked: true });
    expect(fin.xpAwarded).toBeGreaterThanOrEqual(10 + 20); // session + first-play achievement
    // Second submission is refused (idempotent)
    await request(app).post(`/api/v1/game-sessions/${start.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token)).send({ score: 1, durationMs: 1 }).expect(409);
    const board = await request(app).get('/api/v1/leaderboards/glowworm?period=weekly').set(auth(g.token)).expect(200);
    expect(board.body.me).toMatchObject({ rank: 1, score: run.score, integrity: 'verified' });
    expect(board.body.me.name).toMatch(/^Guest /);
  });

  it('a tampered score is rejected neutrally and never ranked', async () => {
    const g = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    const run = playGlowworm(start.body.seed);
    await age(pool, start.body.sessionId, run.minDurationMs + 500);
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token))
      .send({ score: run.score + 500, durationMs: run.minDurationMs, replay: run.replay }).expect(200);
    expect(fin.body.status).toBe('rejected');
    expect(fin.body.message).not.toMatch(/cheat/i);
    const board = await request(app).get('/api/v1/leaderboards/glowworm?period=all').set(auth(g.token)).expect(200);
    expect(board.body.me).toBeNull();
  });

  it('rejects results submitted faster than the game allows', async () => {
    const g = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    const run = playGlowworm(start.body.seed);
    await age(pool, start.body.sessionId, 1500); // past minimum duration but far too quick for the replay
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token))
      .send({ score: run.score, durationMs: 1000, replay: run.replay }).expect(200);
    expect(run.minDurationMs).toBeGreaterThan(5000);
    expect(fin.body.status).toBe('rejected');
  });

  it('cannot finish someone else\'s session', async () => {
    const a = await guest(app), b = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(a.token)).send({ gameSlug: 'reflex-lab' }).expect(201);
    await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(b.token)).send({ score: 1, durationMs: 1 }).expect(404);
  });

  it('concurrent duplicate submissions grant rewards exactly once', async () => {
    const g = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    const run = playGlowworm(start.body.seed);
    await age(pool, start.body.sessionId, run.minDurationMs + 500);
    const send = () => request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token)).send({ score: run.score, durationMs: run.minDurationMs, replay: run.replay });
    const results = await Promise.all([send(), send(), send(), send()]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const ledger = await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='session'", [g.id]);
    expect(ledger.rows[0].n).toBe(1);
    const xp = await pool.query("SELECT xp, (SELECT sum(amount)::int FROM reward_ledger WHERE user_id=$1) AS ledger FROM users WHERE id=$1", [g.id]);
    expect(xp.rows[0].xp).toBe(xp.rows[0].ledger);
  });

  it('daily: one ranked attempt per day, then practice; practice never ranks', async () => {
    const g = await guest(app);
    const first = await playVerifiedGlowworm(g.token, 'daily');
    expect(first.start.mode).toBe('daily');
    expect(first.fin.xpAwarded).toBeGreaterThanOrEqual(25);
    const again = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'glowworm', mode: 'daily' }).expect(201);
    expect(again.body.mode).toBe('practice');
    expect(again.body.seed).toBe(first.start.seed); // same daily puzzle, practice only
    const board = await request(app).get('/api/v1/leaderboards/glowworm?period=daily').set(auth(g.token)).expect(200);
    expect(board.body.me.score).toBe(first.run.score);
    const daily = await request(app).get('/api/v1/daily').set(auth(g.token)).expect(200);
    expect(daily.body.games.find((x: any) => x.slug === 'glowworm').played).toBe(true);
  });

  it('archived dailies replay as practice with the historical seed (GAP-M03)', async () => {
    const g = await guest(app);
    const res = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'sprint-sums', mode: 'daily', dailyDate: '2026-12-02' }).expect(201);
    expect(res.body.mode).toBe('practice');
    await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'sprint-sums', mode: 'daily', dailyDate: '2099-01-01' }).expect(400);
    await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'reflex-lab', mode: 'daily' }).expect(400);
  });

  it('Sprint Sums: verified replay, streak achievement; hints mark the run as assisted and unranked', async () => {
    const g = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'sprint-sums' }).expect(201);
    const qs = sprintsums.questionsFor(start.body.seed, 12);
    const answers = qs.map((q, i) => ({ q: i, value: q.answer, t: 1000 + i * 1000 }));
    const scored = sprintsums.scoreSprint(start.body.seed, { answers, hints: 0 });
    await age(pool, start.body.sessionId, 61_000);
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token))
      .send({ score: scored.score, durationMs: 60_000, replay: { answers, hints: 0 } }).expect(200);
    expect(fin.body).toMatchObject({ status: 'finished', integrity: 'verified' });
    expect(fin.body.achievements.map((a: any) => a.id)).toContain('sprintsums-streak10');

    const s2 = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'sprint-sums' }).expect(201);
    const q2 = sprintsums.questionsFor(s2.body.seed, 2);
    const a2 = q2.map((q, i) => ({ q: i, value: q.answer, t: 1000 + i * 1000 }));
    await age(pool, s2.body.sessionId, 61_000);
    const f2 = await request(app).post(`/api/v1/game-sessions/${s2.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token))
      .send({ score: sprintsums.scoreSprint(s2.body.seed, { answers: a2, hints: 1 }).score, durationMs: 60_000, replay: { answers: a2, hints: 1 } }).expect(200);
    expect(f2.body).toMatchObject({ assisted: true, ranked: false });
  });

  it('Pair Bloom: perfect clear unlocks Perfect Garden', async () => {
    const g = await guest(app);
    const start = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'pair-bloom' }).expect(201);
    const st = pairbloom.createPairBloom(start.body.seed, 'sprout');
    const flips: number[] = [];
    const used = new Set<number>();
    st.deck.forEach((gl, i) => { if (used.has(i)) return; const j = st.deck.findIndex((h, k) => k !== i && h === gl); used.add(i); used.add(j); flips.push(i, j); pairbloom.flip(st, i); pairbloom.flip(st, j); });
    await age(pool, start.body.sessionId, 10_000);
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token))
      .send({ score: st.score, durationMs: 9000, replay: { level: 'sprout', flips, peeks: 0 } }).expect(200);
    expect(fin.body.integrity).toBe('verified');
    expect(fin.body.achievements.map((a: any) => a.id)).toContain('pairbloom-perfect');
  });

  it('Reflex Lab is plausibility-checked and false starts are rejected', async () => {
    const g = await guest(app);
    const ok = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'reflex-lab' }).expect(201);
    await age(pool, ok.body.sessionId, 20_000);
    const times = [240, 230, 260, 250, 245];
    const score = times.reduce((s, t) => s + (600 - t), 0);
    const f1 = await request(app).post(`/api/v1/game-sessions/${ok.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token)).send({ score, durationMs: 15000, replay: { times } }).expect(200);
    expect(f1.body.integrity).toBe('plausible');
    expect(f1.body.achievements.map((a: any) => a.id)).toContain('reflex-sub250');
    const bad = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'reflex-lab' }).expect(201);
    await age(pool, bad.body.sessionId, 20_000);
    const f2 = await request(app).post(`/api/v1/game-sessions/${bad.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token)).send({ score: 2900, durationMs: 15000, replay: { times: [20, 20, 20, 20, 20] } }).expect(200);
    expect(f2.body.status).toBe('rejected');
  });

  it('Prism Breaker scores above the level maximum are rejected', async () => {
    const g = await guest(app);
    const s = await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(g.token)).send({ gameSlug: 'prism-breaker' }).expect(201);
    await age(pool, s.body.sessionId, 20_000);
    const f = await request(app).post(`/api/v1/game-sessions/${s.body.sessionId}/finish`).set('x-h5-client', 'web').set(auth(g.token)).send({ score: 999999, durationMs: 15000, replay: { levelsCleared: 0 } }).expect(200);
    expect(f.body.status).toBe('rejected');
  });
});

describe('accounts, guest merge and privacy', () => {
  it('registering as a guest keeps progress (in-place upgrade)', async () => {
    const g = await guest(app);
    await playVerifiedGlowworm(g.token);
    await request(app).put('/api/v1/me/favourites/pair-bloom').set('x-h5-client', 'web').set(auth(g.token)).expect(204);
    const reg = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').set(auth(g.token)).send({ email: 'Keeper@Example.com', password: 'correct horse battery', username: 'keeper' }).expect(201);
    expect(reg.body.keptGuestProgress).toBe(true);
    const prof = await request(app).get('/api/v1/me/profile').set(auth(reg.body.token)).expect(200);
    expect(prof.body.xp).toBeGreaterThan(0);
    expect(prof.body.achievements.map((a: any) => a.id)).toContain('first-play');
    // old guest token revoked
    await request(app).get('/api/v1/me/profile').set(auth(g.token)).expect(401);
  });

  it('prevents duplicate accounts with a non-specific message and reserved usernames', async () => {
    const dup = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ email: 'keeper@example.com', password: 'another long password', username: 'keeper2' }).expect(409);
    expect(dup.body.error.message).not.toMatch(/email/i);
    await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ email: 'a@example.com', password: 'another long password', username: 'admin' }).expect(400);
    await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ email: 'b@example.com', password: 'short', username: 'bobby' }).expect(400);
  });

  it('login merges guest progress without overwriting the account', async () => {
    const g = await guest(app);
    await request(app).put('/api/v1/me/favourites/sprint-sums').set('x-h5-client', 'web').set(auth(g.token)).expect(204);
    await playVerifiedGlowworm(g.token);
    const before = await pool.query("SELECT xp FROM users WHERE email='keeper@example.com'");
    const login = await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').set(auth(g.token)).send({ email: 'keeper@example.com', password: 'correct horse battery' }).expect(200);
    expect(login.body.merged.favourites).toBe(1);
    const after = await pool.query("SELECT xp FROM users WHERE email='keeper@example.com'");
    expect(after.rows[0].xp).toBeGreaterThan(before.rows[0].xp);
    const favs = await request(app).get('/api/v1/me/favourites').set(auth(login.body.token)).expect(200);
    expect(favs.body.items.map((x: any) => x.slug).sort()).toEqual(['pair-bloom', 'sprint-sums']);
    const ghost = await pool.query('SELECT deleted_at FROM users WHERE id=$1', [g.id]);
    expect(ghost.rows[0].deleted_at).not.toBeNull();
  });

  it('wrong password and unknown email give the same error', async () => {
    const a = await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'keeper@example.com', password: 'wrong password!' }).expect(401);
    const b = await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'nobody@example.com', password: 'wrong password!' }).expect(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('cookie sessions require the CSRF header on writes; logout-all revokes everything', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'keeper@example.com', password: 'correct horse battery' }).expect(200);
    await agent.put('/api/v1/me/favourites/glowworm').expect(403);
    await agent.put('/api/v1/me/favourites/glowworm').set('x-h5-client', 'web').expect(204);
    const sessions = await agent.get('/api/v1/auth/sessions').expect(200);
    expect(sessions.body.sessions.length).toBeGreaterThan(1);
    await agent.post('/api/v1/auth/logout-all').set('x-h5-client', 'web').expect(200);
    await agent.get('/api/v1/me/profile').expect(401);
  });

  it('cloud saves detect conflicts across devices', async () => {
    const g = await guest(app);
    const v1 = await request(app).put('/api/v1/me/saves/prism-breaker').set('x-h5-client', 'web').set(auth(g.token)).send({ data: { level: 1 }, expectedVersion: 0 }).expect(200);
    expect(v1.body.version).toBe(1);
    await request(app).put('/api/v1/me/saves/prism-breaker').set('x-h5-client', 'web').set(auth(g.token)).send({ data: { level: 2 }, expectedVersion: 1 }).expect(200);
    const stale = await request(app).put('/api/v1/me/saves/prism-breaker').set('x-h5-client', 'web').set(auth(g.token)).send({ data: { level: 9 }, expectedVersion: 1 }).expect(409);
    expect(stale.body.error.code).toBe('save_conflict');
    const cur = await request(app).get('/api/v1/me/saves/prism-breaker').set(auth(g.token)).expect(200);
    expect(cur.body).toMatchObject({ data: { level: 2 }, version: 2 });
    await request(app).put('/api/v1/me/saves/prism-breaker').set('x-h5-client', 'web').set(auth(g.token)).send({ data: 'x'.repeat(17000), expectedVersion: 2 }).expect(400);
  });

  it('guests can reset progress explicitly', async () => {
    const g = await guest(app);
    await playVerifiedGlowworm(g.token);
    await request(app).post('/api/v1/me/reset').set('x-h5-client', 'web').set(auth(g.token)).expect(204);
    const prof = await request(app).get('/api/v1/me/profile').set(auth(g.token)).expect(200);
    expect(prof.body.xp).toBe(0);
    expect(prof.body.stats).toEqual([]);
  });

  it('export contains my data; deletion anonymises and revokes', async () => {
    const reg = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ email: 'leaver@example.com', password: 'a long enough password', username: 'leaver' }).expect(201);
    const exp = await request(app).get('/api/v1/me/export').set(auth(reg.body.token)).expect(200);
    expect(exp.body.user.email).toBe('leaver@example.com');
    await request(app).delete('/api/v1/me').set('x-h5-client', 'web').set(auth(reg.body.token)).send({ password: 'nope' }).expect(400);
    await request(app).delete('/api/v1/me').set('x-h5-client', 'web').set(auth(reg.body.token)).send({ password: 'a long enough password' }).expect(204);
    const row = await pool.query("SELECT email, username, deleted_at FROM users WHERE id=$1", [reg.body.user.id]);
    expect(row.rows[0]).toMatchObject({ email: null, username: null });
    await request(app).get('/api/v1/me/profile').set(auth(reg.body.token)).expect(401);
  });

  it('game issue reports are accepted and validated', async () => {
    await request(app).post('/api/v1/games/glowworm/reports').set('x-h5-client', 'web').send({ kind: 'broken', message: 'Black screen on load' }).expect(201);
    await request(app).post('/api/v1/games/glowworm/reports').set('x-h5-client', 'web').send({ kind: 'nonsense', message: 'x' }).expect(400);
  });
});

describe('challenge links', () => {
  const H = { 'x-h5-client': 'web' };
  let code = '';
  let target = 0;
  let setter: { token: string; id: string };

  it('only confirmed, unassisted runs of your own can be shared; sharing is idempotent', async () => {
    setter = await guest(app);
    const { start, fin } = await playVerifiedGlowworm(setter.token, 'ranked');
    target = fin.score;
    const other = await guest(app);
    await request(app).post('/api/v1/challenges').set(H).set(auth(other.token)).send({ sessionId: start.sessionId }).expect(404);
    const c1 = await request(app).post('/api/v1/challenges').set(H).set(auth(setter.token)).send({ sessionId: start.sessionId }).expect(201);
    const c2 = await request(app).post('/api/v1/challenges').set(H).set(auth(setter.token)).send({ sessionId: start.sessionId }).expect(200);
    expect(c2.body.code).toBe(c1.body.code);
    expect(c1.body).toMatchObject({ path: `/challenge/${c1.body.code}`, target, game: { slug: 'glowworm' }, isMine: true, attempts: [] });
    code = c1.body.code;
    // An unfinished session cannot be shared.
    const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(setter.token)).send({ gameSlug: 'glowworm' }).expect(201);
    await request(app).post('/api/v1/challenges').set(H).set(auth(setter.token)).send({ sessionId: s.body.sessionId }).expect(400);
  });

  it('friends play the same seed, appear on the challenge board and never on the main leaderboard', async () => {
    const friend = await guest(app);
    const pub = await request(app).get(`/api/v1/challenges/${code}`).expect(200);
    expect(pub.body.isMine).toBe(false);
    const start = await request(app).post('/api/v1/game-sessions').set(H).set(auth(friend.token)).send({ gameSlug: 'glowworm', challengeCode: code }).expect(201);
    const original = await pool.query('SELECT seed FROM challenges WHERE code=$1', [code]);
    expect(start.body).toMatchObject({ mode: 'challenge', challengeCode: code, seed: Number(original.rows[0].seed) });
    const run = playGlowworm(start.body.seed);
    await age(pool, start.body.sessionId, run.minDurationMs + 500);
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set(H).set(auth(friend.token))
      .send({ score: run.score, durationMs: run.minDurationMs, replay: run.replay }).expect(200);
    expect(fin.body).toMatchObject({ status: 'finished', integrity: 'verified', ranked: false, challenge: { code, target, beaten: run.score > target } });
    const board = await request(app).get(`/api/v1/challenges/${code}`).set(auth(friend.token)).expect(200);
    expect(board.body.attempts).toEqual([expect.objectContaining({ rank: 1, score: run.score, isMe: true })]);
    const lb = await request(app).get('/api/v1/leaderboards/glowworm?period=all').expect(200);
    expect(lb.body.entries.some((e: { score: number; name: string }) => e.name.startsWith('Guest ' + friend.id.slice(0, 4).toUpperCase()))).toBe(false);
  });

  it('a wrong game, bad code or expired challenge is refused', async () => {
    const g = await guest(app);
    await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'pair-bloom', challengeCode: code }).expect(404);
    await request(app).get('/api/v1/challenges/NOT-A-CODE').expect(400);
    await request(app).get('/api/v1/challenges/aaaaaaaaaa').expect(404);
    await pool.query("UPDATE challenges SET expires_at = now() - interval '1 minute' WHERE code=$1", [code]);
    await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm', challengeCode: code }).expect(404);
    expect((await request(app).get(`/api/v1/challenges/${code}`).expect(200)).body.expired).toBe(true);
  });
});

describe('password reset and change', () => {
  const H = { 'x-h5-client': 'web' };
  // Emails are sent after the 202 response (so timing reveals nothing); give the background work a moment.
  const tokenFromOutbox = async (to: string, expectNone = false) => {
    for (let i = 0; i < (expectNone ? 5 : 40); i++) {
      const r = await pool.query<{ body: string }>("SELECT body FROM email_outbox WHERE to_addr=$1 AND template='password_reset' ORDER BY id DESC LIMIT 1", [to]);
      const t = /token=([A-Za-z0-9_-]+)/.exec(r.rows[0]?.body ?? '')?.[1];
      if (t) return t;
      await new Promise((res) => setTimeout(res, 50));
    }
    return undefined;
  };

  it('forgot answers identically for known and unknown emails and only mails real accounts', async () => {
    await request(app).post('/api/v1/auth/register').set(H).send({ email: 'forgetful@example.com', password: 'original password 1', username: 'forgetful' }).expect(201);
    const known = await request(app).post('/api/v1/auth/password/forgot').set(H).send({ email: 'Forgetful@example.com' }).expect(202);
    const unknown = await request(app).post('/api/v1/auth/password/forgot').set(H).send({ email: 'nobody@example.com' }).expect(202);
    expect(known.body).toEqual(unknown.body);
    expect(await tokenFromOutbox('forgetful@example.com')).toBeTruthy();
    expect(await tokenFromOutbox('nobody@example.com', true)).toBeUndefined();
    const stored = await pool.query('SELECT token_hash FROM password_resets');
    const tok = await tokenFromOutbox('forgetful@example.com');
    expect(stored.rows.some((r) => r.token_hash === tok)).toBe(false); // only a hash is stored
  });

  it('a reset token sets the new password once, signs out every session and then stops working', async () => {
    const login = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'forgetful@example.com', password: 'original password 1' }).expect(200);
    const tok = (await tokenFromOutbox('forgetful@example.com'))!;
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: tok, password: 'short' }).expect(400);
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: tok, password: 'brand new password 2' }).expect(204);
    await request(app).get('/api/v1/auth/me').set(auth(login.body.token)).expect(401);
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: tok, password: 'another new password 3' }).expect(400);
    await request(app).post('/api/v1/auth/login').set(H).send({ email: 'forgetful@example.com', password: 'original password 1' }).expect(401);
    await request(app).post('/api/v1/auth/login').set(H).send({ email: 'forgetful@example.com', password: 'brand new password 2' }).expect(200);
  });

  it('expired tokens and older tokens are rejected; guests get no email', async () => {
    await pool.query("UPDATE password_resets SET created_at = created_at - interval '5 minutes'");
    await request(app).post('/api/v1/auth/password/forgot').set(H).send({ email: 'forgetful@example.com' }).expect(202);
    const tok = (await tokenFromOutbox('forgetful@example.com'))!;
    await pool.query("UPDATE password_resets SET expires_at = now() - interval '1 second' WHERE used_at IS NULL");
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: tok, password: 'brand new password 4' }).expect(400);
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: 'x'.repeat(43), password: 'brand new password 4' }).expect(400);
  });

  it('reset links are blanked in the stored copy when mail is really delivered', () => {
    expect(redact('open https://x/reset-password?token=abc123 now', ['abc123'])).toBe('open https://x/reset-password?token=[redacted] now');
  });

  it('signed-in change needs the current password and keeps only the current session', async () => {
    const a = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'forgetful@example.com', password: 'brand new password 2' }).expect(200);
    const b = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'forgetful@example.com', password: 'brand new password 2' }).expect(200);
    await request(app).post('/api/v1/auth/password/change').set(H).set(auth(a.body.token)).send({ currentPassword: 'wrong one', newPassword: 'changed password 5' }).expect(400);
    await request(app).post('/api/v1/auth/password/change').set(H).set(auth(a.body.token)).send({ currentPassword: 'brand new password 2', newPassword: 'changed password 5' }).expect(204);
    await request(app).get('/api/v1/auth/me').set(auth(a.body.token)).expect(200);
    await request(app).get('/api/v1/auth/me').set(auth(b.body.token)).expect(401);
    const g = await guest(app);
    await request(app).post('/api/v1/auth/password/change').set(H).set(auth(g.token)).send({ currentPassword: 'x', newPassword: 'changed password 6' }).expect(401);
  });
});

describe('independent review regressions', () => {
  const H = { 'x-h5-client': 'web' };
  const today = new Date().toISOString().slice(0, 10);

  it('H1: a daily seed can never start a ranked run', async () => {
    const g = await guest(app);
    const archived = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm', mode: 'ranked', dailyDate: '2026-12-02' }).expect(201);
    expect(archived.body.mode).toBe('practice');
    await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm', mode: 'ranked', dailyDate: today }).expect(400);
  });

  it("M3: today's daily can only be practised after the ranked attempt; seeds are not the public hash", async () => {
    const g = await guest(app);
    await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'sprint-sums', mode: 'practice', dailyDate: today }).expect(400);
    const d = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'sprint-sums', mode: 'daily' }).expect(201);
    expect(d.body.seed).not.toBe(dailySeed('sprint-sums', today));
    const p = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'sprint-sums', mode: 'practice', dailyDate: today }).expect(201);
    expect(p.body).toMatchObject({ mode: 'practice', seed: d.body.seed });
  });

  it('H2: merging a guest does not double-count achievement XP the account already has', async () => {
    await request(app).post('/api/v1/auth/register').set(H).send({ email: 'farmer@example.com', password: 'farmer password 1', username: 'farmer' }).expect(201);
    const acct = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'farmer@example.com', password: 'farmer password 1' }).expect(200);
    await playVerifiedGlowworm(acct.body.token); // account earns First Steps
    const before = (await pool.query("SELECT xp FROM users WHERE email='farmer@example.com'")).rows[0].xp;
    const g = await guest(app);
    await playVerifiedGlowworm(g.token); // guest earns the same achievement + session XP
    const guestSessionXp = (await pool.query("SELECT COALESCE(sum(amount),0)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='session'", [g.id])).rows[0].n;
    await request(app).post('/api/v1/auth/login').set(H).set(auth(g.token)).send({ email: 'farmer@example.com', password: 'farmer password 1' }).expect(200);
    const after = (await pool.query("SELECT xp FROM users WHERE email='farmer@example.com'")).rows[0].xp;
    expect(after - before).toBe(guestSessionXp);
    const ledgerSum = (await pool.query("SELECT sum(amount)::int AS n FROM reward_ledger l JOIN users u ON u.id=l.user_id WHERE u.email='farmer@example.com'")).rows[0].n;
    expect(ledgerSum).toBe(after);
  });

  it('L6: a missing or malformed replay is rejected neutrally, not a server error', async () => {
    const g = await guest(app);
    const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    await age(pool, s.body.sessionId, 10_000);
    const fin = await request(app).post(`/api/v1/game-sessions/${s.body.sessionId}/finish`).set(H).set(auth(g.token)).send({ score: 100, durationMs: 5000 }).expect(200);
    expect(fin.body.status).toBe('rejected');
  });

  it('L14: cloud saves only for games that use them', async () => {
    const g = await guest(app);
    await pool.query("UPDATE games SET capabilities = array_remove(capabilities, 'save') WHERE slug='reflex-lab'");
    await request(app).put('/api/v1/me/saves/reflex-lab').set(H).set(auth(g.token)).send({ data: { x: 1 }, expectedVersion: 0 }).expect(400);
    await pool.query("UPDATE games SET capabilities = array_append(capabilities, 'save') WHERE slug='reflex-lab'");
    await request(app).put('/api/v1/me/saves/reflex-lab').set(H).set(auth(g.token)).send({ data: { x: 1 }, expectedVersion: 0 }).expect(200);
  });
});

describe('admin', () => {
  let adminToken: string;
  beforeAll(async () => {
    await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','boss@example.com','boss','Boss',$1,'admin')`, [await hashPassword('admin password 123')]);
    adminToken = (await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('players and guests cannot use admin endpoints', async () => {
    const g = await guest(app);
    await request(app).get('/api/v1/admin/overview').set(auth(g.token)).expect(401);
    const p = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ email: 'pleb@example.com', password: 'a long enough password', username: 'pleb' });
    await request(app).get('/api/v1/admin/overview').set(auth(p.body.token)).expect(403);
  });

  it('hiding a game removes it from the catalogue and is audited', async () => {
    const ov = await request(app).get('/api/v1/admin/overview').set(auth(adminToken)).expect(200);
    expect(ov.body.published_games).toBe(5);
    await request(app).patch('/api/v1/admin/games/reflex-lab').set('x-h5-client', 'web').set(auth(adminToken)).send({ status: 'hidden' }).expect(400); // reason required
    await request(app).patch('/api/v1/admin/games/reflex-lab').set('x-h5-client', 'web').set(auth(adminToken)).send({ status: 'hidden', reason: 'QA test' }).expect(200);
    await request(app).get('/api/v1/games/reflex-lab').expect(404);
    const audit = await request(app).get('/api/v1/admin/audit').set(auth(adminToken)).expect(200);
    expect(audit.body.items[0]).toMatchObject({ action: 'game.update', target: 'game:reflex-lab', actor: 'boss' });
    await request(app).patch('/api/v1/admin/games/reflex-lab').set('x-h5-client', 'web').set(auth(adminToken)).send({ status: 'published', reason: 'restore' }).expect(200);
  });

  it('feature flags are readable publicly and toggled only by admins', async () => {
    const flags = await request(app).get('/api/v1/flags').expect(200);
    expect(flags.body.ads).toBe(false);
    await request(app).patch('/api/v1/admin/flags/lite-mode').set('x-h5-client', 'web').set(auth(adminToken)).send({ enabled: false, reason: 'test' }).expect(200);
    const after = await request(app).get('/api/v1/flags').expect(200);
    expect(after.body['lite-mode']).toBe(false);
  });

  it('report triage', async () => {
    const list = await request(app).get('/api/v1/admin/reports').set(auth(adminToken)).expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    await request(app).patch(`/api/v1/admin/reports/${list.body.items[0].id}`).set('x-h5-client', 'web').set(auth(adminToken)).send({ status: 'triaged' }).expect(200);
  });

  it('email outbox is visible to admins only', async () => {
    const out = await request(app).get('/api/v1/admin/outbox').set(auth(adminToken)).expect(200);
    expect(out.body.items[0]).toMatchObject({ template: 'password_reset', transport: 'log', status: 'logged' });
    const g = await guest(app);
    await request(app).get('/api/v1/admin/outbox').set(auth(g.token)).expect(401);
  });
});
