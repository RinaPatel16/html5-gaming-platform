import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { sprintsums, pairbloom, dailySeed, minemeadow, orchard, stackfour } from '@h5/games-core';
import { setup, guest, auth, age, playGlowworm } from './helpers';
import { openApiSpec } from '../src/openapi';
import { createGamesApp } from '../src/gamesServer';
import { formatLog, onError } from '../src/logger';
import { createApp } from '../src/app';
import { seedCatalogue } from '../src/seed';
import { syncProvider } from '../src/providers/sync';
import { DevFixtureAdapter } from '../src/providers/devFixture';
import { fingerprint } from '../src/providers/types';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hashPassword } from '../src/security';
import { redact } from '../src/services/mailer';
import { activeQuests, featuredAchievement, grantAchievements, inQuietHours, periodBounds, DEFAULT_NOTIFICATION_PREFS } from '../src/services/engagement';
import { sendDigests } from '../src/services/digest';
import { base32Decode, base32Encode, hotp, totpStep } from '../src/services/totp';
import { ageBand } from '../src/routes/auth';
import { config } from '../src/config';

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
  it('lists the fifteen originals with real (zero) play counts and badges', async () => {
    const res = await request(app).get('/api/v1/games?limit=50').expect(200);
    expect(res.body.total).toBe(15);
    const g = res.body.items.find((x: any) => x.slug === 'glowworm');
    expect(g.plays7d).toBe(0);
    expect(g.badges).toContain('original');
    expect(g.thumbnailUrl).toBe('http://localhost:4100/glowworm/thumb.svg');
  });

  it('filters by category, time, mood, orientation and accessibility', async () => {
    const maths = await request(app).get('/api/v1/games?category=maths').expect(200);
    expect(maths.body.items.map((g: any) => g.slug).sort()).toEqual(['number-garden', 'sprint-sums']);
    const quick = await request(app).get('/api/v1/games?maxMinutes=1&sort=title').expect(200);
    expect(quick.body.items.map((g: any) => g.slug)).toEqual(['reflex-lab', 'sprint-sums']);
    const relax = await request(app).get('/api/v1/games?mood=relax').expect(200);
    expect(relax.body.items.map((g: any) => g.slug).sort()).toEqual(['cross-and-ring', 'pair-bloom', 'pop-drift']);
    const landscape = await request(app).get('/api/v1/games?orientation=landscape&sort=title').expect(200);
    expect(landscape.body.items.map((g: any) => g.slug)).not.toContain('sprint-sums');
    const noPressure = await request(app).get('/api/v1/games?accessibility=no-time-pressure').expect(200);
    expect(noPressure.body.items.map((g: any) => g.slug).sort()).toEqual(['cross-and-ring', 'number-garden', 'orchard-merge', 'pair-bloom', 'pop-drift', 'stack-four', 'tower-tactics', 'word-weave']);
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
    expect(dir.body.letters).toContainEqual({ letter: 'P', n: 3 });
    const p = await request(app).get('/api/v1/games?letter=p&sort=title').expect(200);
    expect(p.body.items.map((g: any) => g.slug)).toEqual(['pair-bloom', 'pop-drift', 'prism-breaker']);
  });

  it('game detail includes achievements, related games and the isolated entry URL; unknown is 404', async () => {
    const res = await request(app).get('/api/v1/games/sprint-sums').expect(200);
    expect(res.body.entryUrl).toBe('http://localhost:4100/sprint-sums/index.html');
    expect(res.body.achievements.length).toBeGreaterThan(0);
    expect(res.body.related.length).toBe(6); // capped at six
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
    expect(res.body.items.find((c: any) => c.slug === 'arcade').gameCount).toBe(5);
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
    const xp = await pool.query("SELECT xp, (SELECT sum(amount)::int FROM reward_ledger WHERE user_id=$1 AND kind='xp') AS ledger FROM users WHERE id=$1", [g.id]);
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
    expect(start.body).toMatchObject({ seed: 0, reveal: true });
    // The test plays as an all-knowing player by reading the server-side seed; every flip still goes through the reveal API.
    const seed = Number((await pool.query('SELECT seed FROM game_sessions WHERE id=$1', [start.body.sessionId])).rows[0].seed);
    const st = pairbloom.createPairBloom(seed, 'sprout');
    const flips: number[] = [];
    const used = new Set<number>();
    st.deck.forEach((gl, i) => { if (used.has(i)) return; const j = st.deck.findIndex((h, k) => k !== i && h === gl); used.add(i); used.add(j); flips.push(i, j); pairbloom.flip(st, i); pairbloom.flip(st, j); });
    for (const f of flips) await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/reveal`).set('x-h5-client', 'web').set(auth(g.token)).send({ variant: 'sprout', action: 'flip', index: f }).expect(200);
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
    const reg = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').set(auth(g.token)).send({ birthYear: 1990, email: 'Keeper@Example.com', password: 'correct horse battery', username: 'keeper' }).expect(201);
    expect(reg.body.keptGuestProgress).toBe(true);
    const prof = await request(app).get('/api/v1/me/profile').set(auth(reg.body.token)).expect(200);
    expect(prof.body.xp).toBeGreaterThan(0);
    expect(prof.body.achievements.map((a: any) => a.id)).toContain('first-play');
    // old guest token revoked
    await request(app).get('/api/v1/me/profile').set(auth(g.token)).expect(401);
  });

  it('prevents duplicate accounts with a non-specific message and reserved usernames', async () => {
    const dup = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ birthYear: 1990, email: 'keeper@example.com', password: 'another long password', username: 'keeper2' }).expect(409);
    expect(dup.body.error.message).not.toMatch(/email/i);
    await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ birthYear: 1990, email: 'a@example.com', password: 'another long password', username: 'admin' }).expect(400);
    await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ birthYear: 1990, email: 'b@example.com', password: 'short', username: 'bobby' }).expect(400);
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
    const reg = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ birthYear: 1990, email: 'leaver@example.com', password: 'a long enough password', username: 'leaver' }).expect(201);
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
    await request(app).post('/api/v1/auth/register').set(H).send({ birthYear: 1990, email: 'forgetful@example.com', password: 'original password 1', username: 'forgetful' }).expect(201);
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
    await request(app).post('/api/v1/auth/register').set(H).send({ birthYear: 1990, email: 'farmer@example.com', password: 'farmer password 1', username: 'farmer' }).expect(201);
    const acct = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'farmer@example.com', password: 'farmer password 1' }).expect(200);
    await playVerifiedGlowworm(acct.body.token); // account earns First Steps
    const before = (await pool.query("SELECT xp FROM users WHERE email='farmer@example.com'")).rows[0].xp;
    const g = await guest(app);
    await playVerifiedGlowworm(g.token); // guest earns the same achievement + session XP
    // Expected gain: everything the guest earned, minus achievement XP for achievements the account already has.
    const expectedGain = (await pool.query(`SELECT COALESCE(sum(l.amount),0)::int AS n FROM reward_ledger l WHERE l.user_id=$1 AND NOT (l.reason='achievement' AND EXISTS (
        SELECT 1 FROM user_achievements pa JOIN users u ON u.id=pa.user_id WHERE u.email='farmer@example.com' AND l.idempotency_key = 'ach:' || $1::text || ':' || pa.achievement_id))
        AND l.reason <> 'visit' AND l.kind='xp'
        AND NOT (l.reason='featured' AND EXISTS (SELECT 1 FROM reward_ledger f JOIN users u ON u.id=f.user_id WHERE u.email='farmer@example.com' AND f.reason='featured'))`, [g.id])).rows[0].n; // the account already has today's visit reward; the featured bonus moves only if the account lacks one
    const duplicated = (await pool.query(`SELECT COALESCE(sum(l.amount),0)::int AS n FROM reward_ledger l WHERE l.user_id=$1 AND l.reason='achievement'`, [g.id])).rows[0].n;
    expect(duplicated).toBeGreaterThan(0); // the guest did earn First Steps again
    await request(app).post('/api/v1/auth/login').set(H).set(auth(g.token)).send({ email: 'farmer@example.com', password: 'farmer password 1' }).expect(200);
    const after = (await pool.query("SELECT xp FROM users WHERE email='farmer@example.com'")).rows[0].xp;
    expect(after - before).toBe(expectedGain);
    const ledgerSum = (await pool.query("SELECT sum(amount)::int AS n FROM reward_ledger l JOIN users u ON u.id=l.user_id WHERE u.email='farmer@example.com' AND l.kind='xp'")).rows[0].n;
    expect(ledgerSum).toBe(after);
    // GAM-011: season points follow the account, recomputed from the ledger (two verified runs → 20).
    expect((await pool.query("SELECT sp.points FROM season_points sp JOIN users u ON u.id=sp.user_id WHERE u.email='farmer@example.com'")).rows[0].points).toBe(20);
    const visits = (await pool.query("SELECT count(*)::int AS n FROM reward_ledger l JOIN users u ON u.id=l.user_id WHERE u.email='farmer@example.com' AND l.reason='visit'")).rows[0].n;
    expect(visits).toBe(1); // once-a-day rewards are never paid twice by a merge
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

describe('phase 2 hardening and admin configuration', () => {
  const H = { 'x-h5-client': 'web' };
  let adminTok = '';
  beforeAll(async () => {
    await pool.query("INSERT INTO users(kind,role,email,username,display_name,password_hash) VALUES ('player','admin','cfg@example.com','cfgadmin','Cfg',$1) ON CONFLICT DO NOTHING", [await hashPassword('config admin pass 1')]);
    adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'cfg@example.com', password: 'config admin pass 1' })).body.token;
  });

  it('PLY-003/LIC-003: games origin only framable by the portal, no outside network, CSP on every file', async () => {
    const games = createGamesApp();
    for (const path of ['/glowworm/index.html', '/glowworm/game.js', '/glowworm/thumb.svg']) {
      const r = await request(games).get(path).expect(200);
      expect(r.headers['content-security-policy'], path).toContain('frame-ancestors http://localhost:3000');
      expect(r.headers['content-security-policy']).toContain("connect-src 'self'");
      expect(r.headers['content-security-policy']).toContain("object-src 'none'");
    }
    await request(games).get('/../apps/api/package.json').expect(404);
  });

  it('SEC-005: rate limits answer 429 with Retry-After', async () => {
    process.env.H5_DISABLE_RATE_LIMIT = '0';
    try {
      let last = 0, retry: string | undefined;
      for (let i = 0; i < 25; i++) {
        const r = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'nobody@example.com', password: 'x' });
        last = r.status; retry = r.headers['retry-after'];
        if (r.status === 429) break;
      }
      expect(last).toBe(429);
      expect(Number(retry)).toBeGreaterThan(0);
    } finally { process.env.H5_DISABLE_RATE_LIMIT = '1'; }
  });

  it('SEC-010: production refuses weak secrets, missing SMTP and a shared games origin', () => {
    const run = (env: Record<string, string>) => {
      try { execFileSync(process.execPath, ['--import', 'tsx', '-e', "import('./src/config.ts')"], { env: { ...process.env, ...env }, stdio: 'pipe', cwd: process.cwd() }); return 'ok'; }
      catch (e) { return String((e as { stderr?: Buffer }).stderr ?? e); }
    };
    expect(run({ NODE_ENV: 'production', TOKEN_SECRET: 'short', SMTP_URL: 'smtp://x' })).toMatch(/TOKEN_SECRET must be at least 32/);
    expect(run({ NODE_ENV: 'production', TOKEN_SECRET: 'x'.repeat(40), SMTP_URL: '' })).toMatch(/SMTP_URL is required/);
    expect(run({ NODE_ENV: 'development', GAMES_ORIGIN: 'http://localhost:3000', WEB_ORIGIN: 'http://localhost:3000' })).toMatch(/GAMES_ORIGIN must differ/);
    expect(run({ NODE_ENV: 'production', TOKEN_SECRET: 'x'.repeat(40), SMTP_URL: 'smtp://x' })).toBe('ok');
  });

  it('GAM-003: rewarded sessions are capped per day', async () => {
    const g = await guest(app);
    for (let i = 0; i < 50; i++) await pool.query("INSERT INTO reward_ledger(user_id,kind,amount,reason,idempotency_key) VALUES ($1,'xp',1,'session',$2)", [g.id, `cap-test:${g.id}:${i}`]);
    const { fin } = await playVerifiedGlowworm(g.token, 'practice');
    const sessionXp = (await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='session'", [g.id])).rows[0].n;
    expect(sessionXp).toBe(50);
    expect(fin.status).toBe('finished');
  });

  it('DIS-013/SRC-009: popular sort uses real finished plays; release-date and capability filters work', async () => {
    const pop = await request(app).get('/api/v1/games?sort=popular').expect(200);
    const plays = pop.body.items.map((g: { plays7d: number }) => g.plays7d);
    expect([...plays].sort((a: number, b: number) => b - a)).toEqual(plays);
    const real = (await pool.query("SELECT count(*)::int AS n FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE g.slug=$1 AND s.status='finished' AND s.finished_at > now() - interval '7 days'", [pop.body.items[0].slug])).rows[0].n;
    expect(pop.body.items[0].plays7d).toBe(real);
    const future = await request(app).get('/api/v1/games?releasedAfter=2099-01-01').expect(200);
    expect(future.body.items).toEqual([]);
    const daily = await request(app).get('/api/v1/games?capability=daily').expect(200);
    expect(daily.body.items.every((g: { capabilities: string[] }) => g.capabilities.includes('daily'))).toBe(true);
    expect(daily.body.items.length).toBeGreaterThan(0);
  });

  it('DIS-009: homepage sections can be hidden and reordered by staff, with audit', async () => {
    const list = await request(app).get('/api/v1/admin/homepage').set(auth(adminTok)).expect(200);
    const key = list.body.items.find((s: { kind: string }) => s.kind === 'originals')?.key ?? list.body.items[0].key;
    await request(app).patch(`/api/v1/admin/homepage/${key}`).set(H).set(auth(adminTok)).send({ visible: false }).expect(400);
    await request(app).patch(`/api/v1/admin/homepage/${key}`).set(H).set(auth(adminTok)).send({ visible: false, reason: 'test hide' }).expect(200);
    const home = await request(app).get('/api/v1/home').expect(200);
    expect(JSON.stringify(home.body)).not.toContain(`"key":"${key}"`);
    await request(app).patch(`/api/v1/admin/homepage/${key}`).set(H).set(auth(adminTok)).send({ visible: true, sort: 1, reason: 'restore' }).expect(200);
    const audit = await request(app).get('/api/v1/admin/audit').set(auth(adminTok)).expect(200);
    expect(audit.body.items[0]).toMatchObject({ action: 'homepage.update', target: `section:${key}` });
  });

  it('SRC-002: categories can be created, edited and deleted only when unused', async () => {
    await request(app).post('/api/v1/admin/categories').set(H).set(auth(adminTok)).send({ slug: 'cozy', name: 'Cozy', reason: 'new collection' }).expect(201);
    await request(app).post('/api/v1/admin/categories').set(H).set(auth(adminTok)).send({ slug: 'cozy', name: 'Cozy', reason: 'dup' }).expect(409);
    await request(app).patch('/api/v1/admin/categories/cozy').set(H).set(auth(adminTok)).send({ name: 'Cosy', reason: 'spelling' }).expect(200);
    expect((await request(app).get('/api/v1/categories').expect(200)).body.items.some((c: { slug: string; name: string }) => c.slug === 'cozy' && c.name === 'Cosy')).toBe(true);
    await request(app).delete('/api/v1/admin/categories/puzzle').set(H).set(auth(adminTok)).send({ reason: 'test' }).expect(409);
    await request(app).delete('/api/v1/admin/categories/cozy').set(H).set(auth(adminTok)).send({ reason: 'not needed' }).expect(204);
    const g = await guest(app);
    await request(app).post('/api/v1/admin/categories').set(H).set(auth(g.token)).send({ slug: 'nope', name: 'Nope', reason: 'x x x' }).expect(401);
  });

  it('DIS-034: badge rules are configurable and take effect immediately', async () => {
    await request(app).put('/api/v1/admin/settings/badges').set(H).set(auth(adminTok)).send({ newDays: 30, updatedDays: 14, trendingMinPlays7d: 1, reason: 'test' }).expect(200);
    const games = await request(app).get('/api/v1/games?sort=popular').expect(200);
    const top = games.body.items[0];
    expect(top.plays7d).toBeGreaterThan(0);
    expect(top.badges).toContain('trending');
    await request(app).put('/api/v1/admin/settings/badges').set(H).set(auth(adminTok)).send({ newDays: 30, updatedDays: 14, trendingMinPlays7d: 100, reason: 'restore' }).expect(200);
    expect((await request(app).get(`/api/v1/games/${top.slug}`).expect(200)).body.badges).not.toContain('trending');
    await request(app).put('/api/v1/admin/settings/badges').set(H).set(auth(adminTok)).send({ newDays: -1, updatedDays: 14, trendingMinPlays7d: 100, reason: 'bad' }).expect(400);
  });

  it('re-seeding keeps editor choices and does not fake an "updated" badge', async () => {
    await seedCatalogue(pool); // bring content in line with the catalogue first (earlier tests edit capabilities)
    await pool.query("UPDATE games SET featured = NOT featured, updated_at = now() - interval '20 days' WHERE slug='reflex-lab'");
    const before = (await pool.query("SELECT featured, updated_at FROM games WHERE slug='reflex-lab'")).rows[0];
    await seedCatalogue(pool);
    const after = (await pool.query("SELECT featured, updated_at FROM games WHERE slug='reflex-lab'")).rows[0];
    expect(after.featured).toBe(before.featured);
    expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
    expect((await request(app).get('/api/v1/games/reflex-lab').expect(200)).body.badges).not.toContain('updated');
  });

  it('PRV-001: provider import is flag-gated, validates, de-duplicates, stays draft and cannot be published without a licence', async () => {
    await expect(syncProvider(pool, new DevFixtureAdapter())).rejects.toThrow(/switched off/);
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='provider-catalogue'");
    try {
      const pages = [[
        { providerGameId: 'fx-1', title: 'Fixture Puzzle One', developer: 'Fixture Studio', launchUrl: 'https://fixture.invalid/g/1/', thumbnailUrl: 'https://fixture.invalid/1.png', categories: ['puzzle', 'nope'] },
        { providerGameId: 'fx-dup', title: 'The Glowworm', developer: 'Someone', launchUrl: 'https://fixture.invalid/g/2/', thumbnailUrl: 'https://fixture.invalid/2.png' },
      ], [
        { providerGameId: 'fx-bad', title: 'Insecure', developer: 'X', launchUrl: 'http://insecure.invalid/', thumbnailUrl: 'https://fixture.invalid/3.png' },
      ]];
      const r1 = await syncProvider(pool, new DevFixtureAdapter(pages));
      expect(r1).toMatchObject({ fetched: 3, created: 1, updated: 0, duplicates: [{ providerGameId: 'fx-dup', matches: 'glowworm' }] });
      expect(r1.invalid[0]).toMatchObject({ providerGameId: 'fx-bad' });
      const r2 = await syncProvider(pool, new DevFixtureAdapter(pages));
      expect(r2).toMatchObject({ created: 0, updated: 0, unchanged: 1 }); // nothing changed, so no new version (PRV-003)
      const g = (await pool.query("SELECT slug, status, source, tags, (SELECT array_agg(category_slug) FROM game_categories WHERE game_id=games.id) AS cats FROM games WHERE provider_game_id='fx-1'")).rows[0];
      expect(g).toMatchObject({ status: 'draft', source: 'provider', cats: ['puzzle'] });
      expect(g.tags).toContain('test-fixture');
      await request(app).get(`/api/v1/games/${g.slug}`).expect(404); // drafts are never public
      await request(app).patch(`/api/v1/admin/games/${g.slug}`).set(H).set(auth(adminTok)).send({ status: 'published', reason: 'try' }).expect(409);
      expect(fingerprint('The Glowworm HTML5 Game')).toBe(fingerprint('glowworm'));
    } finally {
      await pool.query("UPDATE feature_flags SET enabled=false WHERE key='provider-catalogue'");
    }
  });

  it('FND-018: structured logs and error capture with request ids, no secrets', async () => {
    const line = JSON.parse(formatLog('info', 'request', { requestId: 'r1', path: '/api/v1/games', status: 200 }, true));
    expect(line).toMatchObject({ level: 'info', msg: 'request', requestId: 'r1', status: 200 });
    const seen: { requestId?: unknown }[] = [];
    onError((_e, ctx) => seen.push(ctx));
    const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const boom = createApp(pool);
      const res = await request(boom).get('/api/v1/games?limit=not-a-number&q=' + 'x'.repeat(5)).set('x-request-id', 'trace-me');
      expect(res.status).toBe(400); // validation errors are not captured as crashes
      expect(seen).toEqual([]);
      const { errorHandler } = await import('../src/http');
      const fakeRes = { locals: { requestId: 'rid-500' }, status() { return this; }, json() { return this; } };
      errorHandler(new Error('db down'), { method: 'GET', path: '/x' } as never, fakeRes as never, () => undefined);
      expect(seen).toEqual([expect.objectContaining({ requestId: 'rid-500', path: '/x' })]);
      expect(String(errSpy.mock.calls.at(-1)?.[0])).toContain('db down');
    } finally { errSpy.mockRestore(); }
  });

  it('USR-022: resetting one game clears its save and personal best but not rankings or XP', async () => {
    const g = await guest(app);
    const first = await playVerifiedGlowworm(g.token);
    await request(app).put('/api/v1/me/saves/glowworm').set(H).set(auth(g.token)).send({ data: { best: 9 }, expectedVersion: 0 }).expect(200);
    const xpBefore = (await pool.query('SELECT xp FROM users WHERE id=$1', [g.id])).rows[0].xp;
    await request(app).post('/api/v1/me/games/glowworm/reset').set(H).set(auth(g.token)).send({ confirm: 'pair-bloom' }).expect(400);
    await request(app).post('/api/v1/me/games/glowworm/reset').set(H).set(auth(g.token)).send({ confirm: 'glowworm' }).expect(204);
    expect((await request(app).get('/api/v1/me/saves/glowworm').set(auth(g.token)).expect(200)).body).toMatchObject({ data: null, version: 0 });
    expect((await request(app).get('/api/v1/me/profile').set(auth(g.token)).expect(200)).body.stats.find((s: { slug: string }) => s.slug === 'glowworm')).toBeUndefined();
    expect((await pool.query('SELECT xp FROM users WHERE id=$1', [g.id])).rows[0].xp).toBe(xpBefore);
    const lb = await request(app).get('/api/v1/leaderboards/glowworm?period=all').set(auth(g.token)).expect(200);
    expect(lb.body.me?.score).toBe(first.fin.score);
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
    const p = await request(app).post('/api/v1/auth/register').set('x-h5-client', 'web').send({ birthYear: 1990, email: 'pleb@example.com', password: 'a long enough password', username: 'pleb' });
    await request(app).get('/api/v1/admin/overview').set(auth(p.body.token)).expect(403);
  });

  it('hiding a game removes it from the catalogue and is audited', async () => {
    const ov = await request(app).get('/api/v1/admin/overview').set(auth(adminToken)).expect(200);
    expect(ov.body.published_games).toBe(15);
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
    expect(out.body.items.find((m: { template: string }) => m.template === 'password_reset')).toMatchObject({ transport: 'log', status: 'logged' });
    const g = await guest(app);
    await request(app).get('/api/v1/admin/outbox').set(auth(g.token)).expect(401);
  });
});

describe('phase 3 engagement', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken: string;
  const day = (offset: number) => new Date(Date.now() + offset * 86400_000);
  async function player(name: string, ref?: string) {
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear: 1990, email: `${name}@example.com`, password: `${name} password 123`, username: name, ref }).expect(201);
    return { token: r.body.token as string, id: r.body.user.id as string };
  }
  async function fakeRuns(userId: string, rows: { slug: string; mode?: string; dailyDate?: string; at?: Date; integrity?: string }[]) {
    for (const r of rows) {
      await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,daily_date,status,finished_at,score,duration_ms,integrity)
        SELECT $1, id, $3, 1, $4, 'finished', $5, 10, 60000, $6 FROM games WHERE slug=$2`, [userId, r.slug, r.mode ?? 'ranked', r.dailyDate ?? null, r.at ?? new Date(), r.integrity ?? 'verified']);
    }
  }
  beforeAll(async () => {
    adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('GAM-005: daily visit XP is paid once a day and streaks forgive one missed day without punishing', async () => {
    const g = await guest(app);
    await playVerifiedGlowworm(g.token);
    await playVerifiedGlowworm(g.token);
    expect((await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='visit'", [g.id])).rows[0].n).toBe(1);
    await fakeRuns(g.id, [{ slug: 'glowworm', at: day(-1) }, { slug: 'glowworm', at: day(-2) }, { slug: 'glowworm', at: day(-4) }]);
    const s = await request(app).get('/api/v1/me/streak').set(auth(g.token)).expect(200);
    expect(s.body).toMatchObject({ current: 4, playedToday: true, graceUsed: true, visitRewardClaimed: true });
    // A day not played yet doesn't break the streak.
    const g2 = await guest(app);
    await fakeRuns(g2.id, [{ slug: 'glowworm', at: day(-1) }, { slug: 'glowworm', at: day(-2) }]);
    const s2 = await request(app).get('/api/v1/me/streak').set(auth(g2.token)).expect(200);
    expect(s2.body).toMatchObject({ current: 2, playedToday: false, visitRewardClaimed: false });
  });

  it('GAM-006: quests rotate per period, measure real finished games, notify once and pay once', async () => {
    expect(activeQuests('daily', '2026-12-13')).toHaveLength(3);
    expect(activeQuests('weekly', 'W2026-12-07')).toHaveLength(2);
    expect(periodBounds('weekly', new Date('2026-12-13T10:00:00Z')).key).toBe('W2026-12-07'); // weeks start Monday
    const g = await guest(app);
    const q0 = await request(app).get('/api/v1/me/quests').set(auth(g.token)).expect(200);
    expect(q0.body.quests).toHaveLength(7);
    expect(q0.body.quests.every((q: { progress: number }) => q.progress === 0)).toBe(true);
    await request(app).post(`/api/v1/me/quests/${q0.body.quests[0].id}/claim`).set(H).set(auth(g.token)).expect(400);
    await request(app).post('/api/v1/me/quests/not-a-quest/claim').set(H).set(auth(g.token)).expect(400);
    // Enough confirmed play this month to finish every quest in the pool.
    const slugs = ['glowworm', 'sprint-sums', 'pair-bloom', 'reflex-lab', 'prism-breaker'];
    const rows = [];
    for (const slug of slugs) {
      for (let i = 0; i < 8; i++) rows.push({ slug });
      for (let i = 0; i < 3; i++) rows.push({ slug, mode: 'daily', dailyDate: `2026-01-${String(slugs.indexOf(slug) * 3 + i + 1).padStart(2, '0')}` });
    }
    await fakeRuns(g.id, rows);
    await playVerifiedGlowworm(g.token); // finishing a run sends the "quest complete" notices
    const notes = await request(app).get('/api/v1/me/notifications').set(auth(g.token)).expect(200);
    expect(notes.body.items.filter((n: { kind: string }) => n.kind === 'quest')).toHaveLength(7);
    await playVerifiedGlowworm(g.token);
    const again = await request(app).get('/api/v1/me/notifications').set(auth(g.token)).expect(200);
    expect(again.body.items.filter((n: { kind: string }) => n.kind === 'quest')).toHaveLength(7); // no duplicates
    const q1 = await request(app).get('/api/v1/me/quests').set(auth(g.token)).expect(200);
    let total = 0;
    for (const q of q1.body.quests) {
      expect(q.complete).toBe(true);
      const c = await request(app).post(`/api/v1/me/quests/${q.id}/claim`).set(H).set(auth(g.token)).expect(200);
      expect(c.body.xpAwarded).toBe(q.xpReward);
      total += q.xpReward;
      const c2 = await request(app).post(`/api/v1/me/quests/${q.id}/claim`).set(H).set(auth(g.token)).expect(200);
      expect(c2.body).toMatchObject({ xpAwarded: 0, alreadyClaimed: true });
    }
    expect((await pool.query("SELECT sum(amount)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='quest'", [g.id])).rows[0].n).toBe(total);
    const q2 = await request(app).get('/api/v1/me/quests').set(auth(g.token)).expect(200);
    expect(q2.body.quests.every((q: { claimed: boolean }) => q.claimed)).toBe(true);
    const featuredId = featuredAchievement(new Date().toISOString().slice(0, 10));
    const has = !!(await pool.query('SELECT 1 FROM user_achievements WHERE user_id=$1 AND achievement_id=$2', [g.id, featuredId])).rowCount;
    expect(q2.body.featuredAchievement).toMatchObject({ id: featuredId, unlocked: has });
  });

  it('GAM-008: the featured achievement pays its bonus once, on the day it is featured', async () => {
    const g = await guest(app);
    // Pick a day whose featured achievement the glowworm run below does not unlock by itself (the choice rotates daily).
    let today = new Date().toISOString().slice(0, 10);
    for (let d = 0; featuredAchievement(today).startsWith('glowworm'); d++) today = new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
    const featured = featuredAchievement(today);
    const { start } = await playVerifiedGlowworm(g.token);
    const paidBefore = (await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='featured'", [g.id])).rows[0].n;
    const client = await pool.connect();
    try {
      const first = await grantAchievements(client, g.id, start.sessionId, [featured], today);
      expect(first.featuredBonus).toBe(25);
      const second = await grantAchievements(client, g.id, start.sessionId, [featured], today);
      expect(second).toMatchObject({ unlocked: [], featuredBonus: 0, xp: 0 });
    } finally { client.release(); }
    expect((await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='featured'", [g.id])).rows[0].n).toBe(paidBefore + 1);
    const notes = await request(app).get('/api/v1/me/notifications').set(auth(g.token)).expect(200);
    expect(notes.body.items.some((n: { body: string }) => n.body.includes('featured bonus'))).toBe(true);
  });

  it('TRN-003: weekly and monthly challenges share a seed, keep their own board and never touch the main boards', async () => {
    const ev = await request(app).get('/api/v1/events').expect(200);
    for (const period of ['weekly', 'monthly'] as const) {
      const slug = ev.body[period].game.slug as string;
      const wrong = ['glowworm', 'sprint-sums', 'pair-bloom'].find((x) => x !== slug)!;
      const a = await guest(app), b = await guest(app);
      await request(app).post('/api/v1/game-sessions').set(H).set(auth(a.token)).send({ gameSlug: wrong, mode: period }).expect(400);
      const sa = await request(app).post('/api/v1/game-sessions').set(H).set(auth(a.token)).send({ gameSlug: slug, mode: period }).expect(201);
      const sb = await request(app).post('/api/v1/game-sessions').set(H).set(auth(b.token)).send({ gameSlug: slug, mode: period }).expect(201);
      expect(sa.body).toMatchObject({ mode: period, seed: sb.body.seed, dailyDate: ev.body[period].startsOn });
      await pool.query("UPDATE game_sessions SET status='finished', finished_at=now(), score=4242, integrity='verified' WHERE id=$1", [sa.body.sessionId]);
      const after = await request(app).get('/api/v1/events').set(auth(a.token)).expect(200);
      expect(after.body[period].entries[0]).toMatchObject({ score: 4242, isMe: true });
      expect(after.body[period]).toMatchObject({ myBest: 4242, myAttempts: 1 });
      const main = await request(app).get(`/api/v1/leaderboards/${slug}?period=all&limit=100`).expect(200);
      expect(main.body.entries.some((e: { score: number }) => e.score === 4242)).toBe(false);
      await pool.query('DELETE FROM game_sessions WHERE id=$1', [sa.body.sessionId]);
    }
  });

  it('DIS-004/OPS-006: challenge-beaten notices respect preferences; inbox marks read; email digest is opt-in and respects quiet hours', async () => {
    const setter = await guest(app);
    const { start } = await playVerifiedGlowworm(setter.token);
    const c = await request(app).post('/api/v1/challenges').set(H).set(auth(setter.token)).send({ sessionId: start.sessionId }).expect(201);
    await pool.query('UPDATE challenges SET target_score=0 WHERE code=$1', [c.body.code]);
    const playChallenge = async (token: string) => {
      const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: 'glowworm', challengeCode: c.body.code }).expect(201);
      const run = playGlowworm(s.body.seed);
      await age(pool, s.body.sessionId, run.minDurationMs + 500);
      return (await request(app).post(`/api/v1/game-sessions/${s.body.sessionId}/finish`).set(H).set(auth(token)).send({ score: run.score, durationMs: run.minDurationMs, replay: run.replay }).expect(200)).body;
    };
    const fin = await playChallenge((await guest(app)).token);
    expect(fin.challenge.beaten).toBe(true);
    let inbox = await request(app).get('/api/v1/me/notifications').set(auth(setter.token)).expect(200);
    expect(inbox.body.items.filter((n: { kind: string }) => n.kind === 'challenge')).toHaveLength(1);
    expect(inbox.body.unread).toBeGreaterThan(0);
    await request(app).put('/api/v1/me/notification-prefs').set(H).set(auth(setter.token)).send({ challengeBeaten: false }).expect(200);
    await playChallenge((await guest(app)).token);
    inbox = await request(app).get('/api/v1/me/notifications').set(auth(setter.token)).expect(200);
    expect(inbox.body.items.filter((n: { kind: string }) => n.kind === 'challenge')).toHaveLength(1);
    await request(app).post('/api/v1/me/notifications/read').set(H).set(auth(setter.token)).send({}).expect(204);
    expect((await request(app).get('/api/v1/me/notifications').set(auth(setter.token)).expect(200)).body.unread).toBe(0);
    // Email digest: guests can't opt in; players can; quiet hours and the 7-day spacing hold.
    await request(app).put('/api/v1/me/notification-prefs').set(H).set(auth(setter.token)).send({ emailDigest: true }).expect(400);
    const p = await player('digester');
    await playVerifiedGlowworm(p.token); // earns an achievement notice
    const h = new Date().getUTCHours();
    await request(app).put('/api/v1/me/notification-prefs').set(H).set(auth(p.token)).send({ emailDigest: true, quietStart: h, quietEnd: (h + 1) % 24 }).expect(200);
    expect(inQuietHours({ ...DEFAULT_NOTIFICATION_PREFS, quietStart: h, quietEnd: (h + 1) % 24 })).toBe(true);
    const mails = () => pool.query("SELECT count(*)::int AS n FROM email_outbox WHERE template='weekly_digest' AND to_addr='digester@example.com'").then((r) => r.rows[0].n);
    await sendDigests(pool);
    expect(await mails()).toBe(0);
    await request(app).put('/api/v1/me/notification-prefs').set(H).set(auth(p.token)).send({ quietStart: (h + 2) % 24, quietEnd: (h + 3) % 24 }).expect(200);
    await sendDigests(pool);
    expect(await mails()).toBe(0); // USR-023: unconfirmed addresses get no digest
    await pool.query('UPDATE users SET email_verified_at=now() WHERE id=$1', [p.id]);
    await sendDigests(pool);
    expect(await mails()).toBe(1);
    await sendDigests(pool);
    expect(await mails()).toBe(1);
  });

  it('GAM-010: referrals pay XP only after the friend registers and plays, capped per month', async () => {
    const g = await guest(app);
    await request(app).get('/api/v1/me/referral').set(auth(g.token)).expect(401);
    const a = await player('inviter');
    const ref = await request(app).get('/api/v1/me/referral').set(auth(a.token)).expect(200);
    expect(ref.body.code).toMatch(/^[a-z2-9]{8}$/);
    expect((await request(app).get('/api/v1/me/referral').set(auth(a.token))).body.code).toBe(ref.body.code);
    const b = await player('invitee', ref.body.code);
    await player('nobody', 'zzzzzzzz'); // unknown codes are ignored
    for (let i = 0; i < 2; i++) await playVerifiedGlowworm(b.token);
    const xp = () => pool.query("SELECT COALESCE(sum(amount),0)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='referral'", [a.id]).then((r) => r.rows[0].n);
    expect(await xp()).toBe(0);
    await playVerifiedGlowworm(b.token);
    expect(await xp()).toBe(100);
    await playVerifiedGlowworm(b.token);
    expect(await xp()).toBe(100);
    const stats = await request(app).get('/api/v1/me/referral').set(auth(a.token)).expect(200);
    expect(stats.body).toMatchObject({ joined: 1, rewarded: 1 });
    // Monthly cap: once reached, further invites are recorded but pay nothing.
    await pool.query("UPDATE settings SET value = jsonb_set(value, '{referralMonthlyCap}', '1') WHERE key='rewards'");
    const { loadSettings } = await import('../src/services/settings');
    await loadSettings(pool);
    const c = await player('invitee2', ref.body.code);
    for (let i = 0; i < 3; i++) await playVerifiedGlowworm(c.token);
    expect(await xp()).toBe(100);
    expect((await request(app).get('/api/v1/me/referral').set(auth(a.token))).body).toMatchObject({ joined: 2, rewarded: 2 });
    await pool.query("UPDATE settings SET value = jsonb_set(value, '{referralMonthlyCap}', '10') WHERE key='rewards'");
    await loadSettings(pool);
  });

  it('GAM-013: reward rules are admin-only, audited with a reason, take effect immediately, and the ledger is viewable', async () => {
    const g = await guest(app);
    await request(app).put('/api/v1/admin/settings/rewards').set(H).set(auth(g.token)).send({}).expect(401);
    const cur = (await request(app).get('/api/v1/admin/settings/rewards').set(auth(adminToken)).expect(200)).body;
    await request(app).put('/api/v1/admin/settings/rewards').set(H).set(auth(adminToken)).send({ ...cur, sessionXp: 7 }).expect(400); // reason required
    await request(app).put('/api/v1/admin/settings/rewards').set(H).set(auth(adminToken)).send({ ...cur, sessionXp: -1, reason: 'bad' }).expect(400);
    await request(app).put('/api/v1/admin/settings/rewards').set(H).set(auth(adminToken)).send({ ...cur, sessionXp: 7, reason: 'tuning test' }).expect(200);
    const { start } = await playVerifiedGlowworm(g.token);
    expect((await pool.query('SELECT amount FROM reward_ledger WHERE idempotency_key=$1', [`session:${start.sessionId}`])).rows[0].amount).toBe(7);
    const audit = await request(app).get('/api/v1/admin/audit').set(auth(adminToken)).expect(200);
    expect(audit.body.items[0]).toMatchObject({ action: 'settings.update', target: 'settings:rewards' });
    expect(audit.body.items[0].details).toMatchObject({ reason: 'tuning test', after: { sessionXp: 7 } });
    const ledger = await request(app).get(`/api/v1/admin/ledger?user=${g.id}&reason=session`).set(auth(adminToken)).expect(200);
    expect(ledger.body.items).toHaveLength(1);
    expect(ledger.body.items[0]).toMatchObject({ amount: 7, reason: 'session' });
    expect(ledger.body.last7Days.length).toBeGreaterThan(0);
    await request(app).get('/api/v1/admin/ledger').set(auth(g.token)).expect(401);
    await request(app).put('/api/v1/admin/settings/rewards').set(H).set(auth(adminToken)).send({ ...cur, reason: 'restore defaults' }).expect(200);
  });

  it('engagement data is exported and removed with the account', async () => {
    const p = await player('leaver');
    await playVerifiedGlowworm(p.token);
    const ex = await request(app).get('/api/v1/me/export').set(auth(p.token)).expect(200);
    expect(ex.body).toHaveProperty('quests');
    expect(ex.body.notifications.length).toBeGreaterThan(0);
    await request(app).delete('/api/v1/me').set(H).set(auth(p.token)).send({ password: 'leaver password 123' }).expect(204);
    expect((await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1', [p.id])).rows[0].n).toBe(0);
  });
});

describe('phase 3 discovery', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken: string;
  const home = async (q = '', token?: string) => {
    const req = request(app).get(`/api/v1/home${q}`);
    if (token) req.set(auth(token));
    return (await req.expect(200)).body.sections as { key: string; games: { slug: string; reason?: string }[] }[];
  };
  async function finishedRun(userId: string, slug: string, at = new Date()) {
    await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity) SELECT $1, id, 'ranked', 1, 'finished', $3, 5, 60000, 'verified' FROM games WHERE slug=$2`, [userId, slug, at]);
  }
  beforeAll(async () => {
    adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('SRC-008: filters by age rating, player count and series', async () => {
    await pool.query("UPDATE games SET age_rating='12+' WHERE slug='prism-breaker'");
    const young = await request(app).get('/api/v1/games?ageMax=7&limit=50').expect(200);
    expect(young.body.items.map((g: { slug: string }) => g.slug)).not.toContain('prism-breaker');
    expect(young.body.total).toBe(14);
    const teen = await request(app).get('/api/v1/games?ageMax=12&limit=50').expect(200);
    expect(teen.body.total).toBe(15);
    await pool.query("UPDATE games SET age_rating='all' WHERE slug='prism-breaker'");
    expect((await request(app).get('/api/v1/games?players=multi').expect(200)).body.total).toBe(1);
    expect((await request(app).get('/api/v1/games?players=single').expect(200)).body.total).toBe(14);
    const s = await request(app).get('/api/v1/games?series=brain-gym').expect(200);
    expect(s.body.items.map((g: { slug: string }) => g.slug).sort()).toEqual(['mine-meadow', 'number-garden', 'orchard-merge', 'pair-bloom', 'reflex-lab', 'sprint-sums', 'word-weave']);
    await request(app).get('/api/v1/games?ageMax=5').expect(400);
  });

  it('GD-016/DIS-022: only players who finished a game can rate it; percentages need enough votes; top rated uses real votes', async () => {
    const g = await guest(app);
    await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: 1 }).expect(403);
    await finishedRun(g.id, 'reflex-lab');
    const r1 = await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: 1 }).expect(200);
    expect(r1.body.rating).toMatchObject({ likes: 1, dislikes: 0, likedPercent: null });
    await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: 5 }).expect(400);
    const flip = await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: -1 }).expect(200);
    expect(flip.body.rating).toMatchObject({ likes: 0, dislikes: 1 });
    expect((await request(app).get('/api/v1/games/reflex-lab').set(auth(g.token)).expect(200)).body.myRating).toBe(-1);
    expect((await home()).some((s) => s.key === 'top-rated')).toBe(false); // not enough votes anywhere yet
    await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: 1 }).expect(200);
    for (let i = 0; i < 5; i++) {
      const v = await guest(app);
      await finishedRun(v.id, 'reflex-lab');
      await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(v.token)).send({ value: 1 }).expect(200);
    }
    const detail = await request(app).get('/api/v1/games/reflex-lab').expect(200);
    expect(detail.body.rating).toMatchObject({ likes: 6, dislikes: 0, total: 6, likedPercent: 100 });
    const top = (await home()).find((s) => s.key === 'top-rated');
    expect(top?.games.map((x) => x.slug)).toEqual(['reflex-lab']);
    // DIS-026: a well-liked game that few people play is a hidden gem (at or below the median weekly plays).
    const plays = async (slug: string) => (await request(app).get(`/api/v1/games/${slug}`).expect(200)).body.plays7d as number;
    const filler = await guest(app);
    const target = await plays('reflex-lab');
    for (const other of ['pair-bloom', 'prism-breaker', 'sprint-sums']) for (let n = await plays(other); n < target; n++) await finishedRun(filler.id, other);
    const gems = (await home()).find((s) => s.key === 'hidden-gems');
    expect(gems?.games.map((x) => x.slug)).toContain('reflex-lab');
    await request(app).put('/api/v1/games/reflex-lab/rating').set(H).set(auth(g.token)).send({ value: 0 }).expect(200);
    expect((await request(app).get('/api/v1/games/reflex-lab').expect(200)).body.rating.likes).toBe(5);
    const sorted = await request(app).get('/api/v1/games?sort=rating').expect(200);
    expect(sorted.body.items[0].slug).toBe('reflex-lab');
  });

  it('DIS-026: rising needs real growth in finished plays week over week', async () => {
    const before = (await home()).find((s) => s.key === 'rising');
    const g = await guest(app);
    const old = new Date(Date.now() - 10 * 86400_000);
    await finishedRun(g.id, 'pair-bloom', old);
    const pb = (await request(app).get('/api/v1/games/pair-bloom').expect(200)).body.plays7d as number;
    for (let i = 0; i < Math.max(0, 5 - pb); i++) await finishedRun(g.id, 'pair-bloom');
    const rising = (await home()).find((s) => s.key === 'rising');
    expect(rising?.games.map((x) => x.slug)).toContain('pair-bloom');
    expect(before === undefined || !before.games.some((x) => x.slug === 'pair-bloom') || pb >= 5).toBe(true);
  });

  it('DIS-014: editors curate collections with a reason; homepage shows editor picks', async () => {
    const list = await request(app).get('/api/v1/collections').expect(200);
    expect(list.body.items.map((c: { slug: string }) => c.slug)).toEqual(expect.arrayContaining(['editors-picks', 'coffee-break']));
    const picks = await request(app).get('/api/v1/collections/editors-picks').expect(200);
    expect(picks.body.games[0]).toMatchObject({ slug: 'pair-bloom', note: expect.any(String) });
    expect((await home()).find((s) => s.key === 'editor-picks')?.games.map((x) => x.slug)).toEqual(['pair-bloom', 'glowworm', 'sprint-sums']);
    const g = await guest(app);
    await request(app).post('/api/v1/admin/collections').set(H).set(auth(g.token)).send({ slug: 'x-x', title: 'X' }).expect(401);
    await request(app).post('/api/v1/admin/collections').set(H).set(auth(adminToken)).send({ slug: 'quick-wins', title: 'Quick wins' }).expect(400);
    await request(app).post('/api/v1/admin/collections').set(H).set(auth(adminToken)).send({ slug: 'quick-wins', title: 'Quick wins', reason: 'new playlist' }).expect(201);
    await request(app).patch('/api/v1/admin/collections/quick-wins').set(H).set(auth(adminToken)).send({ games: [{ slug: 'nope-game' }], reason: 'add' }).expect(400);
    const upd = await request(app).patch('/api/v1/admin/collections/quick-wins').set(H).set(auth(adminToken)).send({ games: [{ slug: 'reflex-lab', note: 'One minute.' }, { slug: 'sprint-sums' }], reason: 'add games' }).expect(200);
    expect(upd.body.games.map((x: { slug: string }) => x.slug)).toEqual(['reflex-lab', 'sprint-sums']);
    await request(app).patch('/api/v1/admin/collections/quick-wins').set(H).set(auth(adminToken)).send({ visible: false, reason: 'hide' }).expect(200);
    await request(app).get('/api/v1/collections/quick-wins').expect(404);
    await request(app).delete('/api/v1/admin/collections/quick-wins').set(H).set(auth(adminToken)).send({ reason: 'cleanup' }).expect(204);
    const audit = await request(app).get('/api/v1/admin/audit').set(auth(adminToken)).expect(200);
    expect(audit.body.items.slice(0, 4).map((a: { action: string }) => a.action)).toEqual(['collection.delete', 'collection.update', 'collection.update', 'collection.create']);
  });

  it('DIS-011: banners are scheduled, link only inside the site, and are audited', async () => {
    await request(app).post('/api/v1/admin/banners').set(H).set(auth(adminToken)).send({ title: 'Evil', link: 'https://evil.example', reason: 'x x x' }).expect(400);
    await request(app).post('/api/v1/admin/banners').set(H).set(auth(adminToken)).send({ title: 'Evil', link: '//evil.example', reason: 'x x x' }).expect(400);
    const live = await request(app).post('/api/v1/admin/banners').set(H).set(auth(adminToken)).send({ title: 'Weekly challenge is live', body: 'Same course for everyone.', link: '/quests', reason: 'promote event' }).expect(201);
    await request(app).post('/api/v1/admin/banners').set(H).set(auth(adminToken)).send({ title: 'Future', startsAt: new Date(Date.now() + 86400_000).toISOString(), reason: 'schedule' }).expect(201);
    const pub = await request(app).get('/api/v1/banners').expect(200);
    expect(pub.body.items.map((b: { title: string }) => b.title)).toEqual(['Weekly challenge is live']);
    await request(app).patch(`/api/v1/admin/banners/${live.body.id}`).set(H).set(auth(adminToken)).send({ visible: false, reason: 'pause' }).expect(200);
    expect((await request(app).get('/api/v1/banners').expect(200)).body.items).toHaveLength(0);
    await request(app).delete(`/api/v1/admin/banners/${live.body.id}`).set(H).set(auth(adminToken)).send({ reason: 'done' }).expect(204);
  });

  it('GD-003/GD-017/DIS-038/DIS-021: screenshots, trailer, update notes, series and exclusives', async () => {
    const d = await request(app).get('/api/v1/games/glowworm').expect(200);
    expect(d.body.screenshots).toHaveLength(2);
    expect(d.body.screenshots[0].url).toMatch(/\/glowworm\/media\/shot-1\.png$/);
    expect(d.body.updates.map((u: { version: string }) => u.version)).toEqual(['1.1', '1.0']);
    expect(d.body.seriesInfo).toMatchObject({ slug: 'light-arcade' });
    expect(d.body.exclusive).toBe(true);
    expect(d.body.trailer).toBeNull();
    await request(app).put('/api/v1/admin/games/glowworm/trailer').set(H).set(auth(adminToken)).send({ url: 'javascript:alert(1)', reason: 'try' }).expect(400);
    await request(app).put('/api/v1/admin/games/glowworm/trailer').set(H).set(auth(adminToken)).send({ url: 'https://cdn.example.com/glowworm.mp4', reason: 'trailer' }).expect(400); // external hosts are blocked by CSP anyway
    await request(app).put('/api/v1/admin/games/glowworm/trailer').set(H).set(auth(adminToken)).send({ url: '/glowworm/media/trailer.webm', reason: 'trailer' }).expect(204);
    expect((await request(app).get('/api/v1/games/glowworm').expect(200)).body.trailer.url).toMatch(/\/glowworm\/media\/trailer\.webm$/);
    await request(app).put('/api/v1/admin/games/glowworm/trailer').set(H).set(auth(adminToken)).send({ url: null, reason: 'remove' }).expect(204);
    await request(app).post('/api/v1/admin/games/glowworm/updates').set(H).set(auth(adminToken)).send({ version: '1.2', notes: 'Smoother turning on touch screens.', reason: 'release' }).expect(201);
    await request(app).post('/api/v1/admin/games/glowworm/updates').set(H).set(auth(adminToken)).send({ version: '1.2', notes: 'dup', reason: 'release' }).expect(409);
    const after = await request(app).get('/api/v1/games/glowworm').expect(200);
    expect(after.body.updates[0]).toMatchObject({ version: '1.2' });
    expect(after.body.badges).toContain('updated');
    const series = await request(app).get('/api/v1/series/brain-gym').expect(200);
    expect(series.body.games).toHaveLength(7);
    await request(app).get('/api/v1/series/nope').expect(404);
    expect((await home()).find((s) => s.key === 'exclusives')?.games).toHaveLength(12); // home rows are capped at twelve
  });

  it('REC-001/REC-002/DIS-015/DIS-024: explainable recommendations, device-suitable picks, reset and opt-out', async () => {
    const g = await guest(app);
    const cold = await request(app).get('/api/v1/recommendations').set(auth(g.token)).expect(200);
    expect(cold.body.personal).toBe(false);
    expect((await home('', g.token)).some((s) => s.key === 'for-you')).toBe(false);
    await playVerifiedGlowworm(g.token);
    const recs = await request(app).get('/api/v1/recommendations').set(auth(g.token)).expect(200);
    expect(recs.body.personal).toBe(true);
    expect(recs.body.items.map((x: { slug: string }) => x.slug)).not.toContain('glowworm');
    expect(recs.body.items[0].reason).toBe('Because you played Glowworm');
    expect((await home('', g.token)).find((s) => s.key === 'for-you')?.games[0]?.reason).toBe('Because you played Glowworm');
    const mobile = await request(app).get('/api/v1/recommendations?device=mobile').set(auth(g.token)).expect(200);
    expect(mobile.body.items.every((x: { devices: string[] }) => x.devices.includes('mobile'))).toBe(true);
    await request(app).post('/api/v1/me/personalisation/reset').set(H).set(auth(g.token)).expect(204);
    expect((await request(app).get('/api/v1/recommendations').set(auth(g.token)).expect(200)).body.personal).toBe(false);
    await playVerifiedGlowworm(g.token);
    expect((await request(app).get('/api/v1/recommendations').set(auth(g.token)).expect(200)).body.personal).toBe(true);
    await request(app).put('/api/v1/me/personalisation').set(H).set(auth(g.token)).send({ personalised: false }).expect(200);
    expect((await request(app).get('/api/v1/recommendations').set(auth(g.token)).expect(200)).body.personal).toBe(false);
    expect((await request(app).get('/api/v1/me/personalisation').set(auth(g.token)).expect(200)).body.personalised).toBe(false);
    // Device section appears only when the device is known.
    expect((await home()).some((s) => s.key === 'device')).toBe(false);
    const dev = (await home('?device=mobile')).find((s) => s.key === 'device');
    expect(dev?.games.length).toBeGreaterThan(0);
  });
});

describe('phase 3 accounts and safety', () => {
  const H = { 'x-h5-client': 'web' };
  const reg = (name: string, birthYear: number, extra: Record<string, unknown> = {}) =>
    request(app).post('/api/v1/auth/register').set(H).send({ email: `${name}@example.com`, password: `${name} password 123`, username: name, birthYear, ...extra });
  const codeFor = (secretB32: string, offset = 0) => hotp(base32Decode(secretB32), totpStep() + offset);

  it('USR-017: year-of-birth gate blocks under-13 accounts, remembers it, keeps guest play and defaults teens to private', async () => {
    const y = new Date().getUTCFullYear();
    expect(ageBand(y - 13)).toBe('under-13'); // could still be 12: treated as the younger age
    expect(ageBand(y - 14)).toBe('13-15');
    expect(ageBand(y - 18)).toBe('16-17');
    expect(ageBand(y - 19)).toBe('18+');
    await request(app).post('/api/v1/auth/register').set(H).send({ email: 'nobirth@example.com', password: 'nobirth password 1', username: 'nobirth' }).expect(400);
    const kid = await reg('kiddo', y - 10).expect(403);
    expect(kid.body.error.code).toBe('too_young');
    const cookie = kid.headers['set-cookie'] as unknown as string[];
    expect(cookie.join(';')).toMatch(/h5_age_gate=1/);
    await reg('kiddo2', 1990).set('Cookie', cookie).expect(403); // retrying with another year does not work
    expect((await pool.query("SELECT count(*)::int AS n FROM users WHERE email LIKE 'kiddo%'")).rows[0].n).toBe(0);
    await request(app).post('/api/v1/auth/guest').set(H).set('Cookie', cookie).expect(201); // guests can still play
    const teen = await reg('teenager', y - 15).expect(201);
    const t = await pool.query('SELECT age_band, show_on_leaderboards FROM users WHERE id=$1', [teen.body.user.id]);
    expect(t.rows[0]).toEqual({ age_band: '13-15', show_on_leaderboards: false });
    await playVerifiedGlowworm(teen.body.token);
    const lb = await request(app).get('/api/v1/leaderboards/glowworm?period=all&limit=100').set(auth(teen.body.token)).expect(200);
    expect(lb.body.me.name).toMatch(/^Player [0-9A-F]{4}$/);
    expect(lb.body.me.name).not.toContain('teenager');
  });

  it('USR-014: avatar, country, language and leaderboard privacy settings', async () => {
    const p = await reg('settler', 1990).expect(201);
    const s0 = await request(app).get('/api/v1/me/settings').set(auth(p.body.token)).expect(200);
    expect(s0.body).toMatchObject({ avatar: 'star', showOnLeaderboards: true, emailVerified: false, mfaEnabled: false, ageBand: '18+' });
    await request(app).patch('/api/v1/me/settings').set(H).set(auth(p.body.token)).send({ avatar: 'not-an-avatar' }).expect(400);
    await request(app).patch('/api/v1/me/settings').set(H).set(auth(p.body.token)).send({ country: 'india' }).expect(400);
    await request(app).patch('/api/v1/me/settings').set(H).set(auth(p.body.token)).send({ avatar: 'fox', country: 'IN', displayName: 'Settle Down', showOnLeaderboards: false }).expect(204);
    const s1 = await request(app).get('/api/v1/me/settings').set(auth(p.body.token)).expect(200);
    expect(s1.body).toMatchObject({ avatar: 'fox', country: 'IN', displayName: 'Settle Down', showOnLeaderboards: false });
    expect((await request(app).get('/api/v1/me/profile').set(auth(p.body.token)).expect(200)).body.user.avatar).toBe('fox');
    const g = await guest(app);
    await request(app).get('/api/v1/me/settings').set(auth(g.token)).expect(401);
  });

  it('USR-023: sign-up sends a single-use confirmation link; a reset link also confirms the address', async () => {
    const p = await reg('verifier', 1990).expect(201);
    const mail = (await pool.query("SELECT body FROM email_outbox WHERE to_addr='verifier@example.com' AND template='verify_email' ORDER BY id DESC LIMIT 1")).rows[0].body as string;
    const token = mail.match(/verify-email\?token=([A-Za-z0-9_-]+)/)![1]!;
    await request(app).post('/api/v1/auth/verify-email').set(H).send({ token: 'x'.repeat(30) }).expect(400);
    await request(app).post('/api/v1/auth/verify-email').set(H).send({ token }).expect(204);
    await request(app).post('/api/v1/auth/verify-email').set(H).send({ token }).expect(400); // single use
    expect((await request(app).get('/api/v1/me/settings').set(auth(p.body.token)).expect(200)).body.emailVerified).toBe(true);
    expect((await request(app).post('/api/v1/auth/verify-email/resend').set(H).set(auth(p.body.token)).expect(200)).body.alreadyVerified).toBe(true);
    // Reset path: using the emailed reset link proves inbox control.
    await reg('resetverify', 1990).expect(201);
    await request(app).post('/api/v1/auth/password/forgot').set(H).send({ email: 'resetverify@example.com' }).expect(202);
    await new Promise((r) => setTimeout(r, 300));
    const rm = (await pool.query("SELECT body FROM email_outbox WHERE to_addr='resetverify@example.com' AND template='password_reset' ORDER BY id DESC LIMIT 1")).rows[0].body as string;
    const rt = rm.match(/reset-password\?token=([A-Za-z0-9_-]+)/)![1]!;
    await request(app).post('/api/v1/auth/password/reset').set(H).send({ token: rt, password: 'brand new password 1' }).expect(204);
    expect((await pool.query("SELECT email_verified_at FROM users WHERE email='resetverify@example.com'")).rows[0].email_verified_at).not.toBeNull();
  });

  it('USR-013: TOTP matches RFC test vectors; enrolment, two-step sign-in, replay blocking, recovery codes and disabling', async () => {
    const rfc = Buffer.from('12345678901234567890');
    expect([0, 1, 2, 9].map((c) => hotp(rfc, c))).toEqual(['755224', '287082', '359152', '520489']);
    expect(base32Decode(base32Encode(rfc)).equals(rfc)).toBe(true);
    const p = await reg('twostep', 1990).expect(201);
    const setup = await request(app).post('/api/v1/me/mfa/setup').set(H).set(auth(p.body.token)).expect(200);
    expect(setup.body.otpauthUri).toMatch(/^otpauth:\/\/totp\/Joyloop:twostep%40example\.com\?secret=[A-Z2-7]+/);
    expect((await pool.query('SELECT mfa_secret FROM users WHERE id=$1', [p.body.user.id])).rows[0].mfa_secret).not.toContain(setup.body.secret); // encrypted at rest
    await request(app).post('/api/v1/me/mfa/enable').set(H).set(auth(p.body.token)).send({ code: '000000' }).expect(400);
    const en = await request(app).post('/api/v1/me/mfa/enable').set(H).set(auth(p.body.token)).send({ code: codeFor(setup.body.secret) }).expect(200);
    expect(en.body.recoveryCodes).toHaveLength(8);
    // Sign-in now needs a second step; the password alone signs nothing in.
    const step1 = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'twostep@example.com', password: 'twostep password 123' }).expect(200);
    expect(step1.body).toMatchObject({ mfaRequired: true });
    expect(step1.body.token).toBeUndefined();
    await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: step1.body.challenge, code: '123456' }).expect(401);
    // The code used to enable is already spent (replay protection), so use the next step.
    const ok = await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: step1.body.challenge, code: codeFor(setup.body.secret, 1) }).expect(200);
    expect(ok.body.token).toBeTruthy();
    await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: step1.body.challenge, code: codeFor(setup.body.secret, 1) }).expect(400); // challenge used
    // Recovery code works once.
    const s2 = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'twostep@example.com', password: 'twostep password 123' }).expect(200);
    await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: s2.body.challenge, code: en.body.recoveryCodes[0] }).expect(200);
    const s3 = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'twostep@example.com', password: 'twostep password 123' }).expect(200);
    await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: s3.body.challenge, code: en.body.recoveryCodes[0] }).expect(401);
    // Five wrong tries burn the challenge.
    for (let i = 0; i < 4; i++) await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: s3.body.challenge, code: '000001' }).expect(401);
    await request(app).post('/api/v1/auth/login/mfa').set(H).send({ challenge: s3.body.challenge, code: codeFor(setup.body.secret) }).expect(400);
    // Disable needs password and a fresh code.
    await request(app).post('/api/v1/me/mfa/disable').set(H).set(auth(ok.body.token)).send({ password: 'wrong password', code: codeFor(setup.body.secret, 1) }).expect(400);
    await pool.query('UPDATE users SET mfa_last_step=NULL WHERE id=$1', [p.body.user.id]);
    await request(app).post('/api/v1/me/mfa/disable').set(H).set(auth(ok.body.token)).send({ password: 'twostep password 123', code: codeFor(setup.body.secret) }).expect(204);
    const plain = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'twostep@example.com', password: 'twostep password 123' }).expect(200);
    expect(plain.body.token).toBeTruthy();
  });

  it('ADM-007: when required, staff need two-step sign-in before any admin endpoint', async () => {
    const adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
    config.requireStaffMfa = true;
    try {
      const r = await request(app).get('/api/v1/admin/overview').set(auth(adminToken)).expect(403);
      expect(r.body.error.code).toBe('mfa_required');
      const setup = await request(app).post('/api/v1/me/mfa/setup').set(H).set(auth(adminToken)).expect(200);
      await request(app).post('/api/v1/me/mfa/enable').set(H).set(auth(adminToken)).send({ code: codeFor(setup.body.secret) }).expect(200);
      await request(app).get('/api/v1/admin/overview').set(auth(adminToken)).expect(200);
    } finally {
      config.requireStaffMfa = false;
      await pool.query("UPDATE users SET mfa_secret=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL WHERE email='boss@example.com'");
    }
  });

  it('SEC-013: consent defaults to off, choices are recorded with the policy version and exported', async () => {
    const g = await guest(app);
    expect((await request(app).get('/api/v1/me/consent').set(auth(g.token)).expect(200)).body).toMatchObject({ analytics: false, marketing: false, decidedAt: null });
    await request(app).put('/api/v1/me/consent').set(H).set(auth(g.token)).send({ analytics: true }).expect(400);
    await request(app).put('/api/v1/me/consent').set(H).set(auth(g.token)).send({ analytics: true, marketing: false }).expect(200);
    await request(app).put('/api/v1/me/consent').set(H).set(auth(g.token)).send({ analytics: false, marketing: false }).expect(200);
    const c = await request(app).get('/api/v1/me/consent').set(auth(g.token)).expect(200);
    expect(c.body).toMatchObject({ analytics: false, current: true });
    const ex = await request(app).get('/api/v1/me/export').set(auth(g.token)).expect(200);
    expect(ex.body.consent.map((x: { analytics: boolean }) => x.analytics)).toEqual([true, false]);
  });

  it('SEC-014: security reports are accepted from anyone and readable only by admins', async () => {
    await request(app).post('/api/v1/security-reports').set(H).send({ summary: 'x', details: 'short' }).expect(400);
    const r = await request(app).post('/api/v1/security-reports').set(H).send({ summary: 'XSS in search', details: 'Steps to reproduce: open /search?q=... and observe the alert box.', contact: 'researcher at example dot com' }).expect(201);
    expect(r.body.id).toBeTruthy();
    const g = await guest(app);
    await request(app).get('/api/v1/admin/security-reports').set(auth(g.token)).expect(401);
    const adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
    const list = await request(app).get('/api/v1/admin/security-reports').set(auth(adminToken)).expect(200);
    expect(list.body.items[0]).toMatchObject({ summary: 'XSS in search', status: 'new' });
  });
});

describe('phase 3 play integrity', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken = '';
  beforeAll(async () => {
    adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });
  const serverSeed = async (id: string) => Number((await pool.query('SELECT seed FROM game_sessions WHERE id=$1', [id])).rows[0].seed);
  const reveal = (token: string, id: string, body: object) => request(app).post(`/api/v1/game-sessions/${id}/reveal`).set(H).set(auth(token)).send(body);

  /** Plays a perfect Pair Bloom run through the reveal API and finishes it. */
  async function perfectPairBloom(token: string, variant: 'sprout' | 'bloom' | 'garden', opts: { mode?: string; peeks?: number } = {}) {
    const start = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: 'pair-bloom', mode: opts.mode ?? 'ranked' }).expect(201);
    const st = pairbloom.createPairBloom(await serverSeed(start.body.sessionId), variant);
    for (let p = 0; p < (opts.peeks ?? 0); p++) await reveal(token, start.body.sessionId, { variant, action: 'peek' }).expect(200);
    const flips: number[] = [];
    const used = new Set<number>();
    st.deck.forEach((gl, i) => { if (used.has(i)) return; const j = st.deck.findIndex((h, k) => k !== i && h === gl); used.add(i); used.add(j); flips.push(i, j); pairbloom.flip(st, i); pairbloom.flip(st, j); });
    for (const f of flips) await reveal(token, start.body.sessionId, { variant, action: 'flip', index: f }).expect(200);
    await age(pool, start.body.sessionId, 30_000);
    const fin = await request(app).post(`/api/v1/game-sessions/${start.body.sessionId}/finish`).set(H).set(auth(token))
      .send({ score: st.score, durationMs: 29_000, replay: { level: variant, flips, peeks: opts.peeks ?? 0 }, assisted: (opts.peeks ?? 0) > 0 }).expect(200);
    return { start: start.body, fin: fin.body, score: st.score };
  }

  it('SCR-013: the client never gets the seed; faces come one flip at a time and the replay must match the reveals', async () => {
    const g = await guest(app);
    const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'pair-bloom' }).expect(201);
    expect(s.body).toMatchObject({ seed: 0, reveal: true, variants: ['sprout', 'bloom', 'garden'], gameVersion: '1.2' });
    const deck = pairbloom.createDeck(await serverSeed(s.body.sessionId), 'sprout');
    const r1 = await reveal(g.token, s.body.sessionId, { variant: 'sprout', action: 'flip', index: 3 }).expect(200);
    expect(r1.body.faces).toEqual([{ index: 3, face: deck[3] }]);
    await reveal(g.token, s.body.sessionId, { variant: 'sprout', action: 'flip', index: 3 }).expect(400); // same card twice
    await reveal(g.token, s.body.sessionId, { variant: 'garden', action: 'flip', index: 4 }).expect(400); // cannot switch size mid-run
    await reveal(g.token, s.body.sessionId, { variant: 'sprout', action: 'flip', index: 99 }).expect(400);
    const other = await guest(app);
    await reveal(other.token, s.body.sessionId, { variant: 'sprout', action: 'flip', index: 4 }).expect(404);
    const peek = await reveal(g.token, s.body.sessionId, { variant: 'sprout', action: 'peek' }).expect(200);
    expect(peek.body.faces).toHaveLength(12);
    // A replay that adds flips the server never revealed is rejected.
    await age(pool, s.body.sessionId, 20_000);
    const fin = await request(app).post(`/api/v1/game-sessions/${s.body.sessionId}/finish`).set(H).set(auth(g.token))
      .send({ score: 0, durationMs: 19_000, replay: { level: 'sprout', flips: [3, 4], peeks: 1 } }).expect(200);
    expect(fin.body.status).toBe('rejected');
    // Games without the capability refuse reveals.
    const gw = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    expect(gw.body.reveal).toBe(false);
    await reveal(g.token, gw.body.sessionId, { variant: 'standard', action: 'peek' }).expect(400);
  });

  it('PLY-021 / SCR-010: each variant has its own board and personal best; sessions record the game version', async () => {
    const g = await guest(app);
    const small = await perfectPairBloom(g.token, 'sprout');
    expect(small.fin).toMatchObject({ status: 'finished', variant: 'sprout', ranked: true, personalBest: small.score });
    const big = await perfectPairBloom(g.token, 'garden');
    expect(big.fin).toMatchObject({ variant: 'garden', personalBest: big.score });
    const row = await pool.query('SELECT variant, game_version FROM game_sessions WHERE id=$1', [small.start.sessionId]);
    expect(row.rows[0]).toEqual({ variant: 'sprout', game_version: '1.2' });
    const sprout = await request(app).get('/api/v1/leaderboards/pair-bloom?period=all&variant=sprout').set(auth(g.token)).expect(200);
    expect(sprout.body.me).toMatchObject({ score: small.score });
    expect(sprout.body.variants).toEqual(['sprout', 'bloom', 'garden']);
    const garden = await request(app).get('/api/v1/leaderboards/pair-bloom?period=all&variant=garden').set(auth(g.token)).expect(200);
    expect(garden.body.me).toMatchObject({ score: big.score });
    const def = await request(app).get('/api/v1/leaderboards/pair-bloom?period=all').set(auth(g.token)).expect(200);
    expect(def.body.variant).toBe('bloom');
    expect(def.body.me).toBeNull();
    await request(app).get('/api/v1/leaderboards/pair-bloom?variant=huge').expect(400);
  });

  it('PLY-021: daily runs are fixed to the default variant; challenges keep the creator\'s variant', async () => {
    const g = await guest(app);
    const d = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'pair-bloom', mode: 'daily' }).expect(201);
    expect(d.body.variant).toBe('bloom');
    await reveal(g.token, d.body.sessionId, { variant: 'sprout', action: 'flip', index: 0 }).expect(400);
    await reveal(g.token, d.body.sessionId, { variant: 'bloom', action: 'flip', index: 0 }).expect(200);
    const run = await perfectPairBloom(g.token, 'sprout');
    const ch = await request(app).post('/api/v1/challenges').set(H).set(auth(g.token)).send({ sessionId: run.start.sessionId }).expect(201);
    expect(ch.body.variant).toBe('sprout');
    const friend = await guest(app);
    const fs = await request(app).post('/api/v1/game-sessions').set(H).set(auth(friend.token)).send({ gameSlug: 'pair-bloom', challengeCode: ch.body.code }).expect(201);
    expect(fs.body).toMatchObject({ mode: 'challenge', variant: 'sprout', seed: 0 });
    await reveal(friend.token, fs.body.sessionId, { variant: 'garden', action: 'flip', index: 0 }).expect(400);
  });

  it('PLY-020: hint policy is admin-configurable; penalty mode keeps hinted runs ranked minus points', async () => {
    const g = await guest(app);
    const hinted = await perfectPairBloom(g.token, 'sprout', { peeks: 1 });
    expect(hinted.fin).toMatchObject({ assisted: true, ranked: false, hints: 1 });
    await request(app).put('/api/v1/admin/games/pair-bloom/hint-policy').set(H).set(auth(g.token)).send({ mode: 'penalty', penalty: 40, reason: 'trial' }).expect(401);
    await request(app).put('/api/v1/admin/games/pair-bloom/hint-policy').set(H).set(auth(adminToken)).send({ mode: 'penalty', penalty: 40 }).expect(400);
    await request(app).put('/api/v1/admin/games/reflex-lab/hint-policy').set(H).set(auth(adminToken)).send({ mode: 'penalty', penalty: 40, reason: 'trial' }).expect(400);
    await request(app).put('/api/v1/admin/games/pair-bloom/hint-policy').set(H).set(auth(adminToken)).send({ mode: 'penalty', penalty: 40, reason: 'trial week' }).expect(200);
    try {
      const pen = await perfectPairBloom(g.token, 'sprout', { peeks: 2 });
      expect(pen.fin).toMatchObject({ assisted: false, ranked: true, hints: 2, hintPenalty: 80, score: pen.score - 80 });
      expect(pen.fin.achievements.map((a: { id: string }) => a.id)).not.toContain('pairbloom-perfect');
      const raw = await pool.query('SELECT score, raw_score FROM game_sessions WHERE id=$1', [pen.start.sessionId]);
      expect(raw.rows[0]).toEqual({ score: pen.score - 80, raw_score: pen.score });
      const audit = await pool.query("SELECT details FROM audit_logs WHERE action='game.hint_policy' ORDER BY created_at DESC LIMIT 1");
      expect(audit.rows[0].details).toMatchObject({ reason: 'trial week', after: { mode: 'penalty', penalty: 40 } });
      expect((await request(app).get('/api/v1/games/pair-bloom').expect(200)).body.hintPolicy).toEqual({ mode: 'penalty', penalty: 40 });
    } finally {
      await request(app).put('/api/v1/admin/games/pair-bloom/hint-policy').set(H).set(auth(adminToken)).send({ mode: 'unranked', reason: 'trial over' }).expect(200);
    }
  });

  it('SCR-012: replay-verified boards accept only verified runs; plausibility games say so', async () => {
    const g = await guest(app);
    const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'glowworm' }).expect(201);
    await pool.query("UPDATE game_sessions SET status='finished', finished_at=now(), score=999999, integrity='plausible' WHERE id=$1", [s.body.sessionId]);
    const board = await request(app).get('/api/v1/leaderboards/glowworm?period=all&limit=100').set(auth(g.token)).expect(200);
    expect(board.body.me).toBeNull();
    expect(board.body.entries.some((e: { score: number }) => e.score === 999999)).toBe(false);
    const reflex = await request(app).get('/api/v1/leaderboards/reflex-lab?period=all').expect(200);
    expect(reflex.body.rules).toMatch(/plausibility/);
  });

  it('SCR-009: staff can remove a score; the player appeals; a reinstated score returns as reviewed', async () => {
    const g = await guest(app);
    const reg = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear: 1990, email: 'appeal@example.com', password: 'correct horse battery', username: 'appealer' }).expect(201);
    const token = reg.body.token as string;
    const { start, run } = await playVerifiedGlowworm(token);
    const lb = () => request(app).get('/api/v1/leaderboards/glowworm?period=all&limit=100').set(auth(token)).expect(200);
    expect((await lb()).body.me).toMatchObject({ score: run.score });
    await request(app).post(`/api/v1/admin/scores/${start.sessionId}/remove`).set(H).set(auth(token)).send({ reason: 'nope' }).expect(403);
    await request(app).post(`/api/v1/admin/scores/${start.sessionId}/remove`).set(H).set(auth(adminToken)).send({ reason: 'impossible route' }).expect(200);
    await request(app).post(`/api/v1/admin/scores/${start.sessionId}/remove`).set(H).set(auth(adminToken)).send({ reason: 'again' }).expect(400);
    expect((await lb()).body.me).toBeNull();
    const notes = await request(app).get('/api/v1/me/notifications').set(auth(token)).expect(200);
    expect(notes.body.items[0].body).toContain('impossible route');
    const unc = await request(app).get('/api/v1/me/scores/uncounted').set(auth(token)).expect(200);
    expect(unc.body.scores[0]).toMatchObject({ id: start.sessionId, status: 'removed', reason: 'impossible route', canAppeal: true });
    await request(app).post(`/api/v1/me/scores/${start.sessionId}/appeal`).set(H).set(auth(token)).send({ message: 'short' }).expect(400);
    await request(app).post(`/api/v1/me/scores/${start.sessionId}/appeal`).set(H).set(auth(g.token)).send({ message: 'I really did play this run myself.' }).expect(401);
    await request(app).post(`/api/v1/me/scores/${start.sessionId}/appeal`).set(H).set(auth(token)).send({ message: 'I really did play this run myself.' }).expect(201);
    await request(app).post(`/api/v1/me/scores/${start.sessionId}/appeal`).set(H).set(auth(token)).send({ message: 'I really did play this run myself.' }).expect(409);
    const appeals = await request(app).get('/api/v1/admin/appeals').set(auth(adminToken)).expect(200);
    expect(appeals.body.appeals.find((a: { sessionId: string }) => a.sessionId === start.sessionId)).toMatchObject({ why: 'impossible route', message: 'I really did play this run myself.' });
    await request(app).post(`/api/v1/admin/appeals/${start.sessionId}/resolve`).set(H).set(auth(adminToken)).send({ decision: 'reinstated', resolution: 'Route checked, it is possible.' }).expect(200);
    await request(app).post(`/api/v1/admin/appeals/${start.sessionId}/resolve`).set(H).set(auth(adminToken)).send({ decision: 'upheld', resolution: 'changed my mind' }).expect(400);
    expect((await lb()).body.me).toMatchObject({ score: run.score, integrity: 'reviewed' });
    const audit = await pool.query("SELECT action FROM audit_logs WHERE target=$1 ORDER BY created_at", [`session:${start.sessionId}`]);
    expect(audit.rows.map((r) => r.action)).toEqual(['score.remove', 'appeal.resolve']);
    // Rejected runs can be appealed too.
    const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: 'glowworm' }).expect(201);
    const rej = await request(app).post(`/api/v1/game-sessions/${s.body.sessionId}/finish`).set(H).set(auth(token)).send({ score: 5000, durationMs: 1000, replay: { moves: [] } }).expect(200);
    expect(rej.body.status).toBe('rejected');
    await request(app).post(`/api/v1/me/scores/${s.body.sessionId}/appeal`).set(H).set(auth(token)).send({ message: 'My connection dropped near the end.' }).expect(201);
    await request(app).post(`/api/v1/admin/appeals/${s.body.sessionId}/resolve`).set(H).set(auth(adminToken)).send({ decision: 'upheld', resolution: 'The replay did not match the score.' }).expect(200);
    const after = await request(app).get('/api/v1/me/scores/uncounted').set(auth(token)).expect(200);
    expect(after.body.scores.find((x: { id: string }) => x.id === s.body.sessionId)).toMatchObject({ appeal: { status: 'upheld' }, canAppeal: false });
  });

  it('SCR-009: a board reset keeps the old standings as a past board; weekly boards are snapshotted', async () => {
    const g = await guest(app);
    const { run } = await playVerifiedGlowworm(g.token);
    const before = await request(app).get('/api/v1/leaderboards/glowworm?period=all&limit=100').set(auth(g.token)).expect(200);
    expect(before.body.me).toMatchObject({ score: run.score });
    await request(app).post('/api/v1/admin/leaderboards/glowworm/reset').set(H).set(auth(adminToken)).send({}).expect(400);
    const r = await request(app).post('/api/v1/admin/leaderboards/glowworm/reset').set(H).set(auth(adminToken)).send({ reason: 'season start' }).expect(200);
    expect(r.body.variant).toBe('standard');
    const after = await request(app).get('/api/v1/leaderboards/glowworm?period=all&limit=100').set(auth(g.token)).expect(200);
    expect(after.body.entries).toEqual([]);
    expect(after.body.resetAt).toBeTruthy();
    const hist = await request(app).get('/api/v1/leaderboards/glowworm/history').expect(200);
    expect(hist.body.snapshots[0].key).toBe(r.body.snapshot);
    expect(hist.body.snapshots[0].entries.length).toBe(before.body.totalPlayers > 20 ? 20 : before.body.totalPlayers);
    // A run from last week appears in last week's snapshot the first time this week's board is opened.
    const sp = await request(app).post('/api/v1/game-sessions').set(H).set(auth(g.token)).send({ gameSlug: 'sprint-sums' }).expect(201);
    await pool.query("UPDATE game_sessions SET status='finished', score=77, integrity='verified', started_at=date_trunc('week', now()) - interval '2 days', finished_at=date_trunc('week', now()) - interval '2 days' WHERE id=$1", [sp.body.sessionId]);
    await request(app).get('/api/v1/leaderboards/sprint-sums?period=weekly').expect(200);
    const sh = await request(app).get('/api/v1/leaderboards/sprint-sums/history').expect(200);
    const week = sh.body.snapshots.find((x: { key: string }) => x.key.startsWith('week-'));
    expect(week.entries.some((e: { score: number }) => e.score === 77)).toBe(true);
  });

  it('PLY-026: three save slots, an active slot, labels, export and import', async () => {
    const g = await guest(app);
    const put = (body: object) => request(app).put('/api/v1/me/saves/glowworm').set(H).set(auth(g.token)).send(body);
    await put({ data: { best: 1 }, expectedVersion: 0 }).expect(200);
    await put({ data: { best: 2 }, expectedVersion: 0, slot: 2 }).expect(200);
    expect((await request(app).get('/api/v1/me/saves/glowworm').set(auth(g.token)).expect(200)).body).toMatchObject({ data: { best: 1 }, slot: 1 });
    await request(app).put('/api/v1/me/saves/glowworm/active').set(H).set(auth(g.token)).send({ slot: 2 }).expect(200);
    expect((await request(app).get('/api/v1/me/saves/glowworm').set(auth(g.token)).expect(200)).body).toMatchObject({ data: { best: 2 }, slot: 2 });
    await request(app).patch('/api/v1/me/saves/glowworm/slots/2').set(H).set(auth(g.token)).send({ label: 'Speed run' }).expect(200);
    await request(app).patch('/api/v1/me/saves/glowworm/slots/3').set(H).set(auth(g.token)).send({ label: 'Empty' }).expect(404);
    const slots = await request(app).get('/api/v1/me/saves/glowworm/slots').set(auth(g.token)).expect(200);
    expect(slots.body.active).toBe(2);
    expect(slots.body.slots.map((s: { used: boolean; label: string | null }) => [s.used, s.label])).toEqual([[true, null], [true, 'Speed run'], [false, null]]);
    const ex = await request(app).get('/api/v1/me/saves/glowworm/export').set(auth(g.token)).expect(200);
    expect(ex.headers['content-disposition']).toContain('joyloop-glowworm-saves.json');
    expect(ex.body).toMatchObject({ format: 'joyloop-save', v: 1, game: 'glowworm' });
    expect(ex.body.slots).toHaveLength(2);
    await request(app).post('/api/v1/me/saves/sprint-sums/import').set(H).set(auth(g.token)).send({ slot: 1, file: ex.body }).expect(400); // wrong game
    await request(app).post('/api/v1/me/saves/glowworm/import').set(H).set(auth(g.token)).send({ slot: 3, file: { ...ex.body, format: 'other' } }).expect(400);
    await request(app).post('/api/v1/me/saves/glowworm/import').set(H).set(auth(g.token)).send({ slot: 3, file: ex.body, fromSlot: 2 }).expect(200);
    expect((await request(app).get('/api/v1/me/saves/glowworm?slot=3').set(auth(g.token)).expect(200)).body).toMatchObject({ data: { best: 2 }, slot: 3 });
    const all = await request(app).get('/api/v1/me/export').set(auth(g.token)).expect(200);
    expect(all.body.saves.filter((s: { slug: string }) => s.slug === 'glowworm')).toHaveLength(3);
  });
});

describe('phase 3 new originals (STU-007)', () => {
  const H = { 'x-h5-client': 'web' };
  const start = async (token: string, slug: string, mode = 'ranked') => (await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: slug, mode }).expect(201)).body;
  const seedOf = async (id: string) => Number((await pool.query('SELECT seed FROM game_sessions WHERE id=$1', [id])).rows[0].seed);
  const finish = (token: string, id: string, body: object) => request(app).post(`/api/v1/game-sessions/${id}/finish`).set(H).set(auth(token)).send(body).expect(200);

  it('Mine Meadow: patches come from the server, the server times and scores the run, the client\'s score is ignored', async () => {
    const g = await guest(app);
    const s = await start(g.token, 'mine-meadow');
    expect(s).toMatchObject({ seed: 0, reveal: true, variants: ['small', 'large'] });
    const seed = await seedOf(s.sessionId);
    const r1 = await request(app).post(`/api/v1/game-sessions/${s.sessionId}/reveal`).set(H).set(auth(g.token)).send({ variant: 'small', action: 'flip', index: 40 }).expect(200);
    const local = minemeadow.createMeadow('small');
    const opened = minemeadow.openPatch(local, seed, 40)!;
    expect(r1.body.faces.map((f: { index: number }) => f.index).sort()).toEqual(opened.slice().sort());
    await request(app).post(`/api/v1/game-sessions/${s.sessionId}/reveal`).set(H).set(auth(g.token)).send({ variant: 'small', action: 'peek' }).expect(400);
    const field = local.field!;
    for (let i = 0; i < field.length; i++) {
      if (field[i] === minemeadow.THISTLE || local.open[i]) continue;
      minemeadow.openPatch(local, seed, i);
      await request(app).post(`/api/v1/game-sessions/${s.sessionId}/reveal`).set(H).set(auth(g.token)).send({ variant: 'small', action: 'flip', index: i }).expect(200);
    }
    expect(local.won).toBe(true);
    // Make the run take 100 server seconds so the time bonus is predictable.
    await pool.query("UPDATE game_sessions SET reveal_log = jsonb_set(reveal_log, '{t0}', to_jsonb((reveal_log->>'t1')::bigint - 100000)) WHERE id=$1", [s.sessionId]);
    const fin = await finish(g.token, s.sessionId, { score: 999999, durationMs: 1000, replay: { size: 'small', opens: [] } });
    expect(fin.body).toMatchObject({ status: 'finished', integrity: 'verified', variant: 'small', score: minemeadow.meadowScore(local, 100) });
    expect(fin.body.achievements.map((a: { id: string }) => a.id)).toContain('meadow-clear');
    // Hitting a thistle scores only the opened patches.
    const s2 = await start(g.token, 'mine-meadow');
    const seed2 = await seedOf(s2.sessionId);
    const f2 = minemeadow.createField(seed2, 'large', 0);
    await request(app).post(`/api/v1/game-sessions/${s2.sessionId}/reveal`).set(H).set(auth(g.token)).send({ variant: 'large', action: 'flip', index: 0 }).expect(200);
    const boom = await request(app).post(`/api/v1/game-sessions/${s2.sessionId}/reveal`).set(H).set(auth(g.token)).send({ variant: 'large', action: 'flip', index: f2.indexOf(minemeadow.THISTLE) }).expect(200);
    expect(boom.body.faces.filter((f: { face: number }) => f.face === minemeadow.THISTLE)).toHaveLength(minemeadow.MEADOW.large.thistles);
    const fin2 = await finish(g.token, s2.sessionId, { score: 5, durationMs: 1000 });
    expect(fin2.body).toMatchObject({ status: 'finished', variant: 'large' });
    expect(fin2.body.achievements.map((a: { id: string }) => a.id)).not.toContain('meadow-clear');
    // Finishing without playing is not counted.
    const s3 = await start(g.token, 'mine-meadow');
    expect((await finish(g.token, s3.sessionId, { score: 5000, durationMs: 1000 })).body.status).toBe('rejected');
  });

  it('Orchard Merge: verified by replaying the moves; a forged score is rejected', async () => {
    const g = await guest(app);
    const s = await start(g.token, 'orchard-merge');
    const st = orchard.createOrchard(s.seed);
    const moves: orchard.Move[] = [];
    for (let k = 0; k < 40; k++) {
      const m = (['L', 'D', 'R', 'U'] as orchard.Move[]).find((x) => orchard.slide({ ...st, grid: st.grid.slice(), rng: () => 0 }, x));
      if (!m || st.over) break;
      orchard.slide(st, m); moves.push(m);
    }
    await age(pool, s.sessionId, 20_000);
    const bad = await finish(g.token, s.sessionId, { score: st.score + 100, durationMs: 19_000, replay: { moves } });
    expect(bad.body.status).toBe('rejected');
    const s2 = await start(g.token, 'orchard-merge');
    const st2 = orchard.createOrchard(s2.seed);
    const m2: orchard.Move[] = [];
    for (let k = 0; k < 40; k++) {
      const m = (['L', 'D', 'R', 'U'] as orchard.Move[]).find((x) => orchard.slide({ ...st2, grid: st2.grid.slice(), rng: () => 0 }, x));
      if (!m || st2.over) break;
      orchard.slide(st2, m); m2.push(m);
    }
    await age(pool, s2.sessionId, 20_000);
    const ok = await finish(g.token, s2.sessionId, { score: st2.score, durationMs: 19_000, replay: { moves: m2 } });
    expect(ok.body).toMatchObject({ status: 'finished', integrity: 'verified', score: st2.score, ranked: true });
  });

  it('Stack Four: the server replays the computer; easy and hard rank separately', async () => {
    const g = await guest(app);
    const s = await start(g.token, 'stack-four');
    const st = stackfour.createStack(s.seed, 'easy');
    const cols: number[] = [];
    while (!st.winner) {
      const c = [3, 2, 4, 1, 5, 0, 6].find((x) => stackfour.dropRow(st.board, x) >= 0)!;
      stackfour.drop(st, c); cols.push(c);
      if (!st.winner) stackfour.drop(st, stackfour.computerMove(st));
    }
    await age(pool, s.sessionId, 30_000);
    const fin = await finish(g.token, s.sessionId, { score: stackfour.stackScore(st), durationMs: 29_000, replay: { level: 'easy', cols } });
    expect(fin.body).toMatchObject({ status: 'finished', integrity: 'verified', variant: 'easy', score: stackfour.stackScore(st) });
    const s2 = await start(g.token, 'stack-four');
    await age(pool, s2.sessionId, 30_000);
    const forged = await finish(g.token, s2.sessionId, { score: 3000, durationMs: 29_000, replay: { level: 'hard', cols: [3, 3, 3, 3] } });
    expect(forged.body.status).toBe('rejected');
    const easy = await request(app).get('/api/v1/leaderboards/stack-four?period=all&variant=easy').set(auth(g.token)).expect(200);
    const hard = await request(app).get('/api/v1/leaderboards/stack-four?period=all').set(auth(g.token)).expect(200);
    expect(hard.body.variant).toBe('hard');
    if (fin.body.score > 0) expect(easy.body.me).toMatchObject({ score: fin.body.score });
    expect(hard.body.me).toBeNull();
  });
});

describe('analytics and experiments', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken = '';
  beforeAll(async () => { adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token; });
  const ev = (name: string, props: object, id = crypto.randomUUID(), at = new Date().toISOString()) => ({ id, name, props, at, path: '/games' });

  it('ANA-001: events need consent, are validated against the taxonomy, de-duplicated, erased on withdrawal and purged after retention', async () => {
    const g = await guest(app);
    const send = (events: object[]) => request(app).post('/api/v1/events').set(H).set(auth(g.token)).send({ events }).expect(202);
    expect((await send([ev('page_view', { section: 'games' })])).body).toMatchObject({ stored: 0, consent: false });
    await request(app).put('/api/v1/me/consent').set(H).set(auth(g.token)).send({ analytics: true, marketing: false }).expect(200);
    const dup = crypto.randomUUID();
    const r = await send([ev('page_view', { section: 'games' }, dup), ev('page_view', { section: 'games' }, dup), ev('game_open', { game: 'glowworm' }),
      ev('search', { query: 'my email is x@y.z' }), ev('page_view', { section: 'games' }, crypto.randomUUID(), '2020-01-01T00:00:00Z')]);
    expect(r.body).toMatchObject({ stored: 2, duplicate: 1, dropped: 2, consent: true });
    await request(app).post('/api/v1/events').set(H).set(auth(g.token)).send({ events: [{ ...ev('page_view', { section: 'games' }), name: 'mouse_move' }] }).expect(400);
    await request(app).post('/api/v1/events').set(H).set(auth(g.token)).send({ events: [{ ...ev('page_view', { section: 'games' }), path: '/search?q=secret' }] }).expect(400);
    expect((await request(app).get('/api/v1/me/export').set(auth(g.token)).expect(200)).body.analyticsEvents).toHaveLength(2);
    // Retention: anything older than the limit is purged.
    const { purgeExpired } = await import('../src/services/analytics');
    await pool.query("UPDATE analytics_events SET occurred_at = now() - interval '400 days' WHERE user_id=$1 AND name='game_open'", [g.id]);
    expect(await purgeExpired(pool)).toBeGreaterThanOrEqual(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM analytics_events WHERE user_id=$1', [g.id])).rows[0].n).toBe(1);
    const off = await request(app).put('/api/v1/me/consent').set(H).set(auth(g.token)).send({ analytics: false, marketing: false }).expect(200);
    expect(off.body.erasedEvents).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM analytics_events WHERE user_id=$1', [g.id])).rows[0].n).toBe(0);
  });

  it('ANA-002: the dashboard reports active players, load success, conversion, finish rate and retention from real data', async () => {
    const g = await guest(app);
    await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'glowworm', ok: true, ms: 420 }).expect(204);
    await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'glowworm', ok: false, ms: 15000 }).expect(204);
    await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'nope!', ok: true, ms: 1 }).expect(400);
    await playVerifiedGlowworm(g.token);
    await request(app).get('/api/v1/admin/analytics').set(auth(g.token)).expect(401);
    const d = await request(app).get('/api/v1/admin/analytics?days=7').set(auth(adminToken)).expect(200);
    expect(d.body.active.dau).toBeGreaterThanOrEqual(1);
    expect(d.body.active.mau).toBeGreaterThanOrEqual(d.body.active.wau);
    expect(d.body.loadSuccess).toBeGreaterThan(0);
    expect(d.body.loadSuccess).toBeLessThan(100);
    expect(d.body.daily).toHaveLength(7);
    expect(d.body.daily[0].started).toBeGreaterThanOrEqual(1);
    const gw = d.body.loadsByGame.find((x: { game: string }) => x.game === 'glowworm');
    expect(gw).toMatchObject({ ok: expect.any(Number), failed: expect.any(Number) });
    expect(gw.failed).toBeGreaterThanOrEqual(1);
    expect(d.body.retention).toHaveProperty('d1');
    // Day-1 retention counts a player who came back the next day.
    const r = await guest(app);
    await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,started_at) SELECT $1, id, 'ranked', 1, now() - interval '3 days' FROM games WHERE slug='glowworm'`, [r.id]);
    await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,started_at) SELECT $1, id, 'ranked', 1, now() - interval '2 days' FROM games WHERE slug='glowworm'`, [r.id]);
    const d2 = await request(app).get('/api/v1/admin/analytics?days=7').set(auth(adminToken)).expect(200);
    expect(d2.body.retention.d1Eligible).toBeGreaterThanOrEqual(1);
    expect(d2.body.retention.d1).toBeGreaterThan(0);
  });

  it('ANA-003: experiments assign stable variants, are audited, and stop themselves when the guardrail is breached', async () => {
    const body = { key: 'e2e-start-button', description: 'Bigger start button', variants: [{ key: 'control', weight: 50 }, { key: 'big', weight: 50 }], guardrail: { metric: 'finish_rate', maxDrop: 0.2, minSample: 10 }, reason: 'test' };
    await request(app).post('/api/v1/admin/experiments').set(H).set(auth(adminToken)).send({ ...body, variants: [{ key: 'big', weight: 50 }, { key: 'control', weight: 50 }] }).expect(400);
    await request(app).post('/api/v1/admin/experiments').set(H).set(auth(adminToken)).send(body).expect(201);
    await request(app).post('/api/v1/admin/experiments').set(H).set(auth(adminToken)).send(body).expect(409);
    const g = await guest(app);
    expect((await request(app).get('/api/v1/experiments/e2e-start-button').set(auth(g.token)).expect(200)).body).toMatchObject({ variant: 'control', running: false });
    await request(app).post('/api/v1/admin/experiments/e2e-start-button/start').set(H).set(auth(adminToken)).send({ reason: 'go live' }).expect(200);
    const players = await Promise.all(Array.from({ length: 40 }, () => guest(app)));
    const assigned: Record<string, string[]> = { control: [], big: [] };
    for (const p of players) {
      const a = (await request(app).get('/api/v1/experiments/e2e-start-button').set(auth(p.token)).expect(200)).body.variant as string;
      const again = (await request(app).get('/api/v1/experiments/e2e-start-button').set(auth(p.token)).expect(200)).body.variant;
      expect(again).toBe(a);
      assigned[a]!.push(p.id);
    }
    expect(assigned.control!.length).toBeGreaterThan(5);
    expect(assigned.big!.length).toBeGreaterThan(5);
    // Control finishes everything; the new variant abandons most runs.
    const runs = async (ids: string[], finishShare: number) => {
      for (const [i, id] of ids.entries()) for (let k = 0; k < 2; k++) {
        await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,integrity) SELECT $1, id, 'ranked', 1, $2, now(), 1, 'verified' FROM games WHERE slug='glowworm'`, [id, i / ids.length < finishShare ? 'finished' : 'started']);
      }
    };
    await runs(assigned.control!, 1);
    await runs(assigned.big!, 0.3);
    const res = await request(app).get('/api/v1/admin/experiments/e2e-start-button/results').set(auth(adminToken)).expect(200);
    expect(res.body.status).toBe('stopped');
    expect(res.body.breaches).toEqual(['big']);
    expect(res.body.stopReason).toMatch(/Guardrail breached/);
    expect((await request(app).get('/api/v1/experiments/e2e-start-button').set(auth(players[0]!.token)).expect(200)).body).toMatchObject({ variant: 'control', running: false });
    const audit = await pool.query("SELECT action FROM audit_logs WHERE target='experiment:e2e-start-button' ORDER BY created_at");
    expect(audit.rows.map((x) => x.action)).toEqual(['experiment.create', 'experiment.start', 'experiment.guardrail_stop']);
  });
});

describe('documentation deliverables', () => {
  const doc = (p: string) => readFileSync(new URL(`../../../docs/${p}`, import.meta.url), 'utf8');
  it('STU-012: every original has a design document section, and there is an IP roadmap', async () => {
    const { ORIGINAL_GAMES } = await import('../src/catalogue');
    const gdd = doc('games/GAME_DESIGN.md');
    for (const g of ORIGINAL_GAMES) expect(gdd, g.title).toMatch(new RegExp(`^## ${g.title}`, 'm'));
    expect(gdd).toMatch(/^## IP roadmap/m);
  });

  it('BUS-006: the experiments plan states hypotheses, metrics, sample sizes, guardrails and a results log, and claims no results', () => {
    const d = doc('business/DEMAND_EXPERIMENTS.md');
    const rows = d.split('\n').filter((l) => /^\| E\d+ \|/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const r of rows) expect(r.split('|').filter((c) => c.trim()).length, r).toBe(7);
    expect(d).toMatch(/Guardrail/);
    expect(d).toMatch(/## Results log/);
    expect(d).toMatch(/No experiments have run yet/);
  });

  it('OPS-008: the launch plan has stages with approval gates, channel plans with limits, and no spend without approval', () => {
    const d = doc('marketing/LAUNCH_PLAN.md');
    expect(d).toMatch(/## Launch stages/);
    expect(d).toMatch(/## Channel plans/);
    for (const ch of ['Search (SEO)', 'Newsletter', 'Communities', 'Press and creators']) expect(d).toContain(ch);
    expect(d).toMatch(/What we never do/);
    expect(d).toMatch(/Zero by default/);
  });
});

describe('backups and restore (SEC-015)', () => {
  it('a backup restores into an empty database with identical data; bad checksums and non-empty targets are refused', async () => {
    const { TEST_DB } = await import('./helpers');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(`${tmpdir()}/joyloop-backup-`);
    const root = new URL('../../../', import.meta.url).pathname;
    const file = execFileSync('bash', [`${root}scripts/backup.sh`], { env: { ...process.env, DATABASE_URL: TEST_DB, BACKUP_DIR: dir } }).toString().trim();
    const name = `h5restore_${Date.now()}`;
    await pool.query(`CREATE DATABASE ${name}`);
    const target = TEST_DB.replace(/\/[^/?]+(\?|$)/, `/${name}$1`);
    const restoreTo = (f: string, extra: Record<string, string> = {}) => execFileSync('bash', [`${root}scripts/restore.sh`, f], { env: { ...process.env, TARGET_DATABASE_URL: target, ...extra }, stdio: 'pipe' });
    const other = new (pool.constructor as typeof import('pg').Pool)({ connectionString: target });
    try {
      restoreTo(file);
      for (const t of ['users', 'games', 'game_sessions', 'reward_ledger', 'audit_logs', 'saves', 'schema_migrations']) {
        const a = (await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
        const b = (await other.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
        expect(b, t).toBe(a);
      }
      // Refuses to overwrite a database that already has tables.
      expect(() => restoreTo(file)).toThrow();
      // Refuses a dump whose checksum does not match.
      writeFileSync(`${file}.sha256`, '0'.repeat(64));
      expect(() => restoreTo(file, { RESTORE_FORCE: '1' })).toThrow();
    } finally {
      await other.end();
      await pool.query(`DROP DATABASE IF EXISTS ${name}`);
    }
  });
});

describe('support centre (OPS-005)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken = '';
  beforeAll(async () => { adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token; });

  it('OPS-005: players open structured bug reports, staff triage and reply (audited, player notified), and data rights cover tickets', async () => {
    const g = await guest(app);
    const P = (path: string) => request(app).post(`/api/v1${path}`).set(H).set(auth(g.token));
    // A bug needs the structured fields.
    await P('/support/tickets').send({ category: 'bug', subject: 'Board froze', message: 'It stopped responding' }).expect(400);
    await P('/support/tickets').send({ category: 'bug', subject: 'Board froze', message: 'It stopped', game: 'no-such-game', bug: { steps: 'open it', actual: 'froze' } }).expect(404);
    const t = await P('/support/tickets').send({ category: 'bug', subject: 'Board froze', message: 'The board stopped responding after a merge.', game: 'glowworm',
      bug: { steps: 'Open, play 2 minutes', expected: 'Keeps running', actual: 'Froze', device: { browser: 'Test/1.0', os: 'Linux', viewport: '1280x720', lite: false, online: true } } }).expect(201);
    const privacy = await P('/support/tickets').send({ category: 'privacy', subject: 'Delete my data', message: 'Please explain what you keep.' }).expect(201);
    const mine = await request(app).get('/api/v1/support/tickets').set(auth(g.token)).expect(200);
    expect(mine.body.tickets).toHaveLength(2);
    expect(mine.body.tickets.find((x: { id: string }) => x.id === privacy.body.id).priority).toBe('high');
    // Another player cannot see it.
    const other = await guest(app);
    await request(app).get(`/api/v1/support/tickets/${t.body.id}`).set(auth(other.token)).expect(404);
    await request(app).post(`/api/v1/support/tickets/${t.body.id}/messages`).set(H).set(auth(other.token)).send({ body: 'hi' }).expect(404);
    // Staff only.
    await request(app).get('/api/v1/admin/support').set(auth(g.token)).expect(401);
    const q = await request(app).get('/api/v1/admin/support?status=open').set(auth(adminToken)).expect(200);
    const row = q.body.tickets.find((x: { id: string }) => x.id === t.body.id);
    expect(row).toMatchObject({ category: 'bug', game: 'glowworm', guest: true, messages: 1, bug: { device: { viewport: '1280x720' } } });
    expect(q.body.tickets.findIndex((x: { id: string }) => x.id === privacy.body.id)).toBeLessThan(q.body.tickets.findIndex((x: { id: string }) => x.id === t.body.id));
    await request(app).post(`/api/v1/admin/support/${t.body.id}/reply`).set(H).set(auth(adminToken)).send({ body: 'Thanks, we reproduced it. A fix is coming.' }).expect(200);
    const view = await request(app).get(`/api/v1/support/tickets/${t.body.id}`).set(auth(g.token)).expect(200);
    expect(view.body.ticket.status).toBe('waiting');
    expect(view.body.messages.map((m: { staff: boolean; author: string }) => [m.staff, m.author])).toEqual([[false, expect.any(String)], [true, 'Joyloop support']]);
    const notes = await request(app).get('/api/v1/me/notifications').set(auth(g.token)).expect(200);
    expect(JSON.stringify(notes.body)).toContain('Support replied');
    // A player reply reopens it.
    await P(`/support/tickets/${t.body.id}/messages`).send({ body: 'Still happens on my phone.' }).expect(201);
    expect((await request(app).get(`/api/v1/support/tickets/${t.body.id}`).set(auth(g.token))).body.ticket.status).toBe('open');
    // Status / priority changes need a reason and are audited.
    await request(app).patch(`/api/v1/admin/support/${t.body.id}`).set(H).set(auth(adminToken)).send({ status: 'resolved' }).expect(400);
    await request(app).patch(`/api/v1/admin/support/${t.body.id}`).set(H).set(auth(adminToken)).send({ status: 'resolved', priority: 'low', reason: 'fixed in 1.2' }).expect(200);
    const audits = await pool.query("SELECT action FROM audit_logs WHERE target=$1 ORDER BY id", [`ticket:${t.body.id}`]);
    expect(audits.rows.map((a) => a.action)).toEqual(['support.reply', 'support.update']);
    // Export includes tickets; a guest reset removes them.
    const ex = await request(app).get('/api/v1/me/export').set(auth(g.token)).expect(200);
    expect(ex.body.supportRequests).toHaveLength(2);
    expect(ex.body.supportRequests[0].messages.length).toBeGreaterThanOrEqual(1);
    await P('/me/reset').expect(204);
    expect((await pool.query('SELECT count(*)::int AS n FROM support_tickets WHERE user_id=$1', [g.id])).rows[0].n).toBe(0);
  });
});

describe('admin tools (ADM-009)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken = '';
  beforeAll(async () => { adminToken = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token; });
  const A = () => auth(adminToken);

  it('ADM-009: deleted collections and banners go to a trash and can be restored or purged', async () => {
    await request(app).post('/api/v1/admin/collections').set(H).set(A()).send({ slug: 'trash-me', title: 'Trash me', reason: 'trash test' }).expect(201);
    await request(app).get('/api/v1/collections/trash-me').expect(200);
    await request(app).delete('/api/v1/admin/collections/trash-me').set(H).set(A()).send({ reason: 'no longer needed' }).expect(204);
    await request(app).get('/api/v1/collections/trash-me').expect(404);
    await request(app).post('/api/v1/admin/collections').set(H).set(A()).send({ slug: 'trash-me', title: 'Again', reason: 'recreate' }).expect(409);
    const b = await request(app).post('/api/v1/admin/banners').set(H).set(A()).send({ title: 'Trash banner', reason: 'trash test' }).expect(201);
    await request(app).delete(`/api/v1/admin/banners/${b.body.id}`).set(H).set(A()).send({ reason: 'ended' }).expect(204);
    expect((await request(app).get('/api/v1/banners')).body.items.map((x: { title: string }) => x.title)).not.toContain('Trash banner');
    const trash = await request(app).get('/api/v1/admin/trash').set(A()).expect(200);
    expect(trash.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'collection', id: 'trash-me', title: 'Trash me', deletedBy: expect.any(String) }),
      expect.objectContaining({ kind: 'banner', id: b.body.id, title: 'Trash banner' })]));
    await request(app).post('/api/v1/admin/trash/collection/trash-me/restore').set(H).set(A()).send({}).expect(400);
    await request(app).post('/api/v1/admin/trash/collection/trash-me/restore').set(H).set(A()).send({ reason: 'deleted by mistake' }).expect(200);
    await request(app).get('/api/v1/collections/trash-me').expect(200);
    await request(app).delete(`/api/v1/admin/trash/banner/${b.body.id}`).set(H).set(A()).send({ reason: 'purge' }).expect(204);
    expect((await pool.query('SELECT count(*)::int AS n FROM banners WHERE id=$1', [b.body.id])).rows[0].n).toBe(0);
    await request(app).post(`/api/v1/admin/trash/banner/${b.body.id}/restore`).set(H).set(A()).send({ reason: 'too late' }).expect(404);
    const audit = (await pool.query("SELECT action FROM audit_logs WHERE target IN ('collection:trash-me', $1) ORDER BY id", [`banner:${b.body.id}`])).rows.map((x) => x.action);
    expect(audit).toEqual(['collection.create', 'collection.delete', 'banner.create', 'banner.delete', 'collection.restore', 'banner.purge']);
  });

  it('ADM-009: settings keep a version history and roll back to an earlier version (validated and audited)', async () => {
    const start = (await request(app).get('/api/v1/admin/settings/badges').set(A()).expect(200)).body;
    await request(app).put('/api/v1/admin/settings/badges').set(H).set(A()).send({ ...start, newDays: 7, reason: 'shorter new badge' }).expect(200);
    await request(app).put('/api/v1/admin/settings/badges').set(H).set(A()).send({ ...start, newDays: 3, reason: 'even shorter' }).expect(200);
    const hist = (await request(app).get('/api/v1/admin/settings/badges/history').set(A()).expect(200)).body.items;
    expect(hist[0]).toMatchObject({ current: true, value: { newDays: 3 }, reason: 'even shorter' });
    const original = hist.find((h: { value: { newDays: number } }) => h.value.newDays === start.newDays);
    expect(original).toBeTruthy();
    await request(app).post('/api/v1/admin/settings/badges/rollback').set(H).set(A()).send({ version: original.version }).expect(400);
    await request(app).post('/api/v1/admin/settings/badges/rollback').set(H).set(A()).send({ version: 999999, reason: 'nope' }).expect(404);
    await request(app).post('/api/v1/admin/settings/badges/rollback').set(H).set(A()).send({ version: original.version, reason: 'undo experiment' }).expect(200);
    expect((await request(app).get('/api/v1/admin/settings/badges').set(A())).body).toEqual(start);
    const after = (await request(app).get('/api/v1/admin/settings/badges/history').set(A())).body.items;
    expect(after[0]).toMatchObject({ current: true, rolledBackFrom: original.version, reason: 'undo experiment' });
    expect((await pool.query("SELECT action FROM audit_logs WHERE target='settings:badges' ORDER BY id DESC LIMIT 1")).rows[0].action).toBe('settings.rollback');
    // A stored version that no longer passes today's rules cannot be rolled back to.
    const bad = await pool.query<{ id: string }>("INSERT INTO settings_history(key,value,reason) VALUES ('badges','{\"newDays\":-5}','corrupt') RETURNING id");
    await request(app).post('/api/v1/admin/settings/badges/rollback').set(H).set(A()).send({ version: Number(bad.rows[0]!.id), reason: 'try bad' }).expect(400);
    await pool.query('DELETE FROM settings_history WHERE id=$1', [bad.rows[0]!.id]);
  });

  it('ADM-009: bulk updates are all-or-nothing and audited per item; CSV exports are Excel-safe and audited', async () => {
    const g = await guest(app);
    await request(app).post('/api/v1/admin/games/bulk').set(H).set(auth(g.token)).send({ slugs: ['glowworm'], featured: true, reason: 'x x x' }).expect(401);
    await request(app).post('/api/v1/admin/games/bulk').set(H).set(A()).send({ slugs: ['glowworm', 'no-such-game'], featured: true, reason: 'feature' }).expect(404);
    const before = (await pool.query("SELECT slug, featured FROM games WHERE slug IN ('glowworm','reflex-lab') ORDER BY slug")).rows;
    const bulk = await request(app).post('/api/v1/admin/games/bulk').set(H).set(A()).send({ slugs: ['glowworm', 'reflex-lab'], featured: false, reason: 'rotate featured' }).expect(200);
    expect(bulk.body.updated).toBe(2);
    const logs = await pool.query("SELECT target FROM audit_logs WHERE details->>'bulk'=$1 ORDER BY target", [bulk.body.batch]);
    expect(logs.rows.map((x) => x.target)).toEqual(['game:glowworm', 'game:reflex-lab']);
    for (const b of before) await pool.query('UPDATE games SET featured=$2 WHERE slug=$1', [b.slug, b.featured]);

    await request(app).post('/api/v1/games/glowworm/reports').set(H).send({ kind: 'other', message: '=HYPERLINK("http://x","click")' }).expect(201);
    await request(app).post('/api/v1/games/glowworm/reports').set(H).send({ kind: 'other', message: 'second, with "quotes"' }).expect(201);
    const open = (await request(app).get('/api/v1/admin/reports?status=open').set(A())).body.items.slice(0, 2).map((x: { id: string }) => x.id);
    await request(app).post('/api/v1/admin/reports/bulk').set(H).set(A()).send({ ids: [...open, crypto.randomUUID()], status: 'dismissed', reason: 'batch' }).expect(404);
    expect((await request(app).get('/api/v1/admin/reports?status=open').set(A())).body.items.slice(0, 2).map((x: { id: string }) => x.id)).toEqual(open);

    const csv = await request(app).get('/api/v1/admin/export/reports.csv').set(A()).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/attachment; filename="joyloop-reports-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"",""click"")"`);
    expect(csv.text).toContain('"second, with ""quotes"""');
    await request(app).post('/api/v1/admin/reports/bulk').set(H).set(A()).send({ ids: open, status: 'dismissed', reason: 'batch close' }).expect(200);
    const games = await request(app).get('/api/v1/admin/export/games.csv').set(A()).expect(200);
    expect(games.text.split('\r\n')[0]).toBe('﻿slug,title,status,source,featured,verification,variants,plays_7d,updated_at');
    expect(games.text).toMatch(/\r\nglowworm,Glowworm,published,/);
    await request(app).get('/api/v1/admin/export/users.csv').set(A()).expect(404);
    await request(app).get('/api/v1/admin/export/audit.csv').set(auth(g.token)).expect(401);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='export' AND target='export:reports'")).rows[0].n).toBeGreaterThanOrEqual(1);
  });
});

describe('admin users and health (ADM-008)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminToken = '';
  let adminId = '';
  beforeAll(async () => {
    const l = await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' });
    adminToken = l.body.token; adminId = l.body.user.id;
  });
  const A = () => auth(adminToken);

  it('ADM-008: staff find players, suspend and restore them (sessions revoked, login explains why), and only admins change roles', async () => {
    const id = Date.now().toString(36);
    const reg = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear: 1990, email: `sus-${id}@example.com`, password: 'a long password 123', username: `sus_${id}`.slice(0, 20) }).expect(201);
    const pid = reg.body.user.id;
    const found = await request(app).get(`/api/v1/admin/users?q=sus-${id}@`).set(A()).expect(200);
    expect(found.body.items).toEqual([expect.objectContaining({ id: pid, email: `sus-${id}@example.com`, suspended: false })]);
    await request(app).post(`/api/v1/admin/users/${pid}/suspend`).set(H).set(A()).send({ days: 3 }).expect(400);
    const s = await request(app).post(`/api/v1/admin/users/${pid}/suspend`).set(H).set(A()).send({ days: 3, reason: 'abusive display name' }).expect(200);
    expect(s.body.sessionsRevoked).toBeGreaterThanOrEqual(1);
    await request(app).get('/api/v1/auth/me').set(auth(reg.body.token)).expect(401);
    const login = await request(app).post('/api/v1/auth/login').set(H).send({ email: `sus-${id}@example.com`, password: 'a long password 123' }).expect(403);
    expect(login.body.error.message).toMatch(/suspended until .*abusive display name.*contact support/);
    // A wrong password still gets the neutral error, so suspension status is not revealed.
    await request(app).post('/api/v1/auth/login').set(H).send({ email: `sus-${id}@example.com`, password: 'wrong password 123' }).expect(401);
    expect((await request(app).get('/api/v1/admin/users?suspended=1').set(A())).body.items.map((u: { id: string }) => u.id)).toContain(pid);
    const detail = await request(app).get(`/api/v1/admin/users/${pid}`).set(A()).expect(200);
    expect(detail.body.user).toMatchObject({ suspended: true, suspendReason: 'abusive display name' });
    expect(detail.body.history[0]).toMatchObject({ action: 'user.suspend', reason: 'abusive display name' });
    await request(app).post(`/api/v1/admin/users/${pid}/unsuspend`).set(H).set(A()).send({ reason: 'name changed' }).expect(200);
    const back = await request(app).post('/api/v1/auth/login').set(H).send({ email: `sus-${id}@example.com`, password: 'a long password 123' }).expect(200);

    // Roles: promote to editor; editors use staff tools but cannot change roles, see emails, or suspend admins.
    await request(app).put(`/api/v1/admin/users/${pid}/role`).set(H).set(A()).send({ role: 'editor', reason: 'new moderator' }).expect(200);
    await request(app).get('/api/v1/auth/me').set(auth(back.body.token)).expect(401); // signed out so the new role applies
    const ed = (await request(app).post('/api/v1/auth/login').set(H).send({ email: `sus-${id}@example.com`, password: 'a long password 123' }).expect(200)).body.token;
    await request(app).get('/api/v1/admin/support').set(auth(ed)).expect(200);
    const edSearch = await request(app).get(`/api/v1/admin/users?q=sus_${id}`.slice(0, 200)).set(auth(ed)).expect(200);
    expect(edSearch.body.items[0].email).toBeUndefined();
    await request(app).put(`/api/v1/admin/users/${pid}/role`).set(H).set(auth(ed)).send({ role: 'admin', reason: 'self promote' }).expect(403);
    await request(app).post(`/api/v1/admin/users/${adminId}/suspend`).set(H).set(auth(ed)).send({ days: 1, reason: 'coup attempt' }).expect(403);
    await request(app).post(`/api/v1/admin/users/${adminId}/suspend`).set(H).set(A()).send({ days: 1, reason: 'self' }).expect(400);
    // The last admin cannot be demoted.
    const admins = (await pool.query("SELECT id FROM users WHERE role='admin' AND deleted_at IS NULL")).rows;
    if (admins.length === 1) await request(app).put(`/api/v1/admin/users/${adminId}/role`).set(H).set(A()).send({ role: 'player', reason: 'oops' }).expect(409);
    await request(app).put(`/api/v1/admin/users/${pid}/role`).set(H).set(A()).send({ role: 'player', reason: 'trial over' }).expect(200);
    const roles = (await pool.query("SELECT details FROM audit_logs WHERE target=$1 AND action='user.role' ORDER BY id", [`user:${pid}`])).rows.map((x) => [x.details.before, x.details.after]);
    expect(roles).toEqual([['player', 'editor'], ['editor', 'player']]);
  });

  it('ADM-008: the health view reports database, queues and play numbers from live data', async () => {
    const h = await request(app).get('/api/v1/admin/health').set(A()).expect(200);
    expect(h.body.db).toMatchObject({ ok: true, migration: expect.stringMatching(/^\d{3}_.*\.sql$/) });
    expect(h.body.db.migration >= '013_user_admin.sql').toBe(true);
    expect(h.body.queues).toEqual(expect.objectContaining({ openSupport: expect.any(Number), openAppeals: expect.any(Number), emailFailed: expect.any(Number) }));
    expect(h.body.play.finished24h).toBeGreaterThan(0);
    const g = await guest(app);
    await request(app).get('/api/v1/admin/health').set(auth(g.token)).expect(401);
  });
});

describe('newsletter (SEO-005)', () => {
  const H = { 'x-h5-client': 'web' };
  const linkToken = async (email: string, kind: 'confirm' | 'unsubscribe') => {
    const m = (await pool.query("SELECT body FROM email_outbox WHERE to_addr=$1 AND template='newsletter_confirm' ORDER BY id DESC LIMIT 1", [email])).rows[0];
    return new RegExp(`${kind}=([A-Za-z0-9_-]{43})`).exec(m.body)![1]!;
  };

  it('SEO-005: double opt-in with recorded consent, neutral answers, and one-click unsubscribe', async () => {
    const email = `news-${Date.now().toString(36)}@example.com`;
    await request(app).post('/api/v1/newsletter').set(H).send({ email, consent: true }).expect(400);
    await request(app).post('/api/v1/newsletter').set(H).send({ email, consent: false, olderThan16: true }).expect(400);
    const r = await request(app).post('/api/v1/newsletter').set(H).send({ email: email.toUpperCase(), consent: true, olderThan16: true }).expect(202);
    expect((await pool.query('SELECT status, consent_text FROM newsletter_subscriptions WHERE email=$1', [email])).rows[0]).toMatchObject({ status: 'pending', consent_text: expect.stringContaining('16 or older') });
    const t = await linkToken(email, 'confirm');
    expect(await linkToken(email, 'unsubscribe')).toBe(t);
    await request(app).post('/api/v1/newsletter/confirm').set(H).send({ token: 'x'.repeat(43) }).expect(400);
    await request(app).post('/api/v1/newsletter/confirm').set(H).send({ token: t }).expect(200);
    await request(app).post('/api/v1/newsletter/confirm').set(H).send({ token: t }).expect(200); // idempotent
    // Signing up again with a confirmed address sends nothing and answers exactly the same.
    const before = (await pool.query('SELECT count(*)::int AS n FROM email_outbox WHERE to_addr=$1', [email])).rows[0].n;
    const again = await request(app).post('/api/v1/newsletter').set(H).send({ email, consent: true, olderThan16: true }).expect(202);
    expect(again.body).toEqual(r.body);
    expect((await pool.query('SELECT count(*)::int AS n FROM email_outbox WHERE to_addr=$1', [email])).rows[0].n).toBe(before);
    await request(app).post('/api/v1/newsletter/unsubscribe').set(H).send({ token: t }).expect(200);
    expect((await pool.query('SELECT status FROM newsletter_subscriptions WHERE email=$1', [email])).rows[0].status).toBe('unsubscribed');
    // Confirm links stop working once unsubscribed.
    await request(app).post('/api/v1/newsletter/confirm').set(H).send({ token: t }).expect(400);
    const g = await guest(app);
    await request(app).get('/api/v1/admin/newsletter').set(auth(g.token)).expect(401);
  });
});

describe('friends and safety (SOC-001, SOC-004, SOC-005, SOC-021, SOC-022)', () => {
  const H = { 'x-h5-client': 'web' };
  const reg = async (tag: string, birthYear = 1990) => {
    const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
    return { id: r.body.user.id as string, token: r.body.token as string, username: id };
  };
  const as = (t: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(t)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(t)).send(b), del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(t)) });

  it('SOC-001/SOC-004: requests by name or code, accept, presence only when both share it, remove', async () => {
    const a = await reg('fa'); const b = await reg('fb');
    const g = await guest(app);
    await request(app).get('/api/v1/me/friends').set(auth(g.token)).expect(401);
    const bf = (await as(b.token).get('/me/friends').expect(200)).body;
    expect(bf.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await as(a.token).post('/friends/requests', { username: b.username }).expect(201)).body.status).toBe('requested');
    await as(a.token).post('/friends/requests', { username: 'nobody_here_x' }).expect(404);
    expect((await as(b.token).get('/me/friends')).body.incoming.map((x: { id: string }) => x.id)).toEqual([a.id]);
    expect(JSON.stringify((await as(b.token).get('/me/notifications')).body)).toContain('wants to be friends');
    await as(b.token).post(`/friends/requests/${a.id}/accept`).expect(200);
    // Presence: B starts a game; A sees it only while both share presence.
    await as(b.token).post('/game-sessions', { gameSlug: 'glowworm', mode: 'practice' }).expect(201);
    let af = (await as(a.token).get('/me/friends')).body;
    expect(af.friends[0]).toMatchObject({ id: b.id, presence: { online: true, playing: { slug: 'glowworm' } } });
    await as(a.token).put('/me/social', { presence: 'nobody', requests: 'everyone' }).expect(200);
    af = (await as(a.token).get('/me/friends')).body;
    expect(af.friends[0].presence).toBeNull(); // no lurking: hiding yours hides theirs too
    await as(a.token).put('/me/social', { presence: 'friends', requests: 'everyone' }).expect(200);
    await as(b.token).put('/me/social', { presence: 'nobody', requests: 'everyone' }).expect(200);
    expect((await as(a.token).get('/me/friends')).body.friends[0].presence).toBeNull();
    // Code works too, and a mutual request becomes a friendship at once.
    const c = await reg('fc');
    await as(c.token).put('/me/social', { presence: 'friends', requests: 'code-only' }).expect(200);
    await as(a.token).post('/friends/requests', { username: c.username }).expect(404);
    const cCode = (await as(c.token).get('/me/friends')).body.code;
    await as(a.token).post('/friends/requests', { code: cCode.toLowerCase() }).expect(201);
    expect((await as(c.token).post('/friends/requests', { username: a.username }).expect(200)).body.status).toBe('friends');
    expect((await as(a.token).get('/me/friends')).body.friends).toHaveLength(2);
    await as(a.token).del(`/friends/${c.id}`).expect(204);
    expect((await as(c.token).get('/me/friends')).body.friends).toHaveLength(0);
    // A new code invalidates the old one.
    const fresh = (await as(c.token).post('/me/friends/code/reset').expect(200)).body.code;
    expect(fresh).not.toBe(cCode);
    await as(a.token).post('/friends/requests', { code: cCode }).expect(404);
  });

  it('SOC-021/SOC-022: under-16s are private by default and reachable only by code; blocking cuts every link; reports reach a moderator', async () => {
    const kid = await reg('kid', new Date().getUTCFullYear() - 14);
    const adult = await reg('adl');
    const ks = (await as(kid.token).get('/me/friends')).body.settings;
    expect(ks).toEqual({ presence: 'nobody', requests: 'code-only', shareActivity: false, under16: true });
    await as(kid.token).put('/me/social', { presence: 'friends', requests: 'everyone' }).expect(400);
    await as(adult.token).post('/friends/requests', { username: kid.username }).expect(404);
    await as(kid.token).post('/friends/requests', { username: adult.username }).expect(404); // and not the other way either
    const kidCode = (await as(kid.token).get('/me/friends')).body.code;
    await as(adult.token).post('/friends/requests', { code: kidCode }).expect(201);
    // No messaging exists anywhere: no endpoint takes free text from one player to another.
    for (const p of ['/messages', `/friends/${kid.id}/messages`, '/chat']) await as(adult.token).post(p, { body: 'hi' }).expect(404);
    // Block: removes the request and stops future contact both ways, with the same neutral answer.
    await as(kid.token).post('/blocks', { id: adult.id }).expect(201);
    expect((await as(kid.token).get('/me/friends')).body.incoming).toHaveLength(0);
    await as(adult.token).post('/friends/requests', { code: kidCode }).expect(404);
    expect((await as(kid.token).get('/me/blocks')).body.items.map((b: { id: string }) => b.id)).toEqual([adult.id]);
    // Report goes to moderators, child-safety first; the reporter hears back.
    await as(kid.token).post('/players/report', { username: adult.username, reason: 'child-safety', note: 'asked where I live' }).expect(201);
    const admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
    await as(kid.token).get('/admin/player-reports').expect(403);
    const q = (await as(admin).get('/admin/player-reports').expect(200)).body.items;
    expect(q[0]).toMatchObject({ reason: 'child-safety', reported: { id: adult.id } });
    expect(JSON.stringify(q[0])).not.toContain(kid.username); // reporter is not shown
    await as(admin).post(`/admin/player-reports/${q[0].id}/resolve`, { outcome: 'actioned', resolution: 'account suspended' }).expect(200);
    expect(JSON.stringify((await as(kid.token).get('/me/notifications')).body)).toContain('We reviewed your report');
    await as(kid.token).del(`/blocks/${adult.id}`).expect(204);
    const ex = (await as(kid.token).get('/me/export')).body;
    expect(ex.reportsMade).toHaveLength(1);
  });

  it('SOC-005: a finished run can be sent to a friend as a challenge and shows its result in their inbox', async () => {
    const a = await reg('ca'); const b = await reg('cb'); const stranger = await reg('cs');
    await as(a.token).post('/friends/requests', { username: b.username }).expect(201);
    await as(b.token).post(`/friends/requests/${a.id}/accept`).expect(200);
    const sid = (await playVerifiedGlowworm(a.token, 'practice')).start.sessionId;
    const ch = (await as(a.token).post('/challenges', { sessionId: sid }).expect(201)).body;
    const code = ch.code ?? ch.path.split('/').pop();
    await as(a.token).post(`/friends/${stranger.id}/challenges`, { code }).expect(404);
    expect((await as(a.token).post(`/friends/${b.id}/challenges`, { code }).expect(201)).body.sent).toBe(true);
    expect((await as(a.token).post(`/friends/${b.id}/challenges`, { code }).expect(201)).body.sent).toBe(false);
    const inbox = (await as(b.token).get('/me/challenges').expect(200)).body.items;
    expect(inbox[0]).toMatchObject({ code, game: { slug: 'glowworm' }, status: 'open', myBest: null });
    expect(JSON.stringify((await as(b.token).get('/me/notifications')).body)).toContain('challenged you in Glowworm');
  });
});

describe('live rooms (SOC-002, SOC-003, SOC-008, SOC-009)', () => {
  const H = { 'x-h5-client': 'web' };
  const P = (t: string, p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b);

  it('SOC-002: a room by code, server-checked turns and moves, a win, and a rematch where the other player starts', async () => {
    const a = await guest(app); const b = await guest(app); const c = await guest(app);
    // DIS-019: the home page lists two-player games in their own section.
    const homeSecs = (await request(app).get('/api/v1/home').expect(200)).body.sections as { key: string; games: { slug: string }[] }[];
    expect(homeSecs.find((s) => s.key === 'two-player')?.games.map((g) => g.slug)).toEqual(['stack-four']);
    await P(a.token, '/rooms', { game: 'glowworm' }).expect(400);
    const { code } = (await P(a.token, '/rooms', { game: 'stack-four' }).expect(201)).body;
    expect(code).toMatch(/^[A-Z2-9]{6}$/);
    await P(a.token, `/rooms/${code}/move`, { move: 3, n: 0 }).expect(409); // nobody to play yet
    expect((await P(b.token, `/rooms/${code.toLowerCase()}/join`).expect(200)).body.seat).toBe(1);
    expect((await P(c.token, `/rooms/${code}/join`).expect(200)).body.seat).toBe(-1); // full: spectator
    await P(c.token, `/rooms/${code}/move`, { move: 3, n: 0 }).expect(403);
    await P(b.token, `/rooms/${code}/move`, { move: 3, n: 0 }).expect(409); // not b's turn
    await P(a.token, `/rooms/${code}/move`, { move: 9, n: 0 }).expect(400);
    // a plays column 0 four times; b plays column 1.
    for (let i = 0; i < 3; i++) {
      await P(a.token, `/rooms/${code}/move`, { move: 0, n: i * 2 }).expect(200);
      await P(a.token, `/rooms/${code}/move`, { move: 0, n: i * 2 + 1 }).expect(409); // stale/duplicate is refused
      await P(b.token, `/rooms/${code}/move`, { move: 1, n: i * 2 + 1 }).expect(200);
    }
    await P(a.token, `/rooms/${code}/move`, { move: 0, n: 6 }).expect(200);
    const v = (await request(app).get(`/api/v1/rooms/${code}`).set(auth(c.token)).expect(200)).body;
    expect(v).toMatchObject({ seat: -1, status: 'over', winner: 0, reason: 'four', moves: [0, 1, 0, 1, 0, 1, 0] });
    expect((await request(app).get('/api/v1/me/rooms').set(auth(b.token))).body.items[0]).toMatchObject({ code, result: 'lost', game: { slug: 'stack-four' } });
    expect((await P(a.token, `/rooms/${code}/rematch`).expect(200)).body.started).toBe(false);
    expect((await P(b.token, `/rooms/${code}/rematch`).expect(200)).body.started).toBe(true);
    const r2 = (await request(app).get(`/api/v1/rooms/${code}`).set(auth(b.token))).body;
    expect(r2).toMatchObject({ status: 'playing', moves: [], turn: 1, seat: 1, gamesPlayed: 1 });
    await P(a.token, `/rooms/${code}/leave`).expect(200);
    expect((await request(app).get(`/api/v1/rooms/${code}`).set(auth(b.token))).body).toMatchObject({ status: 'over', winner: 1, reason: 'left' });
  });

  it('SOC-003: quick match pairs players from the same age pool and never pairs blocked players', async () => {
    const reg = async (tag: string, birthYear: number) => {
      const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
      const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
      return { id: r.body.user.id as string, token: r.body.token as string };
    };
    await pool.query("UPDATE rooms SET status='over' WHERE kind='quick' AND status='waiting'");
    const kid = await reg('qk', new Date().getUTCFullYear() - 14);
    const ad1 = await reg('qa', 1990); const ad2 = await reg('qb', 1991); const ad3 = await reg('qc', 1992);
    const k = (await P(kid.token, '/rooms/quick', { game: 'stack-four' }).expect(201)).body;
    const a1 = (await P(ad1.token, '/rooms/quick', { game: 'stack-four' }).expect(201)).body;
    expect(a1.code).not.toBe(k.code); // an adult is not matched with an under-16
    expect((await P(ad1.token, '/rooms/quick', { game: 'stack-four' })).body.code).toBe(a1.code); // waiting again reuses the room
    await P(ad2.token, '/blocks', { id: ad1.id }).expect(201);
    const a2 = (await P(ad2.token, '/rooms/quick', { game: 'stack-four' }).expect(201)).body;
    expect(a2.code).not.toBe(a1.code); // blocked: not paired
    const a3 = (await P(ad3.token, '/rooms/quick', { game: 'stack-four' }).expect(200)).body;
    expect(a3).toEqual({ code: a1.code, matched: true });
  });

  it('SOC-008/SOC-009: updates stream live to players and spectators; a player who stays can claim a win after the other disconnects', async () => {
    const a = await guest(app); const b = await guest(app); const s = await guest(app);
    const { code } = (await P(a.token, '/rooms', { game: 'stack-four' })).body;
    await P(b.token, `/rooms/${code}/join`).expect(200);
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const open = (token: string) => {
      const ctl = new AbortController();
      const events: { seat: number; moves: number[]; connected: boolean[]; spectators: number }[] = [];
      const done = fetch(`http://127.0.0.1:${port}/api/v1/rooms/${code}/events`, { headers: { Authorization: `Bearer ${token}` }, signal: ctl.signal }).then(async (res) => {
        expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
        const rd = res.body!.getReader(); let buf = '';
        for (;;) {
          const { value, done: end } = await rd.read(); if (end) break;
          buf += new TextDecoder().decode(value);
          let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const d = /^data: (.*)$/m.exec(chunk); if (d) events.push(JSON.parse(d[1]!)); }
        }
      }).catch(() => undefined);
      return { events, close: () => { ctl.abort(); return done; } };
    };
    const wait = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); expect(f()).toBe(true); };
    try {
      const ea = open(a.token); const eb = open(b.token);
      await P(s.token, `/rooms/${code}/join`).expect(200);
      const es = open(s.token);
      await wait(() => ea.events.some((e) => e.connected[0] && e.connected[1] && e.spectators === 1));
      await P(a.token, `/rooms/${code}/move`, { move: 3, n: 0 }).expect(200);
      await wait(() => eb.events.some((e) => e.moves.length === 1) && es.events.some((e) => e.moves[0] === 3 && e.seat === -1));
      // a can't claim while b is connected; b drops; after the grace period a can.
      process.env.ROOM_FORFEIT_MS = '0';
      await P(a.token, `/rooms/${code}/claim`).expect(409);
      await eb.close();
      await wait(() => ea.events.some((e) => e.connected[1] === false));
      await P(a.token, `/rooms/${code}/claim`).expect(200);
      await wait(() => es.events.some((e) => (e as unknown as { status: string; reason: string }).reason === 'disconnected'));
      await ea.close(); await es.close();
    } finally {
      delete process.env.ROOM_FORFEIT_MS;
      server.close();
    }
    const ping = await P(a.token, `/rooms/${code}/ping`).expect(200);
    expect(typeof ping.body.t).toBe('number');
  });
});

describe('ghost replays (SOC-011)', () => {
  it('SOC-011: a challenge on a ghost-capable game hands the challenger\'s verified run to whoever accepts it', async () => {
    const a = await guest(app); const b = await guest(app);
    const { start } = await playVerifiedGlowworm(a.token, 'practice');
    const ch = (await request(app).post('/api/v1/challenges').set('x-h5-client', 'web').set(auth(a.token)).send({ sessionId: start.sessionId }).expect(201)).body;
    const code = ch.code ?? ch.path.split('/').pop();
    const s = (await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(b.token)).send({ gameSlug: 'glowworm', challengeCode: code }).expect(201)).body;
    expect(s.seed).toBe(start.seed);
    expect(s.ghost).toMatchObject({ name: expect.any(String), replay: { turns: expect.any(Array), ticks: expect.any(Number) } });
    const plain = (await request(app).post('/api/v1/game-sessions').set('x-h5-client', 'web').set(auth(b.token)).send({ gameSlug: 'glowworm', mode: 'practice' }).expect(201)).body;
    expect(plain.ghost).toBeUndefined();
  });
});

describe('live ops (Phase 4 batch C)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminTok: string;
  const reg = async (tag: string) => {
    const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear: 1990, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
    return { id: r.body.user.id as string, token: r.body.token as string, username: id };
  };
  const as = (t: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(t)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(t)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(t)).send(b), del: (p: string, b: object = {}) => request(app).delete(`/api/v1${p}`).set(H).set(auth(t)).send(b) });
  const runAt = (userId: string, slug: string, score: number, at: Date, mode = 'ranked') => pool.query(
    `INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity,variant) SELECT $1, id, $5, 1, 'finished', $3, $4, 60000, 'verified', default_variant FROM games WHERE slug=$2`, [userId, slug, at, score, mode]);
  const ago = (h: number) => new Date(Date.now() - h * 3600_000);
  beforeAll(async () => {
    adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('GAM-011/TRN-009/DIS-023/USR-016: season points from play, free reward tiers, seasonal challenges and earned cosmetics', async () => {
    const g = await guest(app);
    const s0 = (await as(g.token).get('/season').expect(200)).body;
    expect(s0.current).toMatchObject({ id: 's1-winter-lights', myPoints: 0 });
    expect(s0.current.tiers).toHaveLength(8);
    const ranked = await playVerifiedGlowworm(g.token);
    expect(ranked.fin.seasonPoints).toBe(10);
    const daily = await playVerifiedGlowworm(g.token, 'daily');
    expect(daily.fin.seasonPoints).toBe(25);
    expect((await as(g.token).get('/season')).body.current.myPoints).toBe(35);
    await as(g.token).post('/seasons/s1-winter-lights/claim', { tier: 1 }).expect(409);
    await pool.query("UPDATE season_points SET points=120 WHERE user_id=$1 AND season_id='s1-winter-lights'", [g.id]);
    expect((await as(g.token).post('/seasons/s1-winter-lights/claim', { tier: 1 }).expect(200)).body.granted).toBe('badge-s1-spark');
    await as(g.token).post('/seasons/s1-winter-lights/claim', { tier: 1 }).expect(200); // idempotent
    expect((await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND kind='item'", [g.id])).rows[0].n).toBe(1);
    await as(g.token).post('/seasons/s1-winter-lights/claim', { tier: 99 }).expect(404);
    // Seasonal challenge (TRN-009): 10 Glowworm runs inside the season.
    for (let i = 0; i < 8; i++) await runAt(g.id, 'glowworm', 5, new Date());
    await as(g.token).post('/seasons/s1-winter-lights/claim', { challenge: 'finish-100' }).expect(409);
    const c = (await as(g.token).post('/seasons/s1-winter-lights/claim', { challenge: 'glowworm-10' }).expect(200)).body;
    expect(c.granted).toBe(80);
    expect(c.season.myPoints).toBe(200);
    expect((await as(g.token).post('/seasons/s1-winter-lights/claim', { challenge: 'glowworm-10' }).expect(200)).body.granted).toBe(0);
    expect(c.season.challenges.find((x: { id: string }) => x.id === 'glowworm-10')).toMatchObject({ complete: true, claimed: true });
    // Cosmetics: starter items for everyone, level items once reached, only owned items can be worn.
    await pool.query('UPDATE users SET xp=200 WHERE id=$1', [g.id]);
    const inv = (await as(g.token).get('/me/cosmetics').expect(200)).body;
    const owned = inv.items.filter((i: { owned: boolean }) => i.owned).map((i: { id: string }) => i.id).sort();
    expect(owned).toEqual(['badge-s1-spark', 'frame-bronze', 'frame-plain', 'title-newcomer']);
    await as(g.token).put('/me/cosmetics', { frame: 'frame-gold' }).expect(400);
    await as(g.token).put('/me/cosmetics', { title: 'badge-s1-spark' }).expect(400);
    expect((await as(g.token).put('/me/cosmetics', { frame: 'frame-bronze', title: 'title-newcomer' }).expect(200)).body.equipped).toEqual({ frame: 'frame-bronze', title: 'title-newcomer' });
    // DIS-023: the home strip shows the season and your points.
    const live = (await as(g.token).get('/events/live').expect(200)).body;
    expect(live.season).toMatchObject({ id: 's1-winter-lights', myPoints: 200 });
    expect(live.season.nextTier.points).toBe(250);
    // Export includes it.
    const exp = (await as(g.token).get('/me/export').expect(200)).body;
    expect(exp.items.length).toBe(4);
  });

  it('OPS-004/DIS-018/TRN-006/SOC-020/ADM-010: events calendar, community goal, festival, hosted event with host controls', async () => {
    const A = as(adminTok);
    const base = { title: 'Winter community goal', description: 'Finish 3 runs together.', kind: 'community-goal', startsAt: ago(1).toISOString(), endsAt: ago(-24).toISOString(), published: true, rewardItem: 'badge-community' };
    await A.post('/admin/events', { ...base, slug: 'test-goal', config: { metric: 'finishes', target: 3 } }).expect(400); // no reason
    await A.post('/admin/events', { ...base, slug: 'test-goal', config: { metric: 'hugs' }, reason: 'qa' }).expect(400);
    await A.post('/admin/events', { ...base, slug: 'test-goal', rewardItem: 'frame-gold', config: { metric: 'finishes', target: 3 }, reason: 'qa' }).expect(400);
    // Start the goal just after every run earlier tests made, using the database clock (the runner's clock can differ slightly).
    const dbNow = (await pool.query<{ t: Date }>('SELECT clock_timestamp() AS t')).rows[0]!.t.getTime();
    await A.post('/admin/events', { ...base, slug: 'test-goal', startsAt: new Date(dbNow + 300).toISOString(), config: { metric: 'finishes', target: 3 }, reason: 'qa' }).expect(201);
    await new Promise((r) => setTimeout(r, 400));
    const at = () => new Date(dbNow + 1000);
    await A.post('/admin/events', { ...base, slug: 'test-goal', config: { metric: 'finishes', target: 3 }, reason: 'qa' }).expect(409);
    const p = await guest(app); const q = await guest(app); const n = await guest(app);
    await request(app).post('/api/v1/admin/events').set(H).set(auth(p.token)).send({}).expect(401);
    const g0 = (await as(p.token).get('/live-events/test-goal').expect(200)).body;
    expect(g0.goal).toMatchObject({ metric: 'finishes', target: 3, progress: 0, complete: false });
    const before = g0.goal.progress as number;
    await as(p.token).post('/live-events/test-goal/claim').expect(409);
    await runAt(p.id, 'pair-bloom', 5, at()); await runAt(p.id, 'pair-bloom', 5, at()); await runAt(q.id, 'reflex-lab', 5, at());
    await runAt(n.id, 'reflex-lab', 5, at(), 'practice'); // practice doesn't count
    const g1 = (await as(p.token).get('/live-events/test-goal').expect(200)).body;
    expect(g1.goal.progress).toBe(before + 3);
    expect(g1.goal).toMatchObject({ complete: true, myContribution: 2 });
    expect(g1.claimable).toBe(true);
    expect((await as(p.token).post('/live-events/test-goal/claim').expect(200)).body.granted).toBe(true);
    expect((await as(p.token).post('/live-events/test-goal/claim').expect(200)).body.granted).toBe(false);
    await as(n.token).post('/live-events/test-goal/claim').expect(409);
    // Festival needs a game; drafts stay hidden.
    await A.post('/admin/events', { ...base, slug: 'test-fest', kind: 'festival', config: {}, reason: 'qa' }).expect(400);
    const festStart = new Date(Date.now() - 50).toISOString();
    await A.post('/admin/events', { ...base, slug: 'test-fest', startsAt: festStart, kind: 'festival', game: 'glowworm', rewardItem: 'badge-festival', published: false, reason: 'qa' }).expect(201);
    await as(p.token).get('/live-events/test-fest').expect(404);
    await A.put('/admin/events/test-fest', { ...base, startsAt: festStart, kind: 'festival', game: 'glowworm', rewardItem: 'badge-festival', published: true, reason: 'publish' }).expect(200);
    await runAt(q.id, 'glowworm', 77, new Date());
    const fest = (await as(q.token).get('/live-events/test-fest').expect(200)).body;
    expect(fest.board[0]).toMatchObject({ score: 77, isMe: true });
    expect((await as(q.token).post('/live-events/test-fest/claim').expect(200)).body.granted).toBe(true);
    await as(n.token).post('/live-events/test-fest/claim').expect(409);
    // Calendar (OPS-004) and the home strip (DIS-018).
    const cal = (await request(app).get('/api/v1/events/calendar').expect(200)).body.items as { type: string; id: string; status: string }[];
    expect(cal.find((i) => i.id === 'test-goal')).toMatchObject({ type: 'event', status: 'live' });
    expect(cal.some((i) => i.type === 'season')).toBe(true);
    expect(cal.filter((i) => i.type === 'challenge')).toHaveLength(2);
    const ics = await request(app).get('/api/v1/events/calendar.ics').expect(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.text).toContain('SUMMARY:Winter community goal');
    expect((await request(app).get('/api/v1/events/live').expect(200)).body.events.map((e: { slug: string }) => e.slug)).toEqual(expect.arrayContaining(['test-goal', 'test-fest']));
    // Hosted event (SOC-020): RSVP, host goes live, attendees are told, host controls follow a state machine.
    await A.post('/admin/events', { ...base, slug: 'test-host', kind: 'hosted', title: 'Friday game night', startsAt: ago(-1).toISOString(), rewardItem: null, reason: 'qa' }).expect(201);
    await as(p.token).post('/live-events/test-host/rsvp', { attending: true }).expect(200);
    await A.post('/admin/events/test-host/host', { action: 'pause', reason: 'qa' }).expect(409);
    await A.post('/admin/events/test-host/host', { action: 'start', message: 'We start with Glowworm!', spotlight: 'glowworm', reason: 'going live' }).expect(200);
    const h = (await as(p.token).get('/live-events/test-host').expect(200)).body;
    expect(h).toMatchObject({ host: { phase: 'live', message: 'We start with Glowworm!', spotlight: 'glowworm' }, attending: 1, rsvp: true, hostPhase: 'live' });
    expect(JSON.stringify((await as(p.token).get('/me/notifications')).body)).toContain('Friday game night is live now');
    await A.post('/admin/events/test-host/host', { action: 'start', reason: 'again' }).expect(409);
    await A.post('/admin/events/test-host/host', { action: 'end', reason: 'done' }).expect(200);
    // Soft delete, all audited.
    await A.del('/admin/events/test-fest', { reason: 'cleanup' }).expect(200);
    await as(p.token).get('/live-events/test-fest').expect(404);
    const actions = (await A.get('/admin/audit').expect(200)).body.items.map((x: { action: string }) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['event.create', 'event.update', 'event.delete', 'event.host.start', 'event.host.end']));
  });

  it('ADM-010: broadcasts reach players once and are rate limited; achievement edits are audited and survive re-seeding', async () => {
    const A = as(adminTok);
    const p = await guest(app);
    await as(p.token).post('/admin/broadcasts', { title: 'x', audience: 'everyone', reason: 'qa' }).expect(401);
    await A.post('/admin/broadcasts', { title: 'New games this week', audience: 'everyone', link: 'https://evil.example', reason: 'qa' }).expect(400);
    const b = (await A.post('/admin/broadcasts', { title: 'New games this week', body: 'Come and see.', link: '/new', audience: 'guests', reason: 'weekly update' }).expect(201)).body;
    expect(b.recipients).toBeGreaterThan(0);
    expect(JSON.stringify((await as(p.token).get('/me/notifications')).body)).toContain('New games this week');
    await A.post('/admin/broadcasts', { title: 'Again', audience: 'everyone', reason: 'qa' }).expect(429);
    expect((await A.get('/admin/broadcasts').expect(200)).body.items[0]).toMatchObject({ title: 'New games this week', audience: 'guests', recipients: b.recipients });
    const orig = (await A.get('/admin/achievements').expect(200)).body.items.find((a: { id: string }) => a.id === 'glowworm-20');
    await A.patch('/admin/achievements/glowworm-20', { name: 'Twenty bright orbs' }).expect(400);
    await A.patch('/admin/achievements/glowworm-20', { name: 'Twenty bright orbs', xp: 600, reason: 'qa' }).expect(400);
    await A.patch('/admin/achievements/glowworm-20', { name: 'Twenty bright orbs', reason: 'clearer name' }).expect(200);
    await seedCatalogue(pool);
    expect((await pool.query("SELECT name FROM achievements WHERE id='glowworm-20'")).rows[0].name).toBe('Twenty bright orbs');
    await A.patch('/admin/achievements/glowworm-20', { name: orig.name, reason: 'restore' }).expect(200);
    const audit = (await A.get('/admin/audit').expect(200)).body.items[0];
    expect(audit).toMatchObject({ action: 'achievement.update', target: 'achievement:glowworm-20' });
  });

  it('TRN-004: registration, seeded bracket with a bye, rounds decided by scores and walkovers, champion reward, disputes', async () => {
    const A = as(adminTok);
    const body = { slug: 'test-cup', title: 'Test Cup', game: 'glowworm', capacity: 4, registrationOpens: ago(1).toISOString(), startsAt: ago(-1).toISOString(), roundHours: 1, rewardItem: 'title-champion', reason: 'qa' };
    await A.post('/admin/tournaments', { ...body, rewardItem: 'frame-gold' }).expect(400);
    await A.post('/admin/tournaments', { ...body, capacity: 5 }).expect(400);
    await A.post('/admin/tournaments', body).expect(201);
    const [p1, p2, p3] = [await reg('t1'), await reg('t2'), await reg('t3')];
    const g = await guest(app);
    await as(g.token).post('/tournaments/test-cup/register').expect(401);
    for (const p of [p1, p2, p3]) expect((await as(p.token).post('/tournaments/test-cup/register').expect(200)).body.registered).toBe(true);
    await as(p3.token).del('/tournaments/test-cup/register').expect(200);
    expect((await as(p3.token).get('/tournaments/test-cup')).body).toMatchObject({ registered: false, entrants: 2, status: 'scheduled', registrationOpen: true });
    await as(p3.token).post('/tournaments/test-cup/register').expect(200);
    // Seeds come from all-time best: p1 (100) then p2 (50) then p3 (none). Then the tournament runs in the past.
    await runAt(p1.id, 'glowworm', 100, ago(10)); await runAt(p2.id, 'glowworm', 50, ago(10));
    const tid = (await pool.query("SELECT id FROM tournaments WHERE slug='test-cup'")).rows[0].id;
    await pool.query('UPDATE tournaments SET registration_opens=$2, starts_at=$3 WHERE id=$1', [tid, ago(5), ago(3)]);
    await runAt(p3.id, 'glowworm', 30, ago(2.5)); await runAt(p2.id, 'glowworm', 20, ago(2.4)); // round 1: p3 beats p2
    await runAt(p3.id, 'glowworm', 10, ago(1.5));                                             // round 2: p1 doesn't play, p3 walks over
    const t = (await as(p2.token).get('/tournaments/test-cup').expect(200)).body;
    expect(t).toMatchObject({ status: 'finished', rounds: 2, champion: p3.username });
    expect(t.matches.map((m: { round: number; slot: number; decidedBy: string; winner: string }) => [m.round, m.slot, m.decidedBy, m.winner])).toEqual([[1, 0, 'bye', 'a'], [1, 1, 'scores', 'b'], [2, 0, 'walkover', 'b']]);
    expect(t.matches[1]).toMatchObject({ a: p2.username, b: p3.username, aScore: 20, bScore: 30, mine: true, canDispute: true });
    expect(t.standings.map((s: { name: string; placement: string }) => [s.name, s.placement])).toEqual([[p3.username, 'Champion'], [p1.username, 'Runner-up'], [p2.username, 'Semi-finalist']]);
    expect((await pool.query("SELECT 1 FROM user_items WHERE user_id=$1 AND item_id='title-champion'", [p3.id])).rowCount).toBe(1);
    expect(JSON.stringify((await as(p3.token).get('/me/notifications')).body)).toContain('You won Test Cup');
    await as(p3.token).post('/tournaments/test-cup/register').expect(409);
    // Disputes.
    const mid = t.matches[1].id;
    await as(p2.token).post(`/tournaments/test-cup/matches/${mid}/dispute`, { reason: 'short' }).expect(400);
    await as(p1.token).post(`/tournaments/test-cup/matches/${mid}/dispute`, { reason: 'I was not in this match at all' }).expect(404);
    await as(p2.token).post(`/tournaments/test-cup/matches/${t.matches[0].id}/dispute`, { reason: 'Not my match either, honestly' }).expect(404);
    await as(p2.token).post(`/tournaments/test-cup/matches/${mid}/dispute`, { reason: 'My run at the end of the round did not count' }).expect(201);
    await as(p2.token).post(`/tournaments/test-cup/matches/${mid}/dispute`, { reason: 'My run at the end of the round did not count' }).expect(409);
    const adm = (await A.get('/admin/tournaments').expect(200)).body;
    const d = adm.disputes.find((x: { matchId: number }) => x.matchId === mid);
    expect(d).toMatchObject({ tournament: 'test-cup', round: 1, by: p2.username });
    await A.post(`/admin/tournament-disputes/${d.id}/resolve`, { outcome: 'upheld', swapWinner: true, resolution: 'Checking', reason: 'qa' }).expect(409); // next round already decided
    await A.post(`/admin/tournament-disputes/${d.id}/resolve`, { outcome: 'rejected', resolution: 'The run finished after the round closed.', reason: 'checked logs' }).expect(200);
    await A.post(`/admin/tournament-disputes/${d.id}/resolve`, { outcome: 'rejected', resolution: 'again', reason: 'qa' }).expect(409);
    expect(JSON.stringify((await as(p2.token).get('/me/notifications')).body)).toContain('dispute was rejected');
    // A tournament nobody fills is cancelled when it starts.
    await A.post('/admin/tournaments', { ...body, slug: 'empty-cup', title: 'Empty Cup' }).expect(201);
    await as(p1.token).post('/tournaments/empty-cup/register').expect(200);
    await pool.query("UPDATE tournaments SET registration_opens=$1, starts_at=$2 WHERE slug='empty-cup'", [ago(3), ago(2)]);
    expect((await request(app).get('/api/v1/tournaments/empty-cup').expect(200)).body.status).toBe('cancelled');
    expect((await request(app).get('/api/v1/tournaments').expect(200)).body.items.map((x: { slug: string }) => x.slug)).toContain('test-cup');
    expect((await request(app).get('/api/v1/events/calendar').expect(200)).body.items.some((i: { id: string }) => i.id === 'test-cup')).toBe(true);
  });

  it('SCR-007/SCR-008: monthly, season, friends, country and regional boards; cross-game rankings with versioned rules', async () => {
    const a = await reg('ra'); const b = await reg('rb'); const c = await reg('rc');
    await pool.query("UPDATE users SET country='IN' WHERE id = ANY($1)", [[a.id, c.id]]);
    await pool.query("UPDATE users SET country='GB' WHERE id=$1", [b.id]);
    await pool.query('INSERT INTO friendships(user_id,friend_id) VALUES ($1,$2),($2,$1)', [a.id, b.id]);
    for (const [u, s] of [[a, 4001], [b, 4000], [c, 3999]] as const) { await runAt(u.id, 'reflex-lab', s, new Date()); await runAt(u.id, 'sprint-sums', s, new Date()); }
    const names = async (q: string, t?: string) => {
      const req = request(app).get(`/api/v1/leaderboards/reflex-lab?${q}&limit=100`);
      if (t) req.set(auth(t));
      return (await req.expect(200)).body.entries.map((e: { name: string }) => e.name).filter((n: string) => [a.username, b.username, c.username].includes(n));
    };
    expect(await names('period=monthly')).toEqual([a.username, b.username, c.username]);
    expect(await names('period=season')).toEqual([a.username, b.username, c.username]);
    expect(await names('period=monthly&scope=friends', a.token)).toEqual([a.username, b.username]);
    await request(app).get('/api/v1/leaderboards/reflex-lab?scope=friends').expect(401);
    expect(await names('period=monthly&scope=country', a.token)).toEqual([a.username, c.username]);
    expect(await names('period=monthly&scope=country&country=GB')).toEqual([b.username]);
    expect(await names('period=monthly&scope=region&region=europe')).toEqual([b.username]);
    expect((await request(app).get('/api/v1/leaderboards/reflex-lab?scope=region').set(auth(a.token)).expect(200)).body.region).toBe('asia');
    const g = await guest(app);
    await request(app).get('/api/v1/leaderboards/reflex-lab?scope=country').set(auth(g.token)).expect(400);
    // Cross-game rankings (SCR-008).
    const rk = (await request(app).get('/api/v1/rankings?period=month&limit=100').set(auth(a.token)).expect(200)).body;
    expect(rk.rules).toMatchObject({ version: 'v1', config: { perGame: 1000, minPlayers: 3, topGames: 5 }, versions: ['v1'] });
    const pts = (u: { username: string }) => rk.entries.find((e: { name: string }) => e.name === u.username);
    expect(pts(a).points).toBeGreaterThan(pts(b).points);
    expect(pts(b).points).toBeGreaterThan(pts(c).points);
    expect(pts(a).games).toBe(2);
    expect(rk.me).toMatchObject({ name: a.username, isMe: true });
    await request(app).get('/api/v1/rankings?version=v9').expect(404);
    expect((await request(app).get('/api/v1/rankings?period=season').expect(200)).body.label).toBe('Season 1: Winter Lights');
  });
});

describe('community (Phase 4 batch D1)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminTok: string;
  const reg = async (tag: string, birthYear = 1990) => {
    const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
    return { id: r.body.user.id as string, token: r.body.token as string, username: id };
  };
  const as = (t: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(t)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(t)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(t)).send(b), del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(t)) });
  const finished = (userId: string, slug: string) => pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity) SELECT $1, id, 'ranked', 1, 'finished', now(), 5, 60000, 'verified' FROM games WHERE slug=$2`, [userId, slug]);
  const owns = async (userId: string, item: string) => !!(await pool.query('SELECT 1 FROM user_items WHERE user_id=$1 AND item_id=$2', [userId, item])).rowCount;
  beforeAll(async () => {
    adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('SOC-013: categories, threads, replies, held posts, staff-only announcements, locking, search, blocking, editing and deleting', async () => {
    const A = as(adminTok);
    const a = await reg('fo'); const b = await reg('fp'); const kid = await reg('fk', 2012);
    const g = await guest(app);
    expect((await request(app).get('/api/v1/forums').expect(200)).body.categories.map((c: { slug: string }) => c.slug)).toEqual(['announcements', 'general', 'game-talk', 'tips', 'feedback']);
    await as(g.token).post('/forums/general/threads', { title: 'Hello there', body: 'Guest post' }).expect(401);
    await as(a.token).post('/forums/announcements/threads', { title: 'Big news', body: 'Not staff' }).expect(403);
    await A.post('/forums/announcements/threads', { title: 'Welcome to the forums', body: 'Be kind.' }).expect(201);
    const t1 = (await as(a.token).post('/forums/game-talk/threads', { title: 'Glowworm zigzag strategy', body: 'Hug the walls and zigzag through the orbs.', game: 'glowworm' }).expect(201)).body;
    expect(t1.status).toBe('visible');
    const held = (await as(a.token).post('/forums/general/threads', { title: 'My channel', body: 'Watch me at www.example.com' }).expect(201)).body;
    expect(held).toMatchObject({ status: 'pending' });
    expect(held.note).toContain('link');
    const kidT = (await as(kid.token).post('/forums/general/threads', { title: 'I love pair bloom', body: 'It is so calm' }).expect(201)).body;
    expect(kidT.status).toBe('pending');
    // Held posts: author sees them, others don't.
    await as(b.token).get(`/threads/${held.id}`).expect(404);
    expect((await as(a.token).get(`/threads/${held.id}`).expect(200)).body.status).toBe('pending');
    const listB = (await as(b.token).get('/forums/general').expect(200)).body.threads.map((t: { id: string }) => t.id);
    expect(listB).not.toContain(held.id);
    expect((await as(a.token).get('/forums/general').expect(200)).body.threads.map((t: { id: string }) => t.id)).toContain(held.id);
    expect((await as(b.token).get('/forums/game-talk?game=glowworm').expect(200)).body.threads[0]).toMatchObject({ id: t1.id, game: { slug: 'glowworm' } });
    // Replies notify the author; search finds threads and posts.
    const p1 = (await as(b.token).post(`/threads/${t1.id}/posts`, { body: 'Zigzag works, but watch the corners on level three.' }).expect(201)).body;
    expect((await as(a.token).get(`/threads/${t1.id}`)).body.posts).toHaveLength(1);
    expect(JSON.stringify((await as(a.token).get('/me/notifications')).body)).toContain('New reply in');
    expect((await request(app).get('/api/v1/forums/search?q=zigzag').expect(200)).body.results.map((x: { kind: string }) => x.kind).sort()).toEqual(['post', 'thread']);
    expect((await request(app).get('/api/v1/forums/search?q=channel').expect(200)).body.results).toHaveLength(0); // held stays out of search
    // Edit and delete own post.
    await as(a.token).patch(`/posts/${p1.id}`, { body: 'hijack' }).expect(404);
    expect((await as(b.token).patch(`/posts/${p1.id}`, { body: 'Zigzag works; mind the corners.' }).expect(200)).body.status).toBe('visible');
    // Blocking hides each other's content.
    await as(a.token).post('/blocks', { id: b.id }).expect(201);
    expect((await as(a.token).get(`/threads/${t1.id}`)).body.posts[0]).toMatchObject({ hidden: true, body: '' });
    await as(b.token).get(`/threads/${t1.id}`).expect(404);
    await as(b.token).post(`/threads/${t1.id}/posts`, { body: 'Can I still reply?' }).expect(404);
    await as(a.token).del(`/blocks/${b.id}`).expect(204);
    await as(b.token).del(`/posts/${p1.id}`).expect(204);
    expect((await as(a.token).get(`/threads/${t1.id}`)).body.posts).toHaveLength(0);
    // Locking (staff, audited).
    await A.post(`/admin/threads/${t1.id}`, { locked: true }).expect(400);
    await A.post(`/admin/threads/${t1.id}`, { locked: true, reason: 'resolved' }).expect(200);
    await as(b.token).post(`/threads/${t1.id}/posts`, { body: 'Locked now?' }).expect(409);
  });

  it('SOC-013/GD-015/ADM-010: reports hide content after three reports (or one child-safety report); the moderation queue approves, hides or removes, audited', async () => {
    const A = as(adminTok);
    const a = await reg('ra'); const r1 = await reg('r1'); const r2 = await reg('r2'); const r3 = await reg('r3');
    const t = (await as(a.token).post('/forums/general/threads', { title: 'Totally normal thread', body: 'Nothing to see here' }).expect(201)).body;
    await as(a.token).post('/community/report', { kind: 'thread', id: t.id, reason: 'spam' }).expect(400); // own post
    for (const r of [r1, r2]) await as(r.token).post('/community/report', { kind: 'thread', id: t.id, reason: 'spam' }).expect(201);
    await as(r1.token).post('/community/report', { kind: 'thread', id: t.id, reason: 'spam' }).expect(201); // repeat ignored
    expect((await as(r3.token).get(`/threads/${t.id}`).expect(200)).body.status).toBe('visible');
    await as(r3.token).post('/community/report', { kind: 'thread', id: t.id, reason: 'harassment', note: 'rude' }).expect(201);
    await as(r3.token).get(`/threads/${t.id}`).expect(404); // hidden pending review
    const q = (await A.get('/admin/community/queue').expect(200)).body.items.find((x: { id: string }) => x.id === t.id);
    expect(q.reports).toHaveLength(3);
    await request(app).get('/api/v1/admin/community/queue').set(auth(a.token)).expect(403);
    await A.post(`/admin/community/thread/${t.id}/moderate`, { action: 'approve' }).expect(400);
    await A.post(`/admin/community/thread/${t.id}/moderate`, { action: 'approve', reason: 'reports not upheld' }).expect(200);
    expect((await as(r3.token).get(`/threads/${t.id}`).expect(200)).body.status).toBe('visible');
    expect((await pool.query("SELECT count(*)::int AS n FROM content_reports WHERE target_id=$1 AND status='open'", [t.id])).rows[0].n).toBe(0);
    // One child-safety report hides at once; removal notifies the author.
    await as(r1.token).post('/community/report', { kind: 'thread', id: t.id, reason: 'child-safety' }).expect(201);
    await as(r2.token).get(`/threads/${t.id}`).expect(404);
    await A.post(`/admin/community/thread/${t.id}/moderate`, { action: 'remove', reason: 'asked a child for contact details' }).expect(200);
    expect(JSON.stringify((await as(a.token).get('/me/notifications')).body)).toContain('A moderator removed something you posted');
    await as(a.token).get(`/threads/${t.id}`).expect(404);
    const audit = (await A.get('/admin/audit').expect(200)).body.items.map((x: { action: string }) => x.action);
    expect(audit).toEqual(expect.arrayContaining(['community.approve', 'community.remove']));
  });

  it('GD-015/SOC-015: reviews need a finished game, are screened, voted helpful, and earn contributor badges', async () => {
    const a = await reg('va'); const b = await reg('vb');
    await as(a.token).put('/games/sprint-sums/review', { body: 'A great quick maths warm-up every morning.' }).expect(403);
    await finished(a.id, 'sprint-sums');
    await as(a.token).put('/games/sprint-sums/review', { body: 'Too short' }).expect(400);
    const rv = (await as(a.token).put('/games/sprint-sums/review', { body: 'A great quick maths warm-up every morning.' }).expect(200)).body;
    expect(rv).toMatchObject({ status: 'visible', badges: ['badge-first-review'] });
    const list = (await as(b.token).get('/games/sprint-sums/reviews').expect(200)).body;
    const mine = list.reviews.find((x: { author: string }) => x.author === a.username);
    expect(mine).toMatchObject({ helpful: 0, mine: false, voted: false });
    expect(list.canReview).toBe(false);
    await as(a.token).post(`/reviews/${mine.id}/helpful`, { helpful: true }).expect(400);
    expect((await as(b.token).post(`/reviews/${mine.id}/helpful`, { helpful: true }).expect(200)).body.helpful).toBe(1);
    expect((await as(b.token).post(`/reviews/${mine.id}/helpful`, { helpful: true }).expect(200)).body.helpful).toBe(1); // once
    for (let i = 0; i < 4; i++) { const v = await reg(`vv${i}`); await as(v.token).post(`/reviews/${mine.id}/helpful`, { helpful: true }).expect(200); }
    expect(await owns(a.id, 'badge-helpful-reviewer')).toBe(true);
    // A review with contact details is held; editing replaces it.
    await finished(b.id, 'sprint-sums');
    expect((await as(b.token).put('/games/sprint-sums/review', { body: 'Email me at someone@example.com for tips on this game' }).expect(200)).body.status).toBe('pending');
    expect((await as(a.token).get('/games/sprint-sums/reviews')).body.reviews.some((x: { author: string }) => x.author === b.username)).toBe(false);
    expect((await as(b.token).get('/games/sprint-sums/reviews')).body.reviews[0]).toMatchObject({ mine: true, status: 'pending' });
    // Forum regular badge after 10 posts that stayed up.
    const th = (await as(b.token).post('/forums/general/threads', { title: 'Counting thread', body: 'Post a number' }).expect(201)).body;
    for (let i = 1; i <= 9; i++) await as(b.token).post(`/threads/${th.id}/posts`, { body: `Number ${i}` }).expect(201);
    expect(await owns(b.id, 'badge-forum-regular')).toBe(true);
    expect((await as(b.token).get('/me/cosmetics')).body.items.find((i: { id: string }) => i.id === 'badge-forum-regular').owned).toBe(true);
  });

  it('SOC-014: polls show results after voting; feature ideas are checked by staff, voted once each, and planned ideas earn a badge', async () => {
    const A = as(adminTok);
    const a = await reg('pa'); const b = await reg('pb');
    const g = await guest(app);
    await A.post('/admin/polls', { question: 'Which game next?', options: ['Word puzzle'], closesAt: new Date(Date.now() + 86400_000).toISOString(), reason: 'qa' }).expect(400);
    const { id } = (await A.post('/admin/polls', { question: 'Which game next?', options: ['Word puzzle', 'Endless runner', 'Chess'], closesAt: new Date(Date.now() + 86400_000).toISOString(), reason: 'roadmap' }).expect(201)).body;
    await as(g.token).post(`/polls/${id}/vote`, { option: 0 }).expect(401);
    await as(a.token).post(`/polls/${id}/vote`, { option: 5 }).expect(400);
    await as(a.token).post(`/polls/${id}/vote`, { option: 1 }).expect(201);
    await as(a.token).post(`/polls/${id}/vote`, { option: 2 }).expect(409);
    const pa = (await as(a.token).get('/polls')).body.polls.find((p: { id: string }) => p.id === id);
    expect(pa).toMatchObject({ myVote: 1, total: 1, results: [0, 1, 0], open: true });
    const pb = (await as(b.token).get('/polls')).body.polls.find((p: { id: string }) => p.id === id);
    expect(pb).toMatchObject({ myVote: null, total: null, results: null });
    // Feature ideas.
    const idea = (await as(a.token).post('/ideas', { title: 'Dark mode for game pages', body: 'Easier on the eyes at night.' }).expect(201)).body;
    expect(idea.status).toBe('pending');
    expect((await as(b.token).get('/ideas')).body.ideas.some((i: { id: string }) => i.id === idea.id)).toBe(false);
    expect((await as(a.token).get('/ideas')).body.ideas.find((i: { id: string }) => i.id === idea.id)).toMatchObject({ status: 'pending', mine: true });
    await as(b.token).post(`/ideas/${idea.id}/vote`, { vote: true }).expect(409);
    await A.post(`/admin/community/idea/${idea.id}/moderate`, { action: 'approve', reason: 'fine' }).expect(200);
    expect((await as(b.token).post(`/ideas/${idea.id}/vote`, { vote: true }).expect(200)).body.votes).toBe(1);
    expect((await as(b.token).post(`/ideas/${idea.id}/vote`, { vote: true }).expect(200)).body.votes).toBe(1);
    expect((await as(b.token).get('/ideas?sort=top')).body.ideas.find((i: { id: string }) => i.id === idea.id)).toMatchObject({ votes: 1, voted: true, status: 'open' });
    await A.post(`/admin/ideas/${idea.id}`, { status: 'planned', staffNote: 'Coming next month.', reason: 'roadmap' }).expect(200);
    expect(await owns(a.id, 'badge-idea-planned')).toBe(true);
    expect(JSON.stringify((await as(a.token).get('/me/notifications')).body)).toContain('is now planned');
  });

  it('SOC-012: friends see each other\'s activity unless sharing is off; under-16s start with it off', async () => {
    const a = await reg('aa'); const b = await reg('ab'); const kid = await reg('ak', 2012);
    await pool.query('INSERT INTO friendships(user_id,friend_id) VALUES ($1,$2),($2,$1),($1,$3),($3,$1)', [a.id, b.id, kid.id]);
    await playVerifiedGlowworm(b.token);
    await as(b.token).post('/forums/general/threads', { title: 'Who else plays daily?', body: 'Every morning here.' }).expect(201);
    await playVerifiedGlowworm(kid.token);
    const feed = (await as(a.token).get('/me/feed').expect(200)).body;
    const texts = feed.items.map((i: { text: string }) => i.text);
    expect(texts).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^${b.username} unlocked `)), `${b.username} started a discussion: Who else plays daily?`]));
    expect(texts.some((t: string) => t.startsWith(kid.username))).toBe(false);
    expect((await as(kid.token).get('/me/friends')).body.settings.shareActivity).toBe(false);
    await as(b.token).put('/me/social', { presence: 'friends', requests: 'everyone', shareActivity: false }).expect(200);
    expect((await as(a.token).get('/me/feed')).body.items).toHaveLength(0);
    const g = await guest(app);
    await as(g.token).get('/me/feed').expect(401);
  });
});

describe('groups, follows, upcoming and media (Phase 4 batch D2)', () => {
  const H = { 'x-h5-client': 'web' };
  let adminTok: string;
  const reg = async (tag: string, birthYear = 1990) => {
    const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
    return { id: r.body.user.id as string, token: r.body.token as string, username: id };
  };
  const as = (t: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(t)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(t)).send(b), del: (p: string, b: object = {}) => request(app).delete(`/api/v1${p}`).set(H).set(auth(t)).send(b) });
  const runNow = (userId: string, slug: string, score: number) => pool.query(
    `INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity,variant) SELECT $1, id, 'ranked', 1, 'finished', now(), $3, 60000, 'verified', default_variant FROM games WHERE slug=$2`, [userId, slug, score]);
  const sfx = () => Math.random().toString(36).slice(2, 8);
  // A tiny PNG with a text chunk that should be stripped, and a JPEG with an EXIF (APP1) block and a comment.
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (~c) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const t = Buffer.from(type, 'latin1'); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Location\0Home address 51.5N')), chunk('IDAT', Buffer.from([0x78, 0x9c, 0x63, 0x60, 0x00, 0x00, 0x00, 0x02, 0x00, 0x01])), chunk('IEND', Buffer.alloc(0))]);
  const seg = (marker: number, body: Buffer) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')), seg(0xe1, Buffer.from('Exif\0\0GPS 51.5N phone model', 'latin1')), seg(0xfe, Buffer.from('secret comment')), seg(0xdb, Buffer.alloc(65, 1)), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0x34, 0xff, 0xd9])]);
  const upload = (t: string, body: Buffer, q = 'game=glowworm&consent=yes&caption=My%20best%20run') => request(app).post(`/api/v1/media?${q}`).set(H).set(auth(t)).set('content-type', 'application/octet-stream').send(body);
  beforeAll(async () => {
    adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'boss@example.com', password: 'admin password 123' })).body.token;
  });

  it('SOC-006/SOC-007/INN-014: teams and clubs with invite codes, roles, limits, under-16 rules, hand-over and members-only club threads', async () => {
    const a = await reg('ga'); const b = await reg('gb'); const c = await reg('gc'); const kid = await reg('gk', 2012); const g = await guest(app);
    await as(g.token).post('/groups', { kind: 'club', slug: `x-${sfx()}`, name: 'Guest club' }).expect(401);
    const teamSlug = `team-${sfx()}`;
    await as(a.token).post('/groups', { kind: 'team', slug: teamSlug, name: 'Glow Squad', joinPolicy: 'open' }).expect(400); // teams are code-only
    await as(a.token).post('/groups', { kind: 'team', slug: teamSlug, name: 'Visit www.example.com' }).expect(400); // screened name
    const team = (await as(a.token).post('/groups', { kind: 'team', slug: teamSlug, name: 'Glow Squad', game: 'glowworm' }).expect(201)).body;
    expect(team.inviteCode).toMatch(/^[A-Z2-9]{8}$/);
    await as(a.token).post('/groups', { kind: 'team', slug: `t2-${sfx()}`, name: 'Second team' }).expect(409); // one team per player
    await as(b.token).post('/groups', { kind: 'team', slug: teamSlug, name: 'Taken' }).expect(409);
    // Outsiders of a code-only team see only the name; slug join is refused; code join works.
    const outside = (await as(b.token).get(`/groups/${teamSlug}`).expect(200)).body;
    expect(outside).toMatchObject({ myRole: null, members: null, description: '' });
    expect(outside.inviteCode).toBeUndefined();
    await as(b.token).post('/groups/join', { slug: teamSlug }).expect(403);
    await as(b.token).post('/groups/join', { code: team.inviteCode.toLowerCase() }).expect(200);
    await as(kid.token).post('/groups/join', { code: team.inviteCode }).expect(200); // under-16 joins with a code from someone they know
    expect(JSON.stringify((await as(a.token).get('/me/notifications')).body)).toContain('Someone joined Glow Squad');
    const inside = (await as(b.token).get(`/groups/${teamSlug}`).expect(200)).body;
    expect(inside.myRole).toBe('member');
    expect(inside.members.map((m: { role: string }) => m.role)).toEqual(['owner', 'member', 'member']);
    expect(inside.inviteCode).toBeUndefined();
    // Roles: only the owner promotes; officers remove members below them; the owner must hand over before leaving.
    await as(b.token).post(`/groups/${teamSlug}/members/${kid.id}`, { action: 'remove' }).expect(403);
    await as(a.token).post(`/groups/${teamSlug}/members/${b.id}`, { action: 'promote' }).expect(200);
    expect((await as(b.token).get(`/groups/${teamSlug}`)).body.inviteCode).toBe(team.inviteCode);
    await as(b.token).post(`/groups/${teamSlug}/members/${a.id}`, { action: 'remove' }).expect(403);
    await as(b.token).post(`/groups/${teamSlug}/members/${kid.id}`, { action: 'remove' }).expect(200);
    const fresh = (await as(b.token).post(`/groups/${teamSlug}/code`).expect(200)).body.inviteCode;
    expect(fresh).not.toBe(team.inviteCode);
    await as(c.token).post('/groups/join', { code: team.inviteCode }).expect(404); // old code is dead
    await as(a.token).post(`/groups/${teamSlug}/leave`).expect(409);
    await as(a.token).post(`/groups/${teamSlug}/members/${b.id}`, { action: 'transfer' }).expect(200);
    expect((await as(a.token).get(`/groups/${teamSlug}`)).body.myRole).toBe('officer');
    await as(a.token).post(`/groups/${teamSlug}/leave`).expect(204);
    // Clubs: open clubs are listed and joinable by slug (16+); under-16s can't make open groups or join by slug.
    const clubSlug = `club-${sfx()}`;
    await as(kid.token).post('/groups', { kind: 'club', slug: clubSlug, name: 'Kid club', joinPolicy: 'open' }).expect(400);
    await as(c.token).post('/groups', { kind: 'club', slug: clubSlug, name: 'Puzzle Pals', description: 'We like calm puzzles.', joinPolicy: 'open' }).expect(201);
    expect((await request(app).get('/api/v1/groups?kind=club&q=Puzzle%20Pals').expect(200)).body.groups.map((x: { slug: string }) => x.slug)).toContain(clubSlug);
    expect((await request(app).get('/api/v1/groups').expect(200)).body.groups.map((x: { slug: string }) => x.slug)).not.toContain(teamSlug); // code-only stays unlisted
    await as(kid.token).post('/groups/join', { slug: clubSlug }).expect(403);
    await as(a.token).post('/groups/join', { slug: clubSlug }).expect(200);
    expect((await as(a.token).get('/groups')).body.mine.map((m: { slug: string }) => m.slug)).toContain(clubSlug);
    // Members-only club threads: hidden from outsiders, from public forum lists and from search.
    const word = `clubword${sfx()}`;
    const t = (await as(a.token).post(`/groups/${clubSlug}/threads`, { title: 'Weekly puzzle night', body: `Bring snacks ${word}` }).expect(201)).body;
    await as(b.token).post(`/groups/${clubSlug}/threads`, { title: 'Let me in', body: 'please' }).expect(404);
    expect((await as(c.token).get(`/groups/${clubSlug}/threads`).expect(200)).body.threads.map((x: { id: string }) => x.id)).toContain(t.id);
    await as(b.token).get(`/groups/${clubSlug}/threads`).expect(404);
    await as(b.token).get(`/threads/${t.id}`).expect(404);
    await as(b.token).post(`/threads/${t.id}/posts`, { body: 'Hello?' }).expect(404);
    expect((await as(c.token).get(`/threads/${t.id}`).expect(200)).body.group).toBe(clubSlug);
    await as(c.token).post(`/threads/${t.id}/posts`, { body: 'Count me in.' }).expect(201);
    expect((await request(app).get(`/api/v1/forums/search?q=${word}`).expect(200)).body.results).toHaveLength(0);
    for (const cat of ['general', 'game-talk']) expect((await as(c.token).get(`/forums/${cat}`)).body.threads.map((x: { id: string }) => x.id)).not.toContain(t.id);
    // Reports work on groups too.
    const gid = (await pool.query('SELECT id FROM groups WHERE slug=$1', [clubSlug])).rows[0].id;
    await as(b.token).post('/community/report', { kind: 'group', id: gid, reason: 'child-safety' }).expect(201);
    expect((await request(app).get('/api/v1/groups').expect(200)).body.groups.map((x: { slug: string }) => x.slug)).not.toContain(clubSlug); // hidden pending review
    expect((await as(adminTok).get('/admin/community/queue').expect(200)).body.items.some((x: { id: string; kind: string }) => x.id === gid && x.kind === 'group')).toBe(true);
    await as(adminTok).post(`/admin/community/group/${gid}/moderate`, { action: 'approve', reason: 'checked' }).expect(200);
    expect((await request(app).get('/api/v1/groups').expect(200)).body.groups.map((x: { slug: string }) => x.slug)).toContain(clubSlug);
  });

  it('SCR-007: team boards, the team leaderboard scope and weekly team rankings', async () => {
    const a = await reg('ta'); const b = await reg('tb'); const out = await reg('to');
    const slug = `tb-${sfx()}`;
    const code = (await as(a.token).post('/groups', { kind: 'team', slug, name: 'Board Team' }).expect(201)).body.inviteCode;
    await as(b.token).post('/groups/join', { code }).expect(200);
    await runNow(a.id, 'reflex-lab', 5100); await runNow(a.id, 'reflex-lab', 4000); await runNow(b.id, 'reflex-lab', 5050); await runNow(out.id, 'reflex-lab', 9999);
    const board = (await as(a.token).get(`/groups/${slug}/board?game=reflex-lab`).expect(200)).body;
    expect(board.entries.map((e: { name: string; score: number }) => [e.name, e.score])).toEqual([[a.username, 5100], [b.username, 5050]]);
    expect(board.teamScore).toBe(10150);
    await as(out.token).get(`/groups/${slug}/board?game=reflex-lab`).expect(404); // private team
    const scoped = (await as(b.token).get('/leaderboards/reflex-lab?scope=team&period=weekly&limit=100').expect(200)).body;
    expect(scoped.entries.map((e: { name: string }) => e.name)).toEqual([a.username, b.username]);
    await as(out.token).get('/leaderboards/reflex-lab?scope=team').expect(400);
    await request(app).get('/api/v1/leaderboards/reflex-lab?scope=team').expect(401);
    const ranks = (await request(app).get('/api/v1/teams/rankings?game=reflex-lab').expect(200)).body;
    expect(ranks.entries.find((e: { slug: string }) => e.slug === slug)).toMatchObject({ score: 10150, counted: 2 });
  });

  it('GD-018/DIS-039: follow games and developers, update and release notifications, upcoming games and wishlists', async () => {
    const A = as(adminTok);
    const f = await reg('fa'); const w = await reg('fw'); const g = await guest(app);
    await as(g.token).put('/follows', { kind: 'game', target: 'glowworm', follow: true }).expect(401);
    await as(f.token).put('/follows', { kind: 'game', target: 'no-such-game', follow: true }).expect(404);
    await as(f.token).put('/follows', { kind: 'game', target: 'glowworm', follow: true }).expect(200);
    await as(f.token).put('/follows', { kind: 'developer', target: 'H5 Platform Studio', follow: true }).expect(200);
    expect((await as(f.token).get('/me/follows').expect(200)).body.follows.map((x: { kind: string }) => x.kind).sort()).toEqual(['developer', 'game']);
    const v = `9.${Date.now() % 100000}`;
    await A.post('/admin/games/glowworm/updates', { version: v, notes: 'Smoother turning.', reason: 'release' }).expect(201);
    expect(JSON.stringify((await as(f.token).get('/me/notifications')).body)).toContain('Glowworm was updated');
    // Seeded upcoming originals are listed; wishlist them.
    const up = (await request(app).get('/api/v1/upcoming').expect(200)).body.items.map((x: { slug: string }) => x.slug);
    expect(up).toEqual(expect.arrayContaining(['number-garden', 'word-weave', 'pop-drift', 'trail-runner', 'lane-dodge', 'cross-and-ring', 'tower-tactics']));
    const slug = `soon-${sfx()}`;
    await as(f.token).post('/admin/upcoming', { slug, title: 'Soon Game', description: 'A game that is coming soon.', expected: 'Spring', reason: 'announce' }).expect(403);
    await A.post('/admin/upcoming', { slug, title: 'Soon Game', description: 'A game that is coming soon.', expected: 'Spring' }).expect(400); // reason required
    await A.post('/admin/upcoming', { slug, title: 'Soon Game', description: 'A game that is coming soon.', expected: 'Spring', reason: 'announce' }).expect(201);
    await as(w.token).put(`/wishlist/${slug}`, { wish: true }).expect(200);
    expect((await as(w.token).get('/upcoming')).body.items.find((x: { slug: string }) => x.slug === slug).wished).toBe(true);
    await as(w.token).put('/wishlist/nope-not-here', { wish: true }).expect(404);
    // Publishing a draft with that slug releases it and tells wishlisters and developer followers.
    await pool.query(`INSERT INTO games(slug,title,short_description,description,how_to_play,developer,release_date,source,entry_path,thumbnail_path,orientation,devices,inputs,session_minutes,difficulty,verification,size_kb,status)
      SELECT $1, 'Soon Game', short_description, description, how_to_play, developer, release_date, source, entry_path, thumbnail_path, orientation, devices, inputs, session_minutes, difficulty, verification, size_kb, 'draft' FROM games WHERE slug='glowworm'`, [slug]);
    await A.post(`/admin/upcoming`, { slug, title: 'Dupe', description: 'Duplicate entry here', expected: 'Soon', reason: 'dupe' }).expect(409);
    await request(app).patch(`/api/v1/admin/games/${slug}`).set(H).set(auth(adminTok)).send({ status: 'published', reason: 'launch day' }).expect(200);
    expect(JSON.stringify((await as(w.token).get('/me/notifications')).body)).toContain('Soon Game is out now');
    expect(JSON.stringify((await as(f.token).get('/me/notifications')).body)).toContain('Soon Game is out now');
    const rel = (await request(app).get('/api/v1/upcoming').expect(200)).body.items.find((x: { slug: string }) => x.slug === slug);
    expect(rel).toMatchObject({ status: 'released', gameSlug: slug });
    await as(w.token).put(`/wishlist/${slug}`, { wish: true }).expect(404); // released: no more wishing
    await request(app).patch(`/api/v1/admin/games/${slug}`).set(H).set(auth(adminTok)).send({ status: 'hidden', reason: 'test cleanup' }).expect(200);
    // Unfollow.
    await as(f.token).put('/follows', { kind: 'game', target: 'glowworm', follow: false }).expect(200);
    expect((await as(f.token).get('/me/follows')).body.follows.map((x: { kind: string }) => x.kind)).toEqual(['developer']);
  });

  it('SOC-016/SOC-017: shared screenshots and clips are sniffed, stripped of metadata, held for moderation, reportable and removable', async () => {
    const A = as(adminTok);
    const p = await reg('ma'); const other = await reg('mb'); const kid = await reg('mk', 2012);
    await upload(p.token, png, 'game=glowworm').expect(400); // consent is required
    await upload(kid.token, png).expect(403);
    await upload(p.token, Buffer.from('GIF89a not allowed')).expect(400);
    await upload(p.token, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 99])).expect(400); // damaged
    await upload(p.token, png, 'game=glowworm&consent=yes&caption=see%20www.example.com').expect(400);
    const up = (await upload(p.token, png).expect(201)).body;
    expect(up.status).toBe('pending');
    const file = (await request(app).get(`/api/v1/media/${up.id}/file`).set(auth(p.token)).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (x: Buffer) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); }).expect(200));
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    const stored = file.body as Buffer;
    expect(stored.includes(Buffer.from('Home address'))).toBe(false);
    expect(stored.includes(Buffer.from('IDAT'))).toBe(true);
    await request(app).get(`/api/v1/media/${up.id}/file`).set(auth(other.token)).expect(404); // pending: owner and staff only
    await request(app).get(`/api/v1/media/${up.id}/file`).expect(404);
    expect((await as(other.token).get('/games/glowworm/media').expect(200)).body.items.map((x: { id: string }) => x.id)).not.toContain(up.id);
    expect((await as(p.token).get('/games/glowworm/media').expect(200)).body.items.find((x: { id: string }) => x.id === up.id)).toMatchObject({ status: 'pending', mine: true });
    // JPEG: EXIF and comments dropped, picture data kept.
    const j = (await upload(p.token, jpeg).expect(201)).body;
    const jfile = (await request(app).get(`/api/v1/media/${j.id}/file`).set(auth(adminTok)).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (x: Buffer) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); }).expect(200)).body as Buffer;
    expect(jfile.includes(Buffer.from('GPS'))).toBe(false);
    expect(jfile.includes(Buffer.from('secret comment'))).toBe(false);
    expect(jfile.includes(Buffer.from('JFIF'))).toBe(true);
    expect(jfile.subarray(-2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
    // A short WebM clip header is accepted as a clip.
    const clip = (await upload(p.token, Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)]), 'game=glowworm&consent=yes&caption=clip&credit=me').expect(201)).body;
    expect((await pool.query('SELECT kind, mime FROM media_shares WHERE id=$1', [clip.id])).rows[0]).toEqual({ kind: 'video', mime: 'video/webm' });
    // Moderation: staff only, reason required, audited, uploader told.
    await request(app).get('/api/v1/admin/media').set(auth(p.token)).expect(403);
    expect((await A.get('/admin/media').expect(200)).body.items.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([up.id, j.id, clip.id]));
    await A.post(`/admin/media/${up.id}`, { action: 'approve' }).expect(400);
    await A.post(`/admin/media/${up.id}`, { action: 'approve', reason: 'looks fine' }).expect(200);
    await A.post(`/admin/media/${j.id}`, { action: 'reject', note: 'Too blurry to see the game.', reason: 'quality' }).expect(200);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE target IN ($1,$2) AND action LIKE 'media.%'", [`media:${up.id}`, `media:${j.id}`])).rows[0].n).toBe(2);
    expect(JSON.stringify((await as(p.token).get('/me/notifications')).body)).toContain('now public');
    expect((await as(p.token).get('/games/glowworm/media')).body.items.find((x: { id: string }) => x.id === j.id)).toMatchObject({ status: 'rejected', reviewNote: 'Too blurry to see the game.' });
    await request(app).get(`/api/v1/media/${up.id}/file`).expect(200); // approved is public
    expect((await request(app).get('/api/v1/games/glowworm/media').expect(200)).body.items.map((x: { id: string }) => x.id)).toContain(up.id);
    // Reports put it back in the queue; blocking hides it.
    await as(other.token).post('/community/report', { kind: 'media', id: up.id, reason: 'spam' }).expect(201);
    expect((await A.get('/admin/media')).body.items.find((x: { id: string }) => x.id === up.id).reports).toBe(1);
    await as(other.token).post('/blocks', { id: p.id }).expect(201);
    expect((await as(other.token).get('/games/glowworm/media')).body.items.map((x: { id: string }) => x.id)).not.toContain(up.id);
    await as(other.token).del(`/blocks/${p.id}`).expect(204);
    // Owner deletes; file goes.
    await as(other.token).del(`/media/${up.id}`).expect(404);
    await as(p.token).del(`/media/${up.id}`).expect(204);
    await request(app).get(`/api/v1/media/${up.id}/file`).expect(404);
    // Data export lists shares, groups and follows; account deletion removes them.
    const ex = (await as(p.token).get('/me/export').expect(200)).body;
    expect(ex.mediaShares.map((m: { id: string }) => m.id).sort()).toEqual([j.id, clip.id].sort());
    expect(ex).toHaveProperty('groups'); expect(ex).toHaveProperty('follows'); expect(ex).toHaveProperty('wishlist');
    await as(p.token).del('/me', { password: 'a long password 123' }).expect(204);
    expect((await pool.query("SELECT count(*)::int AS n FROM media_shares WHERE user_id=$1 AND status <> 'removed'", [p.id])).rows[0].n).toBe(0);
  });

  it('account deletion hands an owned group to the next member, or closes it when empty', async () => {
    const o = await reg('oa'); const m = await reg('ob'); const solo = await reg('oc');
    const s1 = `own-${sfx()}`; const s2 = `own-${sfx()}`;
    const code = (await as(o.token).post('/groups', { kind: 'club', slug: s1, name: 'Hand Over Club' }).expect(201)).body.inviteCode;
    await as(m.token).post('/groups/join', { code }).expect(200);
    await as(solo.token).post('/groups', { kind: 'club', slug: s2, name: 'Lonely Club' }).expect(201);
    await as(o.token).del('/me', { password: 'a long password 123' }).expect(204);
    await as(solo.token).del('/me', { password: 'a long password 123' }).expect(204);
    expect((await as(m.token).get(`/groups/${s1}`).expect(200)).body.myRole).toBe('owner');
    await request(app).get(`/api/v1/groups/${s2}`).expect(404);
  });
});

describe('family profiles, shared devices and handoff (Phase 4 batch E)', () => {
  const H = { 'x-h5-client': 'web' };
  const reg = async (tag: string, birthYear = 1985) => {
    const id = `${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`.slice(0, 20);
    const r = await request(app).post('/api/v1/auth/register').set(H).send({ birthYear, email: `${id}@example.com`, password: 'a long password 123', username: id }).expect(201);
    return { id: r.body.user.id as string, token: r.body.token as string, username: id };
  };
  const as = (t: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(t)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(t)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(t)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(t)).send(b), del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(t)) });
  const cookieOf = (res: request.Response, name: string) => ((res.headers['set-cookie'] as unknown as string[]) ?? []).find((c) => c.startsWith(`${name}=`))!.split(';')[0]!;
  const tokenOf = (res: request.Response) => decodeURIComponent(cookieOf(res, 'h5_session').split('=')[1]!);
  /** Sets up a parent with a PIN, a family device cookie and one child profile with no bedtime. */
  const family = async () => {
    const p = await reg('fp');
    await as(p.token).put('/family/pin', { pin: '2468', password: 'a long password 123' }).expect(200);
    const kid = (await as(p.token).post('/family/profiles', { name: 'Robin', avatar: 'fox', birthYear: new Date().getUTCFullYear() - 8, bedtimeStart: null, bedtimeEnd: null, timezone: 'Europe/London' }).expect(201)).body.id as string;
    const dev = await as(p.token).post('/family/devices', { label: 'Living room tablet' }).expect(201);
    return { p, kid, device: cookieOf(dev, 'h5_family') };
  };
  const switchTo = (device: string, body: object, session?: string) => {
    const r = request(app).post('/api/v1/family/switch').set(H).set('Cookie', [device, ...(session ? [session] : [])]).send(body);
    return r;
  };

  it('UX-008: an adult creates child profiles with safe defaults; children can be under 13 only as managed profiles; time settings are validated and audited', async () => {
    const teen = await reg('ft', new Date().getUTCFullYear() - 15);
    await as(teen.token).get('/family').expect(403);
    await as(teen.token).post('/family/profiles', { name: 'Sib', birthYear: 2018 }).expect(403);
    const g = await guest(app);
    await as(g.token).get('/family').expect(401);
    const p = await reg('fa');
    await as(p.token).post('/family/profiles', { name: 'Visit www.example.com', birthYear: 2018 }).expect(400);
    await as(p.token).post('/family/profiles', { name: 'Old', birthYear: 1990 }).expect(400); // not a child
    await as(p.token).post('/family/profiles', { name: 'Sam', birthYear: 2019, timezone: 'Mars/Base' }).expect(400);
    const id = (await as(p.token).post('/family/profiles', { name: 'Sam', avatar: 'owl', birthYear: new Date().getUTCFullYear() - 7 }).expect(201)).body.id;
    const row = (await pool.query('SELECT kind, email, password_hash, age_band, managed_by, show_on_leaderboards, presence, friend_requests, share_activity FROM users WHERE id=$1', [id])).rows[0];
    expect(row).toMatchObject({ kind: 'guest', email: null, password_hash: null, age_band: 'under-13', managed_by: p.id, show_on_leaderboards: false, presence: 'nobody', friend_requests: 'nobody', share_activity: false });
    await expect(pool.query("UPDATE users SET managed_by=NULL WHERE id=$1", [id])).rejects.toThrow(); // under-13 only as a managed profile
    const fam = (await as(p.token).get('/family').expect(200)).body;
    expect(fam.profiles[0]).toMatchObject({ id, name: 'Sam', ageBand: 'under-13', settings: { dailyMinutes: 60, bedtimeStart: 20, bedtimeEnd: 7, picksOnly: false } });
    await as(p.token).patch(`/family/profiles/${id}`, { dailyMinutes: 30, bedtimeStart: null, picksOnly: true }).expect(200);
    expect((await as(p.token).get('/family')).body.profiles[0].settings).toMatchObject({ dailyMinutes: 30, bedtimeStart: null, picksOnly: true });
    const other = await reg('fo');
    await as(other.token).patch(`/family/profiles/${id}`, { dailyMinutes: 600 }).expect(404);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE actor_id=$1 AND action LIKE 'family.%'", [p.id])).rows[0].n).toBe(2);
    for (let i = 0; i < 5; i++) await as(p.token).post('/family/profiles', { name: `Kid${i}`, birthYear: 2016 }).expect(201);
    await as(p.token).post('/family/profiles', { name: 'Seventh', birthYear: 2016 }).expect(409);
  });

  it('PLY-027: a family device switches to a child without a password and back to the parent only with the PIN; wrong PINs lock', async () => {
    const { p, kid, device } = await family();
    await request(app).get('/api/v1/family/device').expect(404); // not a family device
    const who = (await request(app).get('/api/v1/family/device').set('Cookie', device).expect(200)).body;
    expect(who.profiles.map((x: { name: string; parent: boolean }) => [x.name, x.parent])).toEqual([[p.username, true], ['Robin', false]]);
    const toKid = await switchTo(device, { profileId: kid }).expect(200);
    const kidTok = tokenOf(toKid);
    const me = (await request(app).get('/api/v1/auth/me').set(auth(kidTok)).expect(200)).body.user;
    expect(me).toMatchObject({ id: kid, kind: 'guest', managed: true, displayName: 'Robin' });
    // A child can't use the parent tools, friends, forums, groups, media or quick match, and can't reset or merge.
    await as(kidTok).get('/family').expect(401);
    await as(kidTok).post('/friends/requests', { code: 'ABCDEFGH' }).expect(401);
    await as(kidTok).post('/forums/general/threads', { title: 'Hello there', body: 'Hi' }).expect(401);
    await as(kidTok).post('/rooms/quick', { game: 'stack-four' }).expect(403);
    await as(kidTok).post('/me/reset').expect(400);
    await as(kidTok).post('/handoffs', { game: 'glowworm' }).expect(403);
    // Back to the parent: PIN needed; wrong PINs count and lock after five.
    await switchTo(device, { profileId: p.id }).expect(401);
    for (let i = 0; i < 3; i++) await switchTo(device, { profileId: p.id, pin: '1111' }).expect(401);
    const back = await switchTo(device, { profileId: p.id, pin: '2468' }, `h5_session=${kidTok}`).expect(200);
    await request(app).get('/api/v1/auth/me').set(auth(kidTok)).expect(401); // the child session ended on switch
    expect((await request(app).get('/api/v1/auth/me').set(auth(tokenOf(back))).expect(200)).body.user.id).toBe(p.id);
    for (let i = 0; i < 5; i++) await switchTo(device, { profileId: p.id, pin: '1111' }).expect(401);
    await switchTo(device, { profileId: p.id, pin: '2468' }).expect(429);
    // Another family's child or a stranger's id can't be reached; a removed device stops working.
    const other = await family();
    await switchTo(device, { profileId: other.kid }).expect(404);
    const devId = (await as(p.token).get('/family')).body.devices[0].id;
    await as(p.token).del(`/family/devices/${devId}`).expect(204);
    await switchTo(device, { profileId: kid }).expect(403);
  });

  it('UX-008: time settings: daily allowance, bedtime and family picks block new runs; logging in from a child session never merges', async () => {
    const { p, kid, device } = await family();
    const kidTok = tokenOf(await switchTo(device, { profileId: kid }).expect(200));
    await as(kidTok).post('/game-sessions', { gameSlug: 'glowworm', mode: 'practice' }).expect(201);
    // Family picks only.
    await as(p.token).patch(`/family/profiles/${kid}`, { picksOnly: true }).expect(200);
    expect((await as(kidTok).post('/game-sessions', { gameSlug: 'sprint-sums' }).expect(403)).body.error.code).toBe('family_limit');
    await as(p.token).put('/family/picks/sprint-sums', { pick: true }).expect(200);
    await as(kidTok).post('/game-sessions', { gameSlug: 'sprint-sums' }).expect(201);
    // Daily allowance: 61 minutes played today against a 60-minute limit.
    await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,started_at,finished_at,score,duration_ms,integrity) SELECT $1, id, 'practice', 1, 'finished', now() - interval '2 minutes', now(), 1, 3660000, 'plausible' FROM games WHERE slug='sprint-sums'`, [kid]);
    const lim = (await as(kidTok).get('/me/family-limits').expect(200)).body;
    expect(lim).toMatchObject({ managed: true, dailyMinutes: 60, minutesLeft: 0 });
    expect(lim.blocked).toContain('game time for today');
    expect((await as(kidTok).post('/game-sessions', { gameSlug: 'sprint-sums' }).expect(403)).body.error.message).toContain('game time for today');
    await as(p.token).patch(`/family/profiles/${kid}`, { dailyMinutes: 0 }).expect(200);
    await as(kidTok).post('/game-sessions', { gameSlug: 'sprint-sums' }).expect(201);
    // Bedtime covering the current hour in the child's time zone.
    const h = (await pool.query("SELECT extract(hour FROM now() AT TIME ZONE 'Europe/London')::int AS h")).rows[0].h;
    await as(p.token).patch(`/family/profiles/${kid}`, { bedtimeStart: h, bedtimeEnd: (h + 2) % 24 }).expect(200);
    expect((await as(kidTok).post('/game-sessions', { gameSlug: 'sprint-sums' }).expect(403)).body.error.message).toContain('bedtime');
    expect((await as(p.token).get('/family')).body.profiles[0].todayMinutes).toBeGreaterThanOrEqual(61);
    // Signing in from a child session never moves the child's progress into the account.
    const xpBefore = (await pool.query('SELECT xp FROM users WHERE id=$1', [p.id])).rows[0].xp;
    await request(app).post('/api/v1/auth/login').set(H).set(auth(kidTok)).send({ email: `${p.username}@example.com`, password: 'a long password 123', guestProgress: 'merge' }).expect(200);
    expect((await pool.query('SELECT managed_by, deleted_at FROM users WHERE id=$1', [kid])).rows[0]).toMatchObject({ managed_by: p.id, deleted_at: null });
    expect((await pool.query('SELECT xp FROM users WHERE id=$1', [p.id])).rows[0].xp).toBe(xpBefore);
  });

  it('UX-008: private family rooms admit only the family; a child cannot enter other rooms; removing a profile and deleting the parent clean up', async () => {
    const { p, kid, device } = await family();
    const kidTok = tokenOf(await switchTo(device, { profileId: kid }).expect(200));
    const stranger = await guest(app);
    const fam = (await as(p.token).post('/rooms', { game: 'stack-four', family: true }).expect(201)).body.code;
    await as(stranger.token).post(`/rooms/${fam}/join`).expect(404);
    await as(stranger.token).get(`/rooms/${fam}`).expect(404);
    expect((await as(kidTok).post(`/rooms/${fam}/join`).expect(200)).body.seat).toBe(1);
    const kidRoom = (await as(kidTok).post('/rooms', { game: 'stack-four' }).expect(201)).body.code;
    expect((await pool.query('SELECT family_id, pool FROM rooms WHERE code=$1', [kidRoom])).rows[0]).toEqual({ family_id: p.id, pool: 'family' });
    await as(stranger.token).post(`/rooms/${kidRoom}/join`).expect(404);
    const open = (await as(stranger.token).post('/rooms', { game: 'stack-four' }).expect(201)).body.code;
    await as(kidTok).post(`/rooms/${open}/join`).expect(404);
    await as(kidTok).get(`/rooms/${open}`).expect(404);
    // Export lists the family; removing a profile signs it out; deleting the parent removes the children and devices.
    const ex = (await as(p.token).get('/me/export').expect(200)).body;
    expect(ex.familyProfiles.map((x: { display_name: string }) => x.display_name)).toEqual(['Robin']);
    const kid2 = (await as(p.token).post('/family/profiles', { name: 'Ash', birthYear: 2015 }).expect(201)).body.id;
    const kid2Tok = tokenOf(await switchTo(device, { profileId: kid2 }).expect(200));
    await as(p.token).del(`/family/profiles/${kid2}`).expect(204);
    await request(app).get('/api/v1/auth/me').set(auth(kid2Tok)).expect(401);
    await as(p.token).del('/me').send({ password: 'a long password 123' }).expect(204);
    await request(app).get('/api/v1/auth/me').set(auth(kidTok)).expect(401);
    expect((await pool.query('SELECT deleted_at IS NOT NULL AS gone FROM users WHERE id=$1', [kid])).rows[0].gone).toBe(true);
    await switchTo(device, { profileId: kid }).expect(403);
  });

  it('PLY-028: QR handoff codes are one-time and short-lived; a guest moves to an empty browser, a player must sign in; levels only for level games', async () => {
    const g = await guest(app);
    const h = (await as(g.token).post('/handoffs', { game: 'prism-breaker', level: 3 }).expect(201)).body;
    expect(h).toMatchObject({ path: `/handoff/${h.code}`, expiresInMinutes: 10, guest: true });
    const red = await request(app).post(`/api/v1/handoffs/${h.code.toLowerCase()}/redeem`).set(H).expect(200);
    expect(red.body).toMatchObject({ target: '/game/prism-breaker?level=3', signedIn: 'guest' });
    expect((await request(app).get('/api/v1/auth/me').set(auth(tokenOf(red))).expect(200)).body.user.id).toBe(g.id);
    await request(app).post(`/api/v1/handoffs/${h.code}/redeem`).set(H).expect(404); // one use
    // Level is dropped for games without levels; expired codes fail.
    const h2 = (await as(g.token).post('/handoffs', { game: 'glowworm', level: 3 }).expect(201)).body;
    await pool.query("UPDATE handoffs SET expires_at=now() - interval '1 second' WHERE code=$1", [h2.code]);
    await request(app).post(`/api/v1/handoffs/${h2.code}/redeem`).set(H).expect(404);
    const h3 = (await as(g.token).post('/handoffs', { game: 'glowworm', level: 3 }).expect(201)).body;
    const other = await guest(app);
    expect((await as(other.token).post(`/handoffs/${h3.code}/redeem`).expect(200)).body).toEqual({ target: '/game/glowworm', signedIn: 'other' });
    // A player's handoff never signs another browser in.
    const p = await reg('hp');
    const hp = (await as(p.token).post('/handoffs', { game: 'glowworm' }).expect(201)).body;
    const r = await request(app).post(`/api/v1/handoffs/${hp.code}/redeem`).set(H).expect(200);
    expect(r.body).toEqual({ target: '/game/glowworm', signedIn: 'sign-in-needed' });
    expect(r.headers['set-cookie']).toBeUndefined();
    const hp2 = (await as(p.token).post('/handoffs', { game: 'glowworm' }).expect(201)).body;
    expect((await as(p.token).post(`/handoffs/${hp2.code}/redeem`).expect(200)).body.signedIn).toBe('same');
  });
});
