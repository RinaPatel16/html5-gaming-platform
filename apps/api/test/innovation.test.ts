import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';

let pool: pg.Pool; let app: Express;
const H = { 'x-h5-client': 'web' };
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  return (await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201)).body.token as string;
}
async function run(token: string, slug: string, score: number, o: { mode?: string; durationMs?: number; integrity?: string; at?: string; replay?: unknown } = {}) {
  const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: slug, mode: o.mode ?? 'practice' });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  await pool.query("UPDATE game_sessions SET status='finished', finished_at=COALESCE($5::timestamptz, now()), score=$2, duration_ms=$3, integrity=$4, replay=$6 WHERE id=$1",
    [s.body.sessionId, score, o.durationMs ?? 60_000, o.integrity ?? 'verified', o.at ?? null, o.replay === undefined ? null : JSON.stringify(o.replay)]);
  return s.body.sessionId as string;
}
beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { await pool.query("UPDATE feature_flags SET enabled=false WHERE key='publisher-portal'"); await pool.end(); });

describe('INN-001: Play Concierge', () => {
  it('answers with real catalogue games and the reasons, relaxes conditions out loud, and abstains when unsure', async () => {
    const ok = (await request(app).post('/api/v1/concierge').set(H).send({ message: 'a relaxing puzzle' }).expect(200)).body;
    expect(ok.abstained).toBe(false);
    expect(ok.games.length).toBeGreaterThan(0);
    const real = new Set((await pool.query("SELECT slug FROM games WHERE status='published'")).rows.map((x) => x.slug));
    for (const g of ok.games) { expect(real.has(g.slug)).toBe(true); expect(g.moods).toContain('relax'); expect(g.why).toMatch(/relax/); }
    const unsure = (await request(app).post('/api/v1/concierge').set(H).send({ message: 'qwxz blorp' }).expect(200)).body;
    expect(unsure).toMatchObject({ abstained: true, games: [] });
    const relaxed = (await request(app).post('/api/v1/concierge').set(H).send({ message: 'hard relaxing 1 minute two player card game for kids' }).expect(200)).body;
    expect(relaxed.abstained ? relaxed.games : relaxed.dropped.length).toBeTruthy();
    const named = (await request(app).post('/api/v1/concierge').set(H).send({ message: 'glowworm' }).expect(200)).body;
    expect(named.games[0].slug).toBe('glowworm');
  });
});

describe('INN-002, INN-003, INN-009, PLY-031: yearbook, skill journey, coach and adaptive help', () => {
  it('yearbook only with opt-in; skill stages from verified scores; coach only after practice; adaptive help only with consent', async () => {
    const me = await player('yearbookuser');
    const y = new Date().getUTCFullYear();
    await run(me, 'glowworm', 100, { at: `${y}-03-01T10:00:00Z` });
    await run(me, 'glowworm', 140, { at: `${y}-03-02T10:00:00Z` });
    await run(me, 'glowworm', 180, { at: `${y}-03-03T10:00:00Z` });
    await run(me, 'sprint-sums', 50, { at: `${y}-05-01T10:00:00Z`, integrity: 'unverified' });
    expect((await request(app).get('/api/v1/me/yearbook').set(auth(me)).expect(200)).body).toEqual({ optIn: false, year: y });
    await request(app).put('/api/v1/me/yearbook').set(H).set(auth(me)).send({ optIn: true }).expect(200);
    const yb = (await request(app).get('/api/v1/me/yearbook').set(auth(me)).expect(200)).body;
    expect(yb).toMatchObject({ optIn: true, runs: 4, minutes: 4, games: 2, daysPlayed: 4, longestStreak: 3, busiestMonth: 'March' });
    expect(yb.top[0]).toMatchObject({ slug: 'glowworm', runs: 3, best: 180 });
    expect(yb.top[1]).toMatchObject({ slug: 'sprint-sums', best: null }); // unverified scores are not "bests"

    // Skill journey: five other players with lower and higher bests.
    for (const [i, s] of [50, 90, 120, 160, 400].entries()) { const o = await player(`journey${i}`); await run(o, 'glowworm', s); }
    const j = (await request(app).get('/api/v1/me/skill-journey').set(auth(me)).expect(200)).body.items;
    expect(j).toEqual([expect.objectContaining({ slug: 'glowworm', best: 180, players: 6, percentile: 80, stage: 'Expert', nextStage: 'Master', trend: 'up' })]);
    expect(j[0].nextScore).toBeGreaterThan(180);

    // Coach: practice only.
    const p = await run(me, 'glowworm', 90, { durationMs: 12_000 });
    const tip = (await request(app).get(`/api/v1/game-sessions/${p}/coach`).set(auth(me)).expect(200)).body;
    expect(tip).toMatchObject({ kind: 'basics', source: 'game' });
    const good = await run(me, 'glowworm', 500);
    expect((await request(app).get(`/api/v1/game-sessions/${good}/coach`).set(auth(me)).expect(200)).body).toMatchObject({ kind: 'push', note: expect.stringMatching(/beat your usual/) });
    const ranked = await run(me, 'glowworm', 300, { mode: 'ranked' });
    expect((await request(app).get(`/api/v1/game-sessions/${ranked}/coach`).set(auth(me)).expect(403)).body.error.code).toBe('not_in_ranked');
    await request(app).get(`/api/v1/game-sessions/${p}/coach`).set(auth(await player('notowner'))).expect(404);

    // Adaptive help: off by default; with consent, three short runs suggest the how-to and the easier board.
    expect((await request(app).get('/api/v1/games/stack-four/adaptive').set(auth(me)).expect(200)).body).toEqual({ enabled: false });
    await request(app).put('/api/v1/me/adaptive-help').set(H).set(auth(me)).send({ enabled: true }).expect(200);
    for (let i = 0; i < 3; i++) await run(me, 'stack-four', 1, { durationMs: 5_000 });
    expect((await request(app).get('/api/v1/games/stack-four/adaptive').set(auth(me)).expect(200)).body).toMatchObject({ enabled: true, struggling: true, showHowTo: true, suggestVariant: 'easy' });
  });
});

describe('INN-008, INN-010: shared profile and replays', () => {
  it('a partner reads a public profile only with a live code; replays are private until shared', async () => {
    const me = await player('profileuser');
    const sid = await run(me, 'glowworm', 222, { replay: { moves: [1, 2, 3] } });
    const share = (await request(app).post('/api/v1/me/profile-shares').set(H).set(auth(me)).send({ label: 'Arcade Partner' }).expect(201)).body;
    expect(share.code).toMatch(/^jp_/);
    // A partner key.
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='publisher-portal'");
    const owner = await player('profilepub');
    await request(app).post('/api/v1/publishers/register').set(H).set(auth(owner)).send({ slug: 'profile-partner', name: 'Profile Partner', website: 'https://pp.example', acceptTerms: true }).expect(201);
    const key = (await request(app).post('/api/v1/publishers/me/keys').set(H).set(auth(owner)).send({ name: 't', environment: 'sandbox', scopes: ['catalogue:read'] }).expect(201)).body.key;
    const prof = (await request(app).get(`/api/v1/partner/v1/profiles/${share.code}`).set('X-Api-Key', key).expect(200)).body;
    expect(prof).toMatchObject({ name: 'profileuser', issuer: 'joyloop', verifiedBests: [{ slug: 'glowworm', best: 222 }] });
    expect(JSON.stringify(prof)).not.toMatch(/@example\.com|birth|age_band/);
    await request(app).get(`/api/v1/partner/v1/profiles/${share.code}`).expect(401);
    expect((await request(app).get('/api/v1/me/profile-shares').set(auth(me)).expect(200)).body.items[0].reads).toBe(1);
    await request(app).delete(`/api/v1/me/profile-shares/${share.id}`).set(H).set(auth(me)).expect(204);
    await request(app).get(`/api/v1/partner/v1/profiles/${share.code}`).set('X-Api-Key', key).expect(404);

    // Replays.
    expect((await request(app).get('/api/v1/me/replays').set(auth(me)).expect(200)).body.items.map((x: { id: string }) => x.id)).toContain(sid);
    await request(app).get(`/api/v1/replays/${sid}`).expect(404);
    expect((await request(app).get(`/api/v1/replays/${sid}`).set(auth(me)).expect(200)).body).toMatchObject({ player: 'You', score: 222, replay: { moves: [1, 2, 3] } });
    await request(app).put(`/api/v1/me/replays/${sid}`).set(H).set(auth(me)).send({ public: true }).expect(200);
    expect((await request(app).get(`/api/v1/replays/${sid}`).expect(200)).body).toMatchObject({ player: 'profileuser', game: { slug: 'glowworm' } });
    await request(app).put(`/api/v1/me/replays/${sid}`).set(H).set(auth(await player('replaythief'))).send({ public: false }).expect(404);
  });
});

describe('REC-003: co-play recommendations', () => {
  it('stays off with too little data, then switches on only when it beats most-played on held-out games', async () => {
    const { trainCoPlay } = await import('../src/services/recommendations');
    await pool.query('UPDATE users SET personalised=false'); // only the players made below count
    expect((await trainCoPlay(pool, 50)).status).toBe('insufficient');
    // 60 consenting players in four groups of two games (Glowworm goes with Prism Breaker, and so on). Everyone also
    // plays Pair Bloom, so "most played" knows nothing about which second game a player picks.
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) {
      const u = (await pool.query("INSERT INTO users(kind, username, display_name, email, password_hash, personalised) VALUES ('player', $1, $3, $2, 'x', true) RETURNING id", [`cp${i}`, `cp${i}@example.com`, `cp${i}`])).rows[0].id;
      ids.push(u);
      const groups = [['glowworm', 'prism-breaker'], ['word-weave', 'sprint-sums'], ['lane-dodge', 'trail-runner'], ['stack-four', 'cross-and-ring']];
      const games = ['pair-bloom', ...groups[i % 4]!];
      for (const [k, slug] of games.entries()) await pool.query(`INSERT INTO game_sessions(user_id, game_id, mode, seed, status, finished_at, score)
        SELECT $1, id, 'practice', 1, 'finished', now() - make_interval(mins => $3), 10 FROM games WHERE slug=$2`, [u, slug, 30 - k]);
    }
    const run = await trainCoPlay(pool, 50);
    expect(run).toMatchObject({ players: 60, status: 'active' });
    expect(run.hit_rate).toBeGreaterThan(run.baseline_hit_rate);
    // A new consenting player who played Glowworm is offered Prism Breaker, with the reason.
    const me = await player('coplayme');
    const uid = (await pool.query("SELECT id FROM users WHERE username='coplayme'")).rows[0].id;
    await pool.query("UPDATE users SET personalised=true WHERE id=$1", [uid]);
    await pool.query("INSERT INTO recent_plays(user_id, game_id, last_played_at) SELECT $1, id, now() FROM games WHERE slug='glowworm'", [uid]);
    const recs = (await request(app).get('/api/v1/recommendations').set(auth(me)).expect(200)).body;
    expect(recs.model).toBe('co-play');
    expect(recs.items[0]).toMatchObject({ slug: 'prism-breaker', reason: 'Players who play Glowworm also play this' });
    // Players who turned personalisation off are not in the model.
    await pool.query('UPDATE users SET personalised=false WHERE id = ANY($1)', [ids]);
    expect((await trainCoPlay(pool, 50)).status).toBe('insufficient');
    expect((await request(app).get('/api/v1/recommendations').set(auth(me)).expect(200)).body.model).toBeUndefined();
  });
});

describe('SOC-010: phone as controller', () => {
  it('a screen gets a code, one phone pairs, and its buttons reach the screen stream', async () => {
    const screen = await guest(app); const phone = await guest(app); const other = await guest(app);
    const { code, path } = (await request(app).post('/api/v1/pads').set(H).set(auth(screen.token)).expect(201)).body;
    expect(path).toBe(`/pad/${code}`);
    const server = app.listen(0);
    const port = (server.address() as { port: number }).port;
    const ctl = new AbortController();
    const got: string[] = [];
    const stream = await fetch(`http://127.0.0.1:${port}/api/v1/pads/${code}/events`, { headers: { Authorization: `Bearer ${screen.token}` }, signal: ctl.signal });
    const reader = stream.body!.getReader();
    const reading = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; got.push(new TextDecoder().decode(value)); } } catch { /* aborted */ } })();
    try {
      await request(app).get(`/api/v1/pads/${code}/events`).set(auth(phone.token)).expect(404); // only the screen can listen
      await request(app).post(`/api/v1/pads/${code}/input`).set(H).set(auth(phone.token)).send({ button: 'left', pressed: true }).expect(404); // not paired yet
      await request(app).post(`/api/v1/pads/${code.toLowerCase()}/pair`).set(H).set(auth(phone.token)).expect(200);
      await request(app).post(`/api/v1/pads/${code}/pair`).set(H).set(auth(other.token)).expect(409);
      await request(app).post(`/api/v1/pads/${code}/input`).set(H).set(auth(phone.token)).send({ button: 'jump', pressed: true }).expect(400);
      await request(app).post(`/api/v1/pads/${code}/input`).set(H).set(auth(other.token)).send({ button: 'left', pressed: true }).expect(404);
      await request(app).post(`/api/v1/pads/${code}/input`).set(H).set(auth(phone.token)).send({ button: 'left', pressed: true }).expect(204);
      await expect.poll(() => got.join('')).toContain('event: input\ndata: {"button":"left","pressed":true}');
      expect(got.join('')).toContain('event: state\ndata: {"paired":true}');
      await request(app).delete(`/api/v1/pads/${code}`).set(H).set(auth(phone.token)).expect(204);
      await expect.poll(() => got.join('')).toContain('"ended":true');
      await request(app).post(`/api/v1/pads/${code}/pair`).set(H).set(auth(phone.token)).expect(404);
    } finally { ctl.abort(); await reading; server.close(); }
  });
});

describe('DIS-027: licensed retro collections', () => {
  it('hold only games under a current third-party licence, show who licensed them, and drop games whose licence ends', async () => {
    const { hashPassword } = await import('../src/security');
    await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','retroadm@example.com','retroadm','Retro Adm',$1,'admin')", [await hashPassword('staff password 123')]);
    const admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'retroadm@example.com', password: 'staff password 123' }).expect(200)).body.token;
    const lic = (await pool.query("INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance) VALUES ('Retro Rights Ltd','provider',true,false,false,true,false,'test contract RR-1') RETURNING id")).rows[0].id;
    const before = (await pool.query("SELECT licence_id FROM games WHERE slug='reflex-lab'")).rows[0].licence_id;
    await pool.query("UPDATE games SET licence_id=$1 WHERE slug='reflex-lab'", [lic]);
    try {
      await request(app).post('/api/v1/admin/collections').set(H).set(auth(admin)).send({ slug: 'retro-classics', title: 'Retro classics', licensedOnly: true, reason: 'retro shelf' }).expect(201);
      expect((await request(app).patch('/api/v1/admin/collections/retro-classics').set(H).set(auth(admin)).send({ games: [{ slug: 'glowworm' }], reason: 'try an original' }).expect(400)).body.error.code).toBe('not_licensed');
      await request(app).patch('/api/v1/admin/collections/retro-classics').set(H).set(auth(admin)).send({ games: [{ slug: 'reflex-lab' }], reason: 'licensed game' }).expect(200);
      const list = (await request(app).get('/api/v1/collections?licensed=1').expect(200)).body.items;
      expect(list).toEqual([expect.objectContaining({ slug: 'retro-classics', licensedOnly: true, games: 1 })]);
      expect((await request(app).get('/api/v1/collections?licensed=0').expect(200)).body.items.map((c: { slug: string }) => c.slug)).not.toContain('retro-classics');
      expect((await request(app).get('/api/v1/collections/retro-classics').expect(200)).body.games).toEqual([expect.objectContaining({ slug: 'reflex-lab', licensedFrom: 'Retro Rights Ltd' })]);
      await pool.query("UPDATE licences SET expires_at = CURRENT_DATE - 1 WHERE id=$1", [lic]);
      expect((await request(app).get('/api/v1/collections/retro-classics').expect(200)).body.games).toEqual([]);
    } finally { await pool.query('UPDATE games SET licence_id=$2 WHERE slug=$1', ['reflex-lab', before]); }
  });
});
