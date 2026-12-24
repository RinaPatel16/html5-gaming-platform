import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { reputation } from '../src/services/reputation';
import { previewToken } from '../src/routes/developers';

let pool: pg.Pool;
let app: Express;
let admin: string;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b) });
async function player(name: string, opts: { verified?: boolean; ageDays?: number; birthYear?: number } = {}) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear: opts.birthYear ?? 1990, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  const id = r.body.user.id as string;
  // Test set-up only: email confirmation and account age are normally earned over time.
  if (opts.verified !== false) await pool.query('UPDATE users SET email_verified_at=now() WHERE id=$1', [id]);
  if (opts.ageDays) await pool.query("UPDATE users SET created_at=now() - make_interval(days => $2) WHERE id=$1", [id, opts.ageDays]);
  return { token: r.body.token as string, id };
}
const GAME = (slug: string) => ({ slug, title: `Game ${slug}`, shortDescription: 'A small test game for the community features.', description: 'A small game used to test devlogs, jams, quality and collections.', howToPlay: 'Tap to play each round.', category: 'arcade', orientation: 'any', devices: ['desktop'], inputs: ['mouse'], sessionMinutes: 2, difficulty: 'easy', rightsStatement: 'All code and art were made by our studio for this test game.', aiDisclosure: 'code' });
let dev: { token: string; id: string };
let studio: string;
async function publishedGame(slug: string) {
  const id = (await as(dev.token).post(`/dev/studios/${studio}/games`, GAME(slug)).expect(201)).body.id as string;
  const lic = (await pool.query("INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance,title) VALUES ('Jam Studio','developer',true,true,false,false,true,'test','test') RETURNING id")).rows[0].id;
  const gid = (await pool.query("UPDATE games SET status='published', licence_id=$2 WHERE slug=$1 RETURNING id", [slug, lic])).rows[0].id as string;
  return { devGameId: id, gameId: gid };
}
/** A finished run (set up directly; play verification is covered elsewhere). */
async function finishedRun(userId: string, gameId: string, extra: { buildId?: string; preview?: boolean } = {}) {
  await pool.query("INSERT INTO game_sessions(user_id,game_id,mode,seed,status,score,duration_ms,integrity,finished_at,build_id,preview) VALUES ($1,$2,'practice',1,'finished',10,5000,'plausible',now(),$3,$4)", [userId, gameId, extra.buildId ?? null, !!extra.preview]);
}

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
  const hash = await hashPassword('staff password 123');
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','cadmin@example.com','cadmin','C Admin',$1,'admin')", [hash]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'cadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
  dev = await player('jamdev', { ageDays: 200 });
  await as(dev.token).post('/dev/register', { slug: 'jam-studio', displayName: 'Jam Studio', agreeTerms: true }).expect(201);
  studio = (await as(dev.token).get('/dev/me').expect(200)).body.studios[0].id;
});
afterAll(async () => { await pool.end(); });

describe('SOC-019: reputation', () => {
  it('is bounded, grows with age and verified play, and excludes young, unverified and child accounts', async () => {
    const fresh = await player('repfresh');
    const r1 = await reputation(pool, fresh.id);
    expect(r1.eligible).toBe(true);
    expect(r1.score).toBeLessThan(0.3);
    const old = await player('repold', { ageDays: 120 });
    const { gameId } = await publishedGame('rep-game');
    for (let i = 0; i < 30; i++) await finishedRun(old.id, gameId);
    const r2 = await reputation(pool, old.id);
    expect(r2.score).toBeGreaterThan(0.8);
    expect(r2.score).toBeLessThanOrEqual(1);
    expect((await reputation(pool, (await player('repunv', { verified: false })).id)).reasons).toContain('confirm your email address first');
    expect((await reputation(pool, (await player('repteen', { birthYear: new Date().getUTCFullYear() - 14 })).id)).eligible).toBe(false);
    expect((await reputation(pool, (await guest(app)).id)).eligible).toBe(false);
  });
});

describe('DEV-012: devlogs', () => {
  it('posts, screens, notifies followers, reports and moderates', async () => {
    const { devGameId } = await publishedGame('log-game');
    const fan = await player('logfan');
    await request(app).put('/api/v1/follows').set(H).set(auth(fan.token)).send({ kind: 'game', target: 'log-game', follow: true }).expect(200);
    const ok = (await as(dev.token).post(`/dev/games/${devGameId}/devlogs`, { title: 'Version 1.1 is coming', body: 'We added two new levels and fixed the jump timing.' }).expect(201)).body;
    expect(ok.status).toBe('visible');
    expect((await request(app).get('/api/v1/games/log-game/devlogs').expect(200)).body.items.map((d: { title: string }) => d.title)).toEqual(['Version 1.1 is coming']);
    const notes = (await as(fan.token).get('/me/notifications').expect(200)).body.items;
    expect(notes.some((n: { title: string }) => n.title === 'New devlog for Game log-game')).toBe(true);
    const held = (await as(dev.token).post(`/dev/games/${devGameId}/devlogs`, { title: 'Join us', body: 'Come chat with us at discord dot gg slash ourgame for early keys.' }).expect(201)).body;
    expect(held.status).toBe('pending');
    expect((await request(app).get('/api/v1/games/log-game/devlogs').expect(200)).body.items).toHaveLength(1);
    await as(fan.token).post(`/devlogs/${ok.id}/report`, { reason: 'spam' }).expect(201);
    const queue = (await as(admin).get('/admin/devlogs').expect(200)).body.items;
    expect(queue.map((d: { id: string }) => d.id).sort()).toEqual([ok.id, held.id].sort());
    await as(admin).post(`/admin/devlogs/${held.id}/remove`, {}).expect(400);
    await as(admin).post(`/admin/devlogs/${held.id}/remove`, { reason: 'off-platform contact' }).expect(200);
    await as(admin).post(`/admin/devlogs/${ok.id}/approve`, { reason: 'report not upheld' }).expect(200);
    expect((await as(admin).get('/admin/devlogs').expect(200)).body.items).toHaveLength(0);
    const stranger = await player('logstranger');
    await as(stranger.token).post(`/dev/games/${devGameId}/devlogs`, { title: 'Not mine', body: 'I should not be able to post this.' }).expect(404);
  });
});

describe('DEV-015 / SOC-019: game jams', () => {
  it('takes entries in the window, needs a played entry to vote, weights by trust and shows results after voting', async () => {
    const t0 = Date.now();
    await as(admin).post('/admin/jams', { slug: 'winter-jam', title: 'Winter Jam', theme: 'Snow', rules: 'Win $500 cash', submitFrom: new Date(t0 - 1000), submitUntil: new Date(t0 + 60_000), voteUntil: new Date(t0 + 120_000), publish: true, reason: 'first jam' }).expect(400);
    await as(admin).post('/admin/jams', { slug: 'winter-jam', title: 'Winter Jam', theme: 'Snow', rules: 'Make a small game about snow.', submitFrom: new Date(t0 - 1000), submitUntil: new Date(t0 + 60_000), voteUntil: new Date(t0 + 120_000), publish: true, reason: 'first jam' }).expect(201);
    const a = await publishedGame('snow-a');
    const b = await publishedGame('snow-b');
    await as(dev.token).post('/jams/winter-jam/entries', { devGameId: a.devGameId }).expect(201);
    await as(dev.token).post('/jams/winter-jam/entries', { devGameId: b.devGameId }).expect(201);
    expect((await request(app).get('/api/v1/jams/winter-jam').expect(200)).body).toMatchObject({ phase: 'submissions', prizes: expect.stringMatching(/no cash prizes/) });
    // Move to voting.
    await pool.query("UPDATE jams SET submit_until=now() - interval '1 second' WHERE slug='winter-jam'");
    await as(dev.token).post('/jams/winter-jam/entries', { devGameId: a.devGameId }).expect(409);
    const voters = await Promise.all(['v1', 'v2', 'v3', 'v4'].map((n) => player(`jam${n}`, { ageDays: 120 })));
    await as(voters[0]!.token).post('/jams/winter-jam/votes', { entryId: a.devGameId, score: 5 }).expect(403); // not played yet
    for (const v of voters) { await finishedRun(v.id, a.gameId); await finishedRun(v.id, b.gameId); }
    await as(dev.token).post('/jams/winter-jam/votes', { entryId: a.devGameId, score: 5 }).expect(403); // own studio
    for (const v of voters) await as(v.token).post('/jams/winter-jam/votes', { entryId: a.devGameId, score: 4 }).expect(200);
    for (const v of voters.slice(0, 3)) await as(v.token).post('/jams/winter-jam/votes', { entryId: b.devGameId, score: 3 }).expect(200);
    // A burst of brand-new accounts all giving 5 stars to b counts for little.
    const sock = await Promise.all(['s1', 's2', 's3', 's4', 's5', 's6'].map((n) => player(`jam${n}`)));
    for (const s of sock) { await finishedRun(s.id, b.gameId); expect((await as(s.token).post('/jams/winter-jam/votes', { entryId: b.devGameId, score: 5 }).expect(200)).body.weight).toBeLessThan(0.1); }
    expect((await request(app).get('/api/v1/jams/winter-jam').expect(200)).body.entries[0].score).toBeUndefined(); // hidden during voting
    await pool.query("UPDATE jams SET vote_until=now() - interval '1 second' WHERE slug='winter-jam'");
    const res = (await request(app).get('/api/v1/jams/winter-jam').expect(200)).body;
    expect(res.phase).toBe('results');
    expect(res.entries.map((e: { game: { slug: string } }) => e.game.slug)).toEqual(['snow-a', 'snow-b']);
    expect(res.entries[0].score).toBe(4);
    expect(res.entries[1].score).toBeLessThan(3.5);
    await as(voters[0]!.token).post('/jams/winter-jam/votes', { entryId: a.devGameId, score: 1 }).expect(409);
  });
});

describe('DIS-025 / DIS-029 / GD-020 / DEV-017', () => {
  it('features verified developers, serves creator collections, labels AI use on cards and shows a quality score only with enough data', async () => {
    const { gameId } = await publishedGame('quality-game');
    await as(admin).post('/admin/featured-developers/jam-studio', { featured: true, reason: 'great jam' }).expect(400); // not verified
    await as(admin).post('/admin/developers/jam-studio/verify', { reason: 'checked' }).expect(200);
    await as(admin).post('/admin/featured-developers/jam-studio', { featured: true, reason: 'great jam' }).expect(200);
    expect((await request(app).get('/api/v1/developers?featured=true').expect(200)).body.items.map((d: { slug: string }) => d.slug)).toEqual(['jam-studio']);
    // Creator collections may include any published games, ours too.
    await as(dev.token).post('/dev/collections', { slug: 'cosy-picks', title: 'Cosy picks', description: 'Calm games we love.', games: ['quality-game', 'pair-bloom'] }).then((r) => { expect(r.body).toEqual({ status: 'visible' }); });
    await as(dev.token).post('/dev/collections', { slug: 'bad', title: 'Bad', games: ['no-such-game'] }).expect(400);
    const col = (await request(app).get('/api/v1/developers/jam-studio/collections/cosy-picks').expect(200)).body;
    expect(col.games.map((g: { slug: string }) => g.slug)).toEqual(['quality-game', 'pair-bloom']);
    // AI labels: the developer's statement, and our own originals say they were made with AI tools.
    expect(col.games[0].aiDisclosure).toBe('code');
    expect(col.games[1].aiDisclosure).toBe('assets-and-code');
    // Quality score: hidden until there is enough evidence, then a transparent 0–100.
    const q0 = (await request(app).get('/api/v1/games/quality-game/quality').expect(200)).body;
    expect(q0).toMatchObject({ score: null, enough: false });
    await pool.query('INSERT INTO load_stats(day,game_id,ok,failed) VALUES (current_date,$1,95,5)', [gameId]);
    const players = await Promise.all(Array.from({ length: 10 }, (_, i) => player(`qual${i}`)));
    for (const [i, p] of players.entries()) {
      await finishedRun(p.id, gameId); await finishedRun(p.id, gameId);
      await pool.query('INSERT INTO game_ratings(user_id,game_id,value) VALUES ($1,$2,$3)', [p.id, gameId, i < 8 ? 1 : -1]);
    }
    const q = (await request(app).get('/api/v1/games/quality-game/quality').expect(200)).body;
    expect(q.parts).toEqual({ loadSuccess: 95, finishRate: 100, likeShare: 80 });
    expect(q.score).toBe(Math.round(100 * (0.4 * 0.95 + 0.3 * 1 + 0.3 * 0.8)));
  });
});

describe('SOC-018 / DEV-018 / DEV-019: community review, audience tests, thumbnail tests', () => {
  it('trusted reviewers give weighted advice only after playing; audience tests decide on real runs; thumbnail tests report a winner', async () => {
    const { devGameId, gameId } = await publishedGame('test-game');
    // A build in review (set up directly; the upload and review flow is covered in developers.test.ts).
    const build = (await pool.query("INSERT INTO dev_builds(dev_game_id,version,status,file_count,size_bytes,sha256,check_report,cert_report,submitted_at) VALUES ($1,'2.0.0','in_review',1,10,'x','{\"ok\":true}','{\"ok\":true}',now()) RETURNING id", [devGameId])).rows[0].id;
    const rev = await Promise.all(['r1', 'r2', 'r3'].map((n) => player(`rev${n}`, { ageDays: 120 })));
    const { gameId: other } = await publishedGame('rev-other');
    for (const p of rev) for (let i = 0; i < 30; i++) await finishedRun(p.id, other);
    const low = await player('revlow');
    await as(admin).post(`/admin/users/revlow/trusted-reviewer`, { trusted: true, reason: 'try' }).expect(400); // trust too low
    for (const p of rev) await as(admin).post(`/admin/users/rev${['r1', 'r2', 'r3'][rev.indexOf(p)]}/trusted-reviewer`, { trusted: true, reason: 'long-time helpful player' }).expect(200);
    await as(rev[0]!.token).post(`/community-review/${build}/vote`, { vote: 'approve' }).expect(409); // not open yet
    await as(admin).post(`/admin/dev-builds/${build}/community`, { open: true, reason: 'second opinion' }).expect(200);
    const list = (await as(rev[0]!.token).get('/community-review').expect(200)).body.items;
    expect(list.map((b: { id: string }) => b.id)).toEqual([build]);
    await as(low.token).get('/community-review').expect(403);
    await as(rev[0]!.token).post(`/community-review/${build}/vote`, { vote: 'approve' }).expect(403); // must play first
    for (const p of rev) await finishedRun(p.id, gameId, { buildId: build, preview: true });
    await as(rev[0]!.token).post(`/community-review/${build}/vote`, { vote: 'concerns', reason: 'short' }).expect(400);
    await as(rev[0]!.token).post(`/community-review/${build}/vote`, { vote: 'approve' }).expect(200);
    expect((await as(admin).get(`/admin/dev-builds/${build}/community`).expect(200)).body.advice).toBe('not-enough-votes');
    await as(rev[1]!.token).post(`/community-review/${build}/vote`, { vote: 'approve' }).expect(200);
    await as(rev[2]!.token).post(`/community-review/${build}/vote`, { vote: 'concerns', reason: 'The timer keeps running when paused.' }).expect(200);
    const t = (await as(admin).get(`/admin/dev-builds/${build}/community`).expect(200)).body;
    expect(t).toMatchObject({ voters: 3, advice: 'leans-approve', concerns: ['The timer keeps running when paused.'] });
    expect((await pool.query("SELECT status FROM dev_builds WHERE id=$1", [build])).rows[0].status).toBe('in_review'); // advice only

    // Audience test on an approved build: 5 testers, thresholds.
    await pool.query("UPDATE dev_builds SET status='approved' WHERE id=$1", [build]);
    await as(dev.token).post(`/dev/builds/${build}/audience-test`, { cohort: 5, minFinishPct: 60, maxFailPct: 20, minLikePct: 60 }).expect(201);
    const testers = await Promise.all(['t1', 't2', 't3', 't4', 't5'].map((n) => player(`aud${n}`)));
    expect((await as(testers[0]!.token).get('/playtests').expect(200)).body).toEqual({ playtester: false, items: [] });
    const teen = await player('audteen', { birthYear: new Date().getUTCFullYear() - 14 });
    await as(teen.token).post('/me/playtester', { on: true }).expect(403);
    for (const [i, p] of testers.entries()) {
      await as(p.token).post('/me/playtester', { on: true }).expect(200);
      const offer = (await as(p.token).get('/playtests').expect(200)).body.items[0];
      expect(offer).toMatchObject({ buildId: build, slug: 'test-game' });
      await as(p.token).post(`/playtests/${build}/event`, { stage: 'opened' }).expect(200);
      await as(p.token).post(`/playtests/${build}/event`, { stage: 'loaded' }).expect(200);
      if (i < 4) await finishedRun(p.id, gameId, { buildId: build, preview: true });
      await as(p.token).post(`/playtests/${build}/event`, { stage: i < 4 ? 'liked' : 'disliked' }).expect(200);
    }
    await as(testers[0]!.token).post(`/playtests/${build}/event`, { stage: 'liked' }).expect(409);
    await as(teen.token).post(`/playtests/${build}/event`, { stage: 'opened' }).expect(403);
    const res = (await as(dev.token).get(`/dev/builds/${build}/audience-test`).expect(200)).body;
    expect(res).toMatchObject({ status: 'passed', funnel: { opened: 5, loaded: 5, finished: 4, finishPct: 80, likePct: 80, failPct: 0 } });

    // Thumbnail test: only real pictures; a winner needs enough views and a clear difference.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    await request(app).post(`/api/v1/dev/games/${devGameId}/thumb-test`).set(H).set(auth(dev.token)).set('content-type', 'image/png').send(Buffer.from('<svg onload=alert(1)>')).expect(400);
    const tt = (await request(app).post(`/api/v1/dev/games/${devGameId}/thumb-test`).set(H).set(auth(dev.token)).set('content-type', 'image/png').send(png).expect(201)).body.id;
    const card = (await request(app).get('/api/v1/games/test-game').expect(200)).body;
    expect(card.thumbTest).toMatchObject({ id: tt, urlB: expect.stringContaining(`/dev/thumbs/${tt}.png`) });
    await pool.query("INSERT INTO thumb_stats(test_id,variant,views,clicks) VALUES ($1,'a',400,20),($1,'b',400,48)", [tt]);
    const tr = (await as(dev.token).get(`/dev/games/${devGameId}/thumb-test`).expect(200)).body;
    expect(tr).toMatchObject({ better: 'b', a: { ctrPct: 5 }, b: { ctrPct: 12 } });
    expect(tr.pValue).toBeLessThan(0.05);
    await request(app).post('/api/v1/telemetry/thumb').set(H).send({ test: tt, variant: 'a', event: 'view' }).expect(204);
    await as(dev.token).post(`/dev/games/${devGameId}/thumb-test/end`, { keep: 'b' }).expect(200);
    expect((await request(app).get('/api/v1/games/test-game').expect(200)).body).toMatchObject({ thumbTest: null, thumbnailUrl: expect.stringContaining(`/dev/thumbs/${tt}.png`) });
    void previewToken;
  });
});
