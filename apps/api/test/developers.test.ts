import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { Server } from 'node:http';
import type pg from 'pg';
import { strToU8, zipSync } from 'fflate';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { config } from '../src/config';
import { createGamesApp } from '../src/gamesServer';
import { checkBuild, confusable, zipEntries } from '../src/services/devbuilds';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let pool: pg.Pool;
let app: Express;
let adminTok: string;
let admin2Tok: string;
let games: Server | null = null;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(tok)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b), del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(tok)) });
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
/** A tiny but real game: answers HOST_INIT with GAME_READY using the SDK message format. */
const GAME_JS = `addEventListener('message',function(e){var m=e.data;if(!m||m.protocol!=='h5p')return;if(m.type==='HOST_INIT'){parent.postMessage({protocol:'h5p',v:1,nonce:m.payload.sessionNonce,seq:1,type:'GAME_READY',payload:{capabilities:['pause','score']}},new URLSearchParams(location.search).get('host')||'*');}});document.getElementById('t').textContent='Tap Tap';`;
const INDEX = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tap Tap</title></head><body style="margin:0"><h1 id="t">Loading</h1><script src="game.js"></script></body></html>';
const THUMB = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><rect width="4" height="3" fill="#345"/></svg>';
const zip = (files: Record<string, string | Uint8Array>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v]))));
const goodZip = (extra: Record<string, string | Uint8Array> = {}) => zip({ 'index.html': INDEX, 'game.js': GAME_JS, 'thumb.svg': THUMB, ...extra });
const upload = (tok: string, gameId: string, version: string, body: Buffer) =>
  request(app).post(`/api/v1/dev/games/${gameId}/builds?version=${version}&notes=${encodeURIComponent('First version')}`).set(H).set(auth(tok)).set('content-type', 'application/zip').send(body);
const GAME = { slug: 'tap-tap', title: 'Tap Tap', shortDescription: 'Tap the lights before they fade away.', description: 'A tiny reaction game made to test the developer platform end to end.', howToPlay: 'Tap or click each light as it appears.', category: 'arcade', orientation: 'any', devices: ['desktop', 'mobile'], inputs: ['touch', 'mouse'], sessionMinutes: 2, difficulty: 'easy', rightsStatement: 'All code, art and sound were made by our studio for this game. No third-party assets.', aiDisclosure: 'none' };

beforeAll(async () => {
  ({ pool, app } = await setup());
  const hash = await hashPassword('staff password 123');
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','devadmin@example.com','devadmin','Dev Admin',$1,'admin'), ('player','devadmin2@example.com','devadmin2','Dev Admin 2',$1,'admin')`, [hash]);
  adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'devadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
  admin2Tok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'devadmin2@example.com', password: 'staff password 123' }).expect(200)).body.token;
  // The isolated games origin serves the stored builds for certification (a dev server may already be running there).
  await new Promise<void>((resolve) => { const s = createGamesApp().listen(config.gamesPort, () => { games = s; resolve(); }); s.on('error', () => resolve()); });
});
afterAll(async () => { games?.close(); await pool.end(); });

describe('DEV-003: build checks', () => {
  it('accepts a clean build and finds the SDK and thumbnail', () => {
    const r = checkBuild(new Uint8Array(goodZip()));
    expect(r.report).toMatchObject({ ok: true, files: 3, sdk: true, thumbnail: 'thumb.svg' });
    expect(r.files!['index.html']).toBeDefined();
    // A single wrapping folder is unwrapped.
    expect(checkBuild(new Uint8Array(zip({ 'tap/index.html': INDEX, 'tap/game.js': GAME_JS }))).report.ok).toBe(true);
  });
  it('blocks executables, bad paths, hidden files, outside scripts, miners and malformed zips', () => {
    const codes = (files: Record<string, string | Uint8Array>) => checkBuild(new Uint8Array(zip({ 'index.html': INDEX, ...files }))).report.findings.filter((f) => f.level === 'fail').map((f) => f.code);
    expect(codes({ 'tool.exe': 'x' })).toContain('file-type');
    expect(codes({ 'image.png': new Uint8Array([0x4d, 0x5a, 0x90, 0]) })).toContain('executable');
    expect(codes({ 'run.js': '#!/bin/sh\nrm -rf /' })).toContain('executable');
    expect(codes({ '.htaccess': 'x' })).toContain('hidden-file');
    expect(codes({ 'page.html': '<script src="https://cdn.example.com/x.js"></script>' })).toContain('external-script');
    expect(codes({ 'm.js': 'var miner = new CoinHive.Anonymous("key")' })).toContain('miner');
    expect(codes({ 'eicar.txt': 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*' })).toContain('eicar');
    expect(checkBuild(new Uint8Array(zip({ 'game.js': GAME_JS }))).report.findings.map((f) => f.code)).toContain('no-index');
    expect(checkBuild(new Uint8Array(Buffer.from('not a zip at all'))).report.findings[0]!.code).toBe('bad-zip');
    const traversal = zip({ 'index.html': INDEX, 'aa/evil.js': 'x' });
    // Rewrite the stored name "aa/evil.js" to "../evil.js" in both headers.
    const tampered = Buffer.from(traversal.toString('latin1').replaceAll('aa/evil.js', '../evil.js'), 'latin1');
    expect(zipEntries(new Uint8Array(tampered)).map((e) => e.name)).toContain('../evil.js');
    expect(checkBuild(new Uint8Array(tampered)).report.findings.map((f) => f.code)).toContain('bad-path');
    const warn = checkBuild(new Uint8Array(zip({ 'index.html': INDEX, 'x.js': 'eval(atob("YWxlcnQoMSk="));fetch("https://tracker.example.com")' }))).report;
    expect(warn.ok).toBe(true);
    expect(warn.findings.map((f) => f.code)).toEqual(expect.arrayContaining(['obfuscation', 'external-request', 'no-sdk', 'no-thumbnail']));
  });
  it('flags names that imitate official or existing accounts', () => {
    expect(confusable('J0yl00p')).toBe(confusable('joyloop'));
    expect(confusable('Officia1 Studio')).toBe(confusable('official studio'));
  });
});

describe('DEV-001/DEV-002/ADM-012: developer accounts and studios', () => {
  it('is off by default; adults only; terms required; reserved and look-alike names refused; public profile', async () => {
    const p = await player('studiodev');
    await as(p.token).post('/dev/register', { slug: 'bright-pixel', displayName: 'Bright Pixel', agreeTerms: true }).expect(404);
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
    await as(p.token).post('/dev/register', { slug: 'bright-pixel', displayName: 'Bright Pixel' }).expect(400);
    await as(p.token).post('/dev/register', { slug: 'joyl00p-games', displayName: 'Joyl00p Games', agreeTerms: true }).expect(400);
    await as(p.token).post('/dev/register', { slug: 'official-team', displayName: 'Real Team', agreeTerms: true }).expect(400);
    const teen = await player('teendev', new Date().getUTCFullYear() - 17);
    await as(teen.token).post('/dev/register', { slug: 'teen-games', displayName: 'Teen Games', agreeTerms: true }).expect(403);
    expect((await as(p.token).post('/dev/register', { slug: 'bright-pixel', displayName: 'Bright Pixel', bio: 'Small puzzle games.', agreeTerms: true }).expect(201)).body.profileUrl).toBe('/developers/bright-pixel');
    const other = await player('copycat');
    await as(other.token).post('/dev/register', { slug: 'br1ght-pixel', displayName: 'Br1ght Pixe1', agreeTerms: true }).expect(409);
    await as(other.token).post('/dev/register', { slug: 'bright-pixel', displayName: 'Other Name', agreeTerms: true }).expect(409);
    const prof = (await request(app).get('/api/v1/developers/bright-pixel').expect(200)).body;
    expect(prof).toMatchObject({ displayName: 'Bright Pixel', verified: false, games: [] });
    // Staff verify; a later rename drops the badge until checked again.
    await as(adminTok).post('/admin/developers/bright-pixel/verify', {}).expect(400);
    await as(adminTok).post('/admin/developers/bright-pixel/verify', { reason: 'identity checked' }).expect(200);
    expect((await request(app).get('/api/v1/developers/bright-pixel').expect(200)).body.verified).toBe(true);
    await as(p.token).patch('/dev/me', { displayName: 'Bright Pixel Games' }).expect(200);
    expect((await request(app).get('/api/v1/developers/bright-pixel').expect(200)).body.verified).toBe(false);
    expect((await as(adminTok).get('/admin/developers').expect(200)).body.items.some((d: { slug: string }) => d.slug === 'bright-pixel')).toBe(true);
    await as(p.token).get('/admin/developers').expect(403);
  });

  it('studio roles, one owner, ownership transfer only to an admin with the password', async () => {
    const owner = await player('studioowner');
    const mate = await player('studiomate');
    await as(owner.token).post('/dev/register', { slug: 'owner-works', displayName: 'Owner Works', agreeTerms: true }).expect(201);
    const studio = (await as(owner.token).post('/dev/studios', { slug: 'lantern-co', name: 'Lantern Co' }).expect(201)).body.id;
    await as(owner.token).post(`/dev/studios/${studio}/members`, { username: 'studiomate', role: 'developer' }).expect(404); // not a developer yet
    await as(mate.token).post('/dev/register', { slug: 'mate-makes', displayName: 'Mate Makes', agreeTerms: true }).expect(201);
    await as(owner.token).post(`/dev/studios/${studio}/members`, { username: 'studiomate', role: 'developer' }).expect(201);
    await as(mate.token).post(`/dev/studios/${studio}/members`, { username: 'studiodev', role: 'viewer' }).expect(403); // developers can't add people
    await as(owner.token).post(`/dev/studios/${studio}/transfer`, { username: 'studiomate', password: 'a long enough password' }).expect(400); // not an admin
    await as(owner.token).patch(`/dev/studios/${studio}/members/studiomate`, { role: 'admin' }).expect(200);
    await as(owner.token).post(`/dev/studios/${studio}/transfer`, { username: 'studiomate', password: 'wrong password' }).expect(400);
    await as(owner.token).post(`/dev/studios/${studio}/transfer`, { username: 'studiomate', password: 'a long enough password' }).expect(200);
    const members = (await as(mate.token).get(`/dev/studios/${studio}/members`).expect(200)).body.items;
    expect(members.map((m: { username: string; role: string }) => [m.username, m.role]).sort()).toEqual([['studiomate', 'owner'], ['studioowner', 'admin']]);
    await as(mate.token).del(`/dev/studios/${studio}/members/studiomate`).expect(403); // owner can't leave
    await as(owner.token).del(`/dev/studios/${studio}/members/studioowner`).expect(204); // anyone can leave
  });
});

describe('DEV-003/004/005/011/013/016, CMP-001: from upload to staged launch', () => {
  it('upload, certify in a real browser, review with gates, reasons, cooldown, appeal, release, preview, playtest keys, rollout and rollback', async () => {
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
    const p = await player('launcher');
    await as(p.token).post('/dev/register', { slug: 'launch-lab', displayName: 'Launch Lab', agreeTerms: true }).expect(201);
    const studio = (await as(p.token).get('/dev/me').expect(200)).body.studios[0].id;
    await as(p.token).post(`/dev/studios/${studio}/games`, { ...GAME, rightsStatement: 'mine' }).expect(400);
    const gameId = (await as(p.token).post(`/dev/studios/${studio}/games`, GAME).expect(201)).body.id;
    await request(app).get('/api/v1/games/tap-tap').expect(404); // drafts are not public

    const bad = (await upload(p.token, gameId, '0.9.0', zip({ 'index.html': INDEX, 'tool.exe': 'MZ' })).expect(201)).body;
    expect(bad.status).toBe('failed_checks');
    await as(p.token).post(`/dev/builds/${bad.id}/certify`).expect(409);
    const v1 = (await upload(p.token, gameId, '1.0.0', goodZip()).expect(201)).body;
    expect(v1.status).toBe('ready');
    await upload(p.token, gameId, '1.0.0', goodZip()).expect(409); // versions are immutable
    const served = await request(createGamesApp()).get(`/dev/${v1.id}/index.html`).expect(200);
    expect(served.headers['content-security-policy']).toContain("connect-src 'self'");
    await as(p.token).post(`/dev/builds/${v1.id}/submit`).expect(409); // not certified

    const cert = (await as(p.token).post(`/dev/builds/${v1.id}/certify`).expect(200)).body;
    expect(cert.checks.map((c: { id: string; ok: boolean }) => [c.id, c.ok])).toEqual([['sdk-ready', true], ['protocol', true], ['no-errors', true], ['no-outside-requests', true], ['mobile-fit', true], ['load-size', true]]);
    expect(cert.ok).toBe(true);
    await as(p.token).post(`/dev/builds/${v1.id}/submit`).expect(200);

    // Review: rights and content are pass/fail gates; rejection needs reasons; same-studio staff can't review.
    await as(adminTok).post(`/admin/dev-builds/${v1.id}/review`, { decision: 'approve' }).expect(400);
    await as(adminTok).post(`/admin/dev-builds/${v1.id}/review`, { decision: 'reject' }).expect(400);
    const queue = (await as(adminTok).get('/admin/dev-builds').expect(200)).body.items;
    expect(queue.find((b: { id: string }) => b.id === v1.id)).toMatchObject({ studio: 'Launch Lab', ai_disclosure: 'none' });
    await as(adminTok).post(`/admin/dev-builds/${v1.id}/review`, { decision: 'reject', reasons: ['mobile', 'controls'], notes: 'Buttons are tiny on a phone.' }).expect(200);
    const rej = (await as(p.token).get(`/dev/builds/${v1.id}`).expect(200)).body;
    expect(rej.rejection.reasons.map((r: { code: string; advice: string }) => r.code)).toEqual(['mobile', 'controls']);
    expect(rej.rejection.reasons[0].advice).toMatch(/360 px/);
    expect((await as(p.token).get('/me/notifications').expect(200)).body.items.some((n: { title: string }) => n.title.includes('needs changes'))).toBe(true);
    // Cooldown before resubmitting (CMP-001).
    const v11 = (await upload(p.token, gameId, '1.0.1', goodZip()).expect(201)).body;
    await as(p.token).post(`/dev/builds/${v11.id}/certify`).expect(200);
    expect((await as(p.token).post(`/dev/builds/${v11.id}/submit`).expect(429)).body.error.message).toMatch(/submit again from/);
    // Appeal: decided by someone other than the reviewer.
    await as(p.token).post(`/dev/builds/${v1.id}/appeal`, { message: 'We enlarged nothing, but the buttons are 48 px; please look again on a phone.' }).expect(201);
    await as(p.token).post(`/dev/builds/${v1.id}/appeal`, { message: 'A second appeal for the same build should be refused.' }).expect(409);
    const appeal = (await as(adminTok).get('/admin/build-appeals').expect(200)).body.items[0];
    await as(adminTok).post(`/admin/build-appeals/${appeal.id}/decide`, { decision: 'overturned', note: 'Checked on a phone, controls fine.' }).expect(403);
    await as(admin2Tok).post(`/admin/build-appeals/${appeal.id}/decide`, { decision: 'overturned', note: 'Checked on a phone, controls fine.' }).expect(200);
    expect((await as(p.token).get(`/dev/builds/${v1.id}`).expect(200)).body.status).toBe('in_review');
    await as(admin2Tok).post(`/admin/dev-builds/${v1.id}/review`, { decision: 'approve', rightsConfirmed: true, contentSafe: true, notes: 'Good to go.' }).expect(200);

    // Preview before release: real player session, practice only, no rewards.
    const pv = (await as(p.token).post(`/dev/builds/${v1.id}/preview`).expect(200)).body;
    expect((await as(p.token).get(`/preview/${v1.id}?t=${pv.token}`).expect(200)).body).toMatchObject({ slug: 'tap-tap', version: '1.0.0', entryUrl: expect.stringContaining(`/dev/${v1.id}/index.html`) });
    const stranger = await player('stranger');
    await as(stranger.token).get(`/preview/${v1.id}?t=${pv.token}`).expect(403); // tokens are per viewer
    const ps = (await as(p.token).post('/game-sessions', { gameSlug: 'tap-tap', previewToken: pv.token }).expect(201)).body;
    expect(ps.mode).toBe('practice');
    await pool.query("UPDATE game_sessions SET started_at=now() - interval '5 seconds' WHERE id=$1", [ps.sessionId]);
    const fin = (await as(p.token).post(`/game-sessions/${ps.sessionId}/finish`, { score: 12, durationMs: 4000 }).expect(200)).body;
    expect(fin).toMatchObject({ ranked: false, xpAwarded: 0, integrity: 'unverified' });
    await as(p.token).post('/game-sessions', { gameSlug: 'tap-tap' }).expect(404); // still not public

    // Playtest keys: expiring, limited, revocable, stored hashed.
    const key = (await as(p.token).post(`/dev/builds/${v1.id}/keys`, { label: 'Friends', days: 3, maxUses: 2 }).expect(201)).body;
    expect((await pool.query('SELECT count(*)::int AS n FROM dev_access_keys WHERE key_hash=$1', [key.key])).rows[0].n).toBe(0);
    const g1 = await guest(app);
    const red = (await as(g1.token).post(`/playtest/${key.key}`).expect(200)).body;
    expect(red).toMatchObject({ title: 'Tap Tap', version: '1.0.0' });
    await as(g1.token).post('/game-sessions', { gameSlug: 'tap-tap', previewToken: red.token }).expect(201);
    await as(g1.token).post(`/playtest/${key.key}`).expect(200);
    await as(g1.token).post(`/playtest/${key.key}`).expect(404); // max uses
    const key2 = (await as(p.token).post(`/dev/builds/${v1.id}/keys`, { label: 'Revoked', days: 1 }).expect(201)).body;
    await as(p.token).del(`/dev/keys/${key2.id}`).expect(204);
    await as(g1.token).post(`/playtest/${key2.key}`).expect(404);

    // First release publishes the game with a licence record from the rights statement.
    await as(p.token).post(`/dev/games/${gameId}/release`, { buildId: v11.id, percent: 100 }).expect(409); // not approved
    expect((await as(p.token).post(`/dev/games/${gameId}/release`, { buildId: v1.id, percent: 10 }).expect(200)).body.percent).toBe(100);
    const pub = (await request(app).get('/api/v1/games/tap-tap').expect(200)).body;
    expect(pub).toMatchObject({ source: 'developer', build: { buildId: v1.id, rollout: null }, developerInfo: { studio: 'Launch Lab', profileSlug: 'launch-lab', aiDisclosure: 'none' } });
    expect(pub.entryUrl).toContain(`/dev/${v1.id}/index.html`);
    expect(pub.thumbnailUrl).toContain(`/dev/${v1.id}/thumb.svg`);
    expect((await request(app).get('/api/v1/developers/launch-lab').expect(200)).body.games.map((g: { slug: string }) => g.slug)).toEqual(['tap-tap']);

    // Staged rollout of 1.0.1 to 25%; a broken rollout stops itself.
    await pool.query("UPDATE dev_builds SET reviewed_at=now() - interval '2 days' WHERE id=$1", [v1.id]);
    await pool.query("UPDATE dev_builds SET status='approved' WHERE id=$1", [v11.id]); // its review is the same flow as 1.0.0 above; skipped here to keep the test short
    await as(p.token).post(`/dev/games/${gameId}/release`, { buildId: v11.id, percent: 25 }).expect(200);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.build.rollout).toMatchObject({ buildId: v11.id, percent: 25 });
    const s2 = (await as(stranger.token).post('/game-sessions', { gameSlug: 'tap-tap', buildId: v11.id }).expect(201)).body;
    expect((await pool.query('SELECT build_id FROM game_sessions WHERE id=$1', [s2.sessionId])).rows[0].build_id).toBe(v11.id);
    for (let i = 0; i < 15; i++) await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'tap-tap', ok: true, ms: 300, build: v11.id }).expect(204);
    for (let i = 0; i < 4; i++) await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'tap-tap', ok: false, ms: 0, build: v11.id }).expect(204);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.build.rollout).not.toBeNull(); // over 20% failing, but fewer than 20 loads is too few to judge
    await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'tap-tap', ok: false, ms: 0, build: v11.id }).expect(204);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.build.rollout).toBeNull();
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='dev.rollout.auto-stop'")).rows[0].n).toBe(1);
    const health = (await as(p.token).get(`/dev/games/${gameId}/health`).expect(200)).body;
    expect(health.builds.find((b: { id: string }) => b.id === v11.id)).toMatchObject({ ok: 15, failed: 5 });

    // Full release of 1.0.1, then roll back to 1.0.0.
    await as(p.token).post(`/dev/games/${gameId}/release`, { buildId: v11.id, percent: 100 }).expect(200);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.build.buildId).toBe(v11.id);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.updates.map((u: { version: string }) => u.version)).toEqual(['1.0.1', '1.0.0']);
    await as(p.token).post(`/dev/games/${gameId}/rollback`).expect(200);
    expect((await request(app).get('/api/v1/games/tap-tap').expect(200)).body.build.buildId).toBe(v1.id);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('dev.release','dev.rollback','dev.build.approve','dev.build.reject','dev.appeal.overturned')")).rows[0].n).toBeGreaterThanOrEqual(6);
    // Suspension stops uploads.
    await as(adminTok).post('/admin/developers/launch-lab/suspend', { reason: 'test suspension' }).expect(200);
    await upload(p.token, gameId, '1.0.2', goodZip()).expect(403);
    await as(adminTok).post('/admin/developers/launch-lab/reinstate', { reason: 'test over' }).expect(200);
  }, 60_000);
});

describe('DEV-014: academy starter games', () => {
  it('the plain JavaScript and Phaser starters pass the file checks and browser certification as shipped', async () => {
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
    const p = await player('academy');
    await as(p.token).post('/dev/register', { slug: 'academy-lab', displayName: 'Academy Lab', agreeTerms: true }).expect(201);
    const studio = (await as(p.token).get('/dev/me').expect(200)).body.studios[0].id;
    for (const name of ['plain-js', 'phaser']) {
      const zipFile = readFileSync(join(__dirname, '..', '..', '..', 'games', 'dist', 'starters', `${name}.zip`));
      const check = checkBuild(new Uint8Array(zipFile)).report;
      expect(check, name).toMatchObject({ ok: true, sdk: true, thumbnail: 'thumb.svg' });
      const gameId = (await as(p.token).post(`/dev/studios/${studio}/games`, { ...GAME, slug: `starter-${name}`, title: `Starter ${name}` }).expect(201)).body.id;
      const b = (await upload(p.token, gameId, '1.0.0', zipFile).expect(201)).body;
      expect(b.status, name).toBe('ready');
      const cert = (await as(p.token).post(`/dev/builds/${b.id}/certify`).expect(200)).body;
      expect(cert.checks.filter((c: { ok: boolean }) => !c.ok), name).toEqual([]);
    }
  }, 120_000);
});

describe('DEV-014: Unity and Construct kits in export-shaped stand-in builds', () => {
  const root = join(__dirname, '..', '..', '..');
  const kit = (p: string) => readFileSync(join(root, 'games', 'starters', p), 'utf8');
  const fx = (p: string) => readFileSync(join(__dirname, 'fixtures', 'engine-standins', p), 'utf8');
  const sdk = (ext: string) => new Uint8Array(readFileSync(join(root, 'games', 'dist', 'sdk', `h5-sdk-v1.${ext}`)));
  // (module (import "env" "JoyloopInit" (func)) (func (export "main") call 0)): real WebAssembly that calls the plugin.
  const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
    0x02, 0x13, 0x01, 0x03, ...strToU8('env'), 0x0b, ...strToU8('JoyloopInit'), 0x00, 0x00,
    0x03, 0x02, 0x01, 0x00, 0x07, 0x08, 0x01, 0x04, ...strToU8('main'), 0x00, 0x01, 0x0a, 0x06, 0x01, 0x04, 0x00, 0x10, 0x00, 0x0b]);

  function unityBuild() {
    const T = 'unity-kit/Assets/WebGLTemplates/Joyloop/';
    // Unity fills in the template variables when it builds.
    const vars: Record<string, string> = { PRODUCT_NAME: 'Stand-in', COMPANY_NAME: 'Example', PRODUCT_VERSION: '1.0', LOADER_FILENAME: 'standin.loader.js', DATA_FILENAME: 'standin.data', FRAMEWORK_FILENAME: 'standin.framework.js', CODE_FILENAME: 'standin.wasm' };
    const index = kit(`${T}index.html`).replace(/\{\{\{ (\w+) \}\}\}/g, (_, k: string) => vars[k]!);
    return zip({
      'index.html': index, 'TemplateData/style.css': kit(`${T}TemplateData/style.css`), 'TemplateData/joyloop.js': kit(`${T}TemplateData/joyloop.js`),
      'sdk/h5-sdk-v1.js': sdk('js'), 'thumb.svg': THUMB,
      'Build/standin.loader.js': fx('unity.loader.js'),
      'Build/standin.framework.js': fx('unity.framework.js').replace('/*JSLIB*/', kit('unity-kit/Assets/Plugins/WebGL/Joyloop.jslib')),
      'Build/standin.data': new Uint8Array(4096).fill(7), 'Build/standin.wasm': WASM,
    });
  }
  function constructBuild() {
    return zip({
      'index.html': fx('construct.index.html'), 'style.css': 'html,body{margin:0;height:100%;background:#000}',
      'appmanifest.json': JSON.stringify({ name: 'Stand-in', short_name: 'Stand-in', start_url: 'index.html', display: 'fullscreen', icons: [] }),
      'data.json': JSON.stringify({ mainScript: 'scripts/project/joyloop.js' }),
      'scripts/supportcheck.js': 'window.supportOk = typeof WebAssembly === "object";', 'scripts/main.js': fx('construct.main.js'),
      'workermain.js': 'onmessage = function () { postMessage("pong"); };',
      'scripts/project/joyloop.js': kit('construct-kit/joyloop.js'), 'scripts/project/h5-sdk-v1.mjs': sdk('mjs'), 'thumb.svg': THUMB,
    });
  }

  it('the games origin lets builds run WebAssembly, blob: scripts and workers, and still blocks inline and outside scripts', async () => {
    const res = await request(createGamesApp()).get('/health');
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("script-src 'self' blob: 'wasm-unsafe-eval'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toMatch(/'unsafe-inline'[^;]*;[^;]*worker|script-src[^;]*'unsafe-(inline|eval)'/);
  });

  it('both stand-ins pass the file checks and browser certification with the kits as shipped', async () => {
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
    const p = await player('enginekits');
    await as(p.token).post('/dev/register', { slug: 'engine-kits', displayName: 'Engine Kits', agreeTerms: true }).expect(201);
    const studio = (await as(p.token).get('/dev/me').expect(200)).body.studios[0].id;
    for (const [name, build] of [['unity', unityBuild()], ['construct', constructBuild()]] as const) {
      expect(checkBuild(new Uint8Array(build)).report, name).toMatchObject({ ok: true, sdk: true });
      const gameId = (await as(p.token).post(`/dev/studios/${studio}/games`, { ...GAME, slug: `standin-${name}`, title: `Stand-in ${name}` }).expect(201)).body.id;
      const b = (await upload(p.token, gameId, '1.0.0', build).expect(201)).body;
      expect(b.status, name).toBe('ready');
      const cert = (await as(p.token).post(`/dev/builds/${b.id}/certify`).expect(200)).body;
      expect(cert.checks.filter((c: { ok: boolean }) => !c.ok), name).toEqual([]);
    }
  }, 120_000);
});
