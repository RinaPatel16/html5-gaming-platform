import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { playerIdFor, verifyIdentity } from '../src/services/identity';

let pool: pg.Pool;
let app: Express;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b), del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(tok)) });
async function player(name: string) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear: 1990, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const GAME = (slug: string) => ({ slug, title: `Game ${slug}`, shortDescription: 'A small test game for developer services.', description: 'A small game used to test identity, data, analytics and relay rooms.', howToPlay: 'Take turns.', category: 'arcade', orientation: 'any', devices: ['desktop'], inputs: ['mouse'], sessionMinutes: 2, difficulty: 'easy', rightsStatement: 'All code and art were made by our studio for this test game.', aiDisclosure: 'none' });

let dev: { token: string; id: string };
let devGameA: string;
let gameA: string;
let gameB: string;
/** A developer game made through the API and then published directly (the upload-to-release path is covered in developers.test.ts). */
async function publishedGame(slug: string, studio: string, caps: string[] = []) {
  const id = (await as(dev.token).post(`/dev/studios/${studio}/games`, GAME(slug)).expect(201)).body.id as string;
  const lic = (await pool.query("INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance,title) VALUES ('Service Studio','developer',true,true,false,false,true,'test','test') RETURNING id")).rows[0].id;
  const gid = (await pool.query("UPDATE games SET status='published', capabilities=$2, licence_id=$3 WHERE slug=$1 RETURNING id", [slug, caps, lic])).rows[0].id as string;
  return { devGameId: id, gameId: gid };
}
const session = async (tok: string, slug: string) => (await as(tok).post('/game-sessions', { gameSlug: slug, mode: 'practice' }).expect(201)).body.sessionId as string;

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
  dev = await player('servicedev');
  await as(dev.token).post('/dev/register', { slug: 'service-studio', displayName: 'Service Studio', agreeTerms: true }).expect(201);
  const studio = (await as(dev.token).get('/dev/me').expect(200)).body.studios[0].id;
  ({ devGameId: devGameA, gameId: gameA } = await publishedGame('relay-dots', studio, ['multiplayer', 'identity', 'data']));
  ({ gameId: gameB } = await publishedGame('other-dots', studio));
});
afterAll(async () => { await pool.end(); });

describe('DEV-007: scoped game identity tokens', () => {
  it('issues a per-game pseudonymous token that only the game\'s server key can verify', async () => {
    const p = await player('idplayer');
    const s1 = await session(p.token, 'relay-dots');
    const id1 = (await as(p.token).post(`/game-sessions/${s1}/identity`).expect(200)).body;
    expect(id1).toMatchObject({ name: 'idplayer', guest: false, playerId: playerIdFor(gameA, p.id) });
    expect(id1.playerId).not.toContain(p.id);
    expect(playerIdFor(gameB, p.id)).not.toBe(id1.playerId); // can't be linked across games
    const s2 = await session(p.token, 'relay-dots');
    expect((await as(p.token).post(`/game-sessions/${s2}/identity`).expect(200)).body.playerId).toBe(id1.playerId); // stable
    // Someone else's session is not yours.
    const other = await player('idother');
    await as(other.token).post(`/game-sessions/${s1}/identity`).expect(404);
    // Guests get an identity without a name.
    const g = await guest(app);
    const gs = await session(g.token, 'relay-dots');
    expect((await as(g.token).post(`/game-sessions/${gs}/identity`).expect(200)).body).toMatchObject({ name: null, guest: true });

    // Server keys: shown once, stored hashed, admin role, audited.
    const key = (await as(dev.token).post(`/dev/games/${devGameA}/api-keys`, { label: 'Backend' }).expect(201)).body;
    expect(key.key).toMatch(/^dk_/);
    expect((await pool.query('SELECT count(*)::int AS n FROM dev_api_keys WHERE key_hash=$1', [key.key])).rows[0].n).toBe(0);
    const verify = (k: string, token: string) => request(app).post('/api/v1/dev-api/identity/verify').set('authorization', `Bearer ${k}`).send({ token });
    const ok = (await verify(key.key, id1.token).expect(200)).body;
    expect(ok).toMatchObject({ valid: true, claims: { aud: 'relay-dots', sub: id1.playerId, name: 'idplayer', iss: 'joyloop' } });
    const [h, body, sig] = id1.token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), sub: 'p_someone_else' })).toString('base64url');
    expect((await verify(key.key, `${h}.${forged}.${sig}`).expect(400)).body.reason).toBe('bad-signature');
    // A token for another game is refused by this game's key.
    const sb = await session(p.token, 'other-dots');
    const tokB = (await as(p.token).post(`/game-sessions/${sb}/identity`).expect(200)).body.token;
    expect((await verify(key.key, tokB).expect(400)).body.reason).toBe('wrong-game');
    expect(verifyIdentity(tokB, 'other-dots').ok).toBe(true);
    await verify('dk_not_a_key', id1.token).expect(401);
    await as(dev.token).del(`/dev/api-keys/${key.id}`).expect(204);
    await verify(key.key, id1.token).expect(401);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('dev.api-key.create','dev.api-key.revoke')")).rows[0].n).toBe(2);
    const p2 = await player('idplayer2');
    await as(p2.token).post(`/dev/games/${devGameA}/api-keys`, { label: 'x' }).expect(403); // not a developer
  });
});

describe('DEV-009: per-game player data with quotas', () => {
  it('stores small values per player and game, enforces limits, keeps previews apart and exports the data', async () => {
    const p = await player('dataplayer');
    const s = await session(p.token, 'relay-dots');
    await as(p.token).put(`/game-sessions/${s}/data/progress`, { value: { level: 3, stars: [1, 2] } }).expect(200);
    expect((await as(p.token).get(`/game-sessions/${s}/data/progress`).expect(200)).body.value).toEqual({ level: 3, stars: [1, 2] });
    expect((await as(p.token).get(`/game-sessions/${s}/data/missing`).expect(200)).body.value).toBeNull();
    await as(p.token).put(`/game-sessions/${s}/data/bad key!`, { value: 1 }).expect(400);
    await as(p.token).put(`/game-sessions/${s}/data/huge`, { value: 'x'.repeat(4100) }).expect(413);
    // A preview session of the same game writes to its own space.
    const ps = await session(p.token, 'relay-dots');
    await pool.query('UPDATE game_sessions SET preview=true WHERE id=$1', [ps]);
    expect((await as(p.token).get(`/game-sessions/${ps}/data/progress`).expect(200)).body.value).toBeNull();
    await as(p.token).put(`/game-sessions/${ps}/data/progress`, { value: 'preview' }).expect(200);
    expect((await as(p.token).get(`/game-sessions/${s}/data/progress`).expect(200)).body.value).toEqual({ level: 3, stars: [1, 2] });
    // Another game can't see it.
    const sb = await session(p.token, 'other-dots');
    expect((await as(p.token).get(`/game-sessions/${sb}/data/progress`).expect(200)).body.value).toBeNull();
    // Quotas: 50 keys; 64 KB in all.
    for (let i = 1; i < 50; i++) await as(p.token).put(`/game-sessions/${s}/data/k${i}`, { value: i }).expect(200);
    expect((await as(p.token).put(`/game-sessions/${s}/data/k50`, { value: 50 }).expect(409)).body.error.code).toBe('quota');
    await as(p.token).put(`/game-sessions/${s}/data/k1`, { value: 'updated' }).expect(200); // overwriting is fine
    const list = (await as(p.token).get(`/game-sessions/${s}/data`).expect(200)).body;
    expect(list.usage.keys).toBe(50);
    for (let i = 1; i < 50; i++) await as(p.token).del(`/game-sessions/${s}/data/k${i}`).expect(204);
    for (let i = 0; i < 16; i++) await as(p.token).put(`/game-sessions/${s}/data/big${i}`, { value: 'y'.repeat(4000) }).expect(200);
    expect((await as(p.token).put(`/game-sessions/${s}/data/big16`, { value: 'y'.repeat(4000) }).expect(409)).body.error.message).toMatch(/64 KB/);
    // Export includes it; usage shows on the dashboard.
    expect((await as(p.token).get('/me/export').expect(200)).body.gameData.some((d: { game: string; key: string }) => d.game === 'relay-dots' && d.key === 'progress')).toBe(true);
    expect((await as(dev.token).get(`/dev/games/${devGameA}/data-usage`).expect(200)).body).toMatchObject({ players: 1, keys: 17 });
    // Deleting the account deletes the game data.
    const gone = await player('datagone');
    const gs = await session(gone.token, 'relay-dots');
    await as(gone.token).put(`/game-sessions/${gs}/data/x`, { value: 1 }).expect(200);
    await request(app).delete('/api/v1/me').set(H).set(auth(gone.token)).send({ password: 'a long enough password' }).expect(204);
    expect((await pool.query('SELECT count(*)::int AS n FROM game_data WHERE user_id=$1', [gone.id])).rows[0].n).toBe(0);
    // Sessions older than a day can't be used.
    await pool.query("UPDATE game_sessions SET started_at=now() - interval '2 days' WHERE id=$1", [s]);
    await as(p.token).get(`/game-sessions/${s}/data/progress`).expect(404);
  });
});

describe('DEV-006: developer analytics and analytics API', () => {
  it('counts plays and finishes, hides small player counts, and serves the same report to the server key', async () => {
    const studio = (await as(dev.token).get('/dev/me').expect(200)).body.studios[0].id;
    const { devGameId: devGameB } = await publishedGame('stats-dots', studio);
    const players = await Promise.all(['an1', 'an2', 'an3'].map(player));
    for (const p of players) await session(p.token, 'stats-dots');
    const rep = (await as(dev.token).get(`/dev/games/${devGameB}/analytics?days=7`).expect(200)).body;
    expect(rep.daily).toHaveLength(7);
    expect(rep.totals.plays).toBeGreaterThanOrEqual(3);
    expect(rep.totals.players).toBeNull(); // under 5 players: hidden
    expect(rep.revenue).toMatchObject({ enabled: false });
    for (const n of ['an4', 'an5', 'an6']) await session((await player(n)).token, 'stats-dots');
    expect((await as(dev.token).get(`/dev/games/${devGameB}/analytics?days=7`).expect(200)).body.totals.players).toBeGreaterThanOrEqual(5);
    const key = (await as(dev.token).post(`/dev/games/${devGameB}/api-keys`, { label: 'Stats' }).expect(201)).body.key;
    const api = (await request(app).get('/api/v1/dev-api/analytics?days=7').set('authorization', `Bearer ${key}`).expect(200)).body;
    expect(api.totals.plays).toBe((await as(dev.token).get(`/dev/games/${devGameB}/analytics?days=7`).expect(200)).body.totals.plays);
    const stranger = await player('anstranger');
    await as(stranger.token).post('/dev/register', { slug: 'stranger-studio', displayName: 'Stranger Studio', agreeTerms: true }).expect(201);
    await as(stranger.token).get(`/dev/games/${devGameB}/analytics`).expect(404);
  });
});

describe('DEV-010: relay rooms for developer multiplayer games', () => {
  it('quick rooms with turns, reconnect state, agreed results, disputes and no rewards', async () => {
    const a = await player('relaya');
    const b = await player('relayb');
    await as(a.token).post('/rooms', { game: 'other-dots' }).expect(400); // no 'multiplayer' capability
    const code = (await as(a.token).post('/rooms', { game: 'relay-dots' }).expect(201)).body.code;
    await as(b.token).post(`/rooms/${code}/join`).expect(200);
    await as(a.token).post(`/rooms/${code}/move`, { move: 7, n: 0 }).expect(200);
    expect((await as(a.token).post(`/rooms/${code}/move`, { move: 8, n: 1 }).expect(409)).body.error.code).toBe('not_your_turn');
    await as(b.token).post(`/rooms/${code}/move`, { move: 999, n: 1 }).expect(200);
    const view = (await as(a.token).get(`/rooms/${code}`).expect(200)).body;
    expect(view).toMatchObject({ moves: [7, 999], turn: 0, status: 'playing' });
    // Results: both must agree.
    await as(a.token).post(`/rooms/${code}/report`, { winner: 0 }).expect(200);
    expect((await as(a.token).get(`/rooms/${code}`).expect(200)).body.status).toBe('playing');
    await as(b.token).post(`/rooms/${code}/report`, { winner: 1 }).expect(200);
    expect((await as(a.token).get(`/rooms/${code}`).expect(200)).body).toMatchObject({ status: 'over', winner: -1, reason: 'disputed' });
    await as(a.token).post(`/rooms/${code}/rematch`).expect(200);
    await as(b.token).post(`/rooms/${code}/rematch`).expect(200);
    await as(b.token).post(`/rooms/${code}/move`, { move: 1, n: 0 }).expect(200); // the other player starts the rematch
    await as(a.token).post(`/rooms/${code}/report`, { winner: 1 }).expect(200);
    await as(b.token).post(`/rooms/${code}/report`, { winner: 1 }).expect(200);
    expect((await as(a.token).get(`/rooms/${code}`).expect(200)).body).toMatchObject({ status: 'over', winner: 1, reason: 'agreed' });
    const xp = (await pool.query('SELECT xp FROM users WHERE id=$1', [b.id])).rows[0].xp;
    expect(xp).toBe(0);
    // Our own refereed games don't take reports.
    const sf = (await as(a.token).post('/rooms', { game: 'stack-four' }).expect(201)).body.code;
    await as(b.token).post(`/rooms/${sf}/join`).expect(200);
    await as(a.token).post(`/rooms/${sf}/report`, { winner: 0 }).expect(400);
  });
});
