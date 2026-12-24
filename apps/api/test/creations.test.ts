import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth, age } from './helpers';
import { hashPassword } from '../src/security';
import { CREATION_LIMITS } from '../src/routes/creations';

let pool: pg.Pool;
let app: Express;
let admin: string;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({
  get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)),
  post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
  put: (p: string, b: object = {}) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
});
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const LEVEL = { kind: 'level', title: 'Zigzag wall', config: { rows: ['1.1.1.1.', '.P.2.P.2', '33333333'] } };
const QUIZ = { kind: 'mini', title: 'Fruit quiz', config: { template: 'quiz', theme: 'forest', secondsPerQuestion: 10, questions: [{ q: 'Which one is a fruit?', answers: ['Apple', 'Brick', 'Spoon'], correct: 0 }] } };

beforeAll(async () => {
  ({ pool, app } = await setup());
  const hash = await hashPassword('staff password 123');
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','cradmin@example.com','cradmin','Cr Admin',$1,'editor')", [hash]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'cradmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.end(); });

describe('STU-011 / STU-013: player creations', () => {
  it('keeps creations private until shared, checks settings, and plays them as unranked practice in their own game', async () => {
    const maker = await player('levelmaker');
    const g = await guest(app);
    // Guests can't make creations; bad grids and code-like settings are refused.
    await request(app).post('/api/v1/creations').set(H).set(auth(g.token)).send(LEVEL).expect(401);
    expect((await as(maker.token).post('/creations', { ...LEVEL, config: { rows: ['........'] } }).expect(400)).body.error.message).toMatch(/at least one brick/);
    await as(maker.token).post('/creations', { kind: 'mini', title: 'Script', config: { template: 'script', theme: 'night', code: 'alert(1)' } }).expect(400);
    const lvl = (await as(maker.token).post('/creations', LEVEL).expect(201)).body;
    expect(lvl.status).toBe('private');
    // Private: nobody else can see or play it.
    await as(g.token).get(`/creations/${lvl.id}`).expect(404);
    await as(g.token).post('/game-sessions', { gameSlug: 'prism-breaker', creationId: lvl.id }).expect(404);
    expect((await as(g.token).get('/creations').expect(200)).body.items.find((c: { id: string }) => c.id === lvl.id)).toBeUndefined();
    // The author plays it: practice, carried to the game as data, not ranked and no rewards.
    const s = (await as(maker.token).post('/game-sessions', { gameSlug: 'prism-breaker', mode: 'ranked', creationId: lvl.id }).expect(201)).body;
    expect(s.mode).toBe('practice');
    expect(s.creation).toMatchObject({ id: lvl.id, kind: 'level', title: 'Zigzag wall', config: LEVEL.config });
    // A creation only plays in its own game.
    await as(maker.token).post('/game-sessions', { gameSlug: 'glowworm', creationId: lvl.id }).expect(404);
    await age(pool, s.sessionId, 20_000);
    const fin = (await as(maker.token).post(`/game-sessions/${s.sessionId}/finish`, { nonce: s.nonce, score: 99999, durationMs: 19_000, replay: { levelsCleared: 1 } }).expect(200)).body;
    expect(fin).toMatchObject({ status: 'finished', ranked: false, xpAwarded: 0 });
    expect((await pool.query("SELECT preview, mode, creation_id FROM game_sessions WHERE id=$1", [s.sessionId])).rows[0]).toMatchObject({ preview: true, mode: 'practice', creation_id: lvl.id });
    // The mini game player is not listed as a game.
    await request(app).get('/api/v1/games/mini-maker').expect(404);
    expect((await request(app).get('/api/v1/games?limit=100').expect(200)).body.items.map((x: { slug: string }) => x.slug)).not.toContain('mini-maker');
  });

  it('sends shared creations to moderators, screens their text, and publishes only approved ones', async () => {
    const maker = await player('quizmaker');
    const other = await player('quizplayer');
    const quiz = (await as(maker.token).post('/creations', { ...QUIZ, share: true }).expect(201)).body;
    expect(quiz.status).toBe('pending');
    await as(other.token).get(`/creations/${quiz.id}`).expect(404);
    // Contact details in quiz text are held with a reason for the moderator.
    const held = (await as(maker.token).post('/creations', { ...QUIZ, title: 'Ask me', share: true, config: { ...QUIZ.config, questions: [{ q: 'Message me at me@example.com', answers: ['ok', 'no'], correct: 0 }] } }).expect(201)).body;
    const queue = (await as(admin).get('/admin/creations').expect(200)).body.items;
    expect(queue.find((c: { id: string }) => c.id === held.id).hold_reasons).toContain('email address');
    // Players can't moderate; staff decisions need a reason and are audited, and the author is told.
    await as(other.token).post(`/admin/creations/${quiz.id}/approve`, { reason: 'looks fine' }).expect(403);
    await as(admin).post(`/admin/creations/${quiz.id}/approve`, {}).expect(400);
    await as(admin).post(`/admin/creations/${quiz.id}/approve`, { reason: 'Friendly and on topic' }).expect(200);
    await as(admin).post(`/admin/creations/${held.id}/reject`, { reason: 'No contact details, please' }).expect(200);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'creation.%' AND target=ANY($1)", [[quiz.id, held.id]])).rows[0].n).toBe(2);
    const notes = (await pool.query("SELECT title, body FROM notifications WHERE user_id=$1 AND kind='creation' ORDER BY created_at", [maker.id])).rows;
    expect(notes.map((n) => n.title)).toEqual(['"Fruit quiz" is now public', '"Ask me" was not published']);
    expect(notes[1].body).toContain('No contact details');
    // Approved: listed and playable by others in the mini game player, with a play counted.
    const list = (await request(app).get('/api/v1/creations?kind=mini').expect(200)).body.items;
    expect(list.find((c: { id: string }) => c.id === quiz.id)).toMatchObject({ title: 'Fruit quiz', author: 'quizmaker', template: 'quiz' });
    expect(list.find((c: { id: string }) => c.id === held.id)).toBeUndefined();
    const s = (await as(other.token).post('/game-sessions', { gameSlug: 'mini-maker', creationId: quiz.id }).expect(201)).body;
    expect(s.creation.config.template).toBe('quiz');
    expect((await as(other.token).get(`/creations/${quiz.id}`).expect(200)).body.plays).toBe(1);
    // Editing a public creation sends it back for review.
    expect((await as(maker.token).put(`/creations/${quiz.id}`, { title: 'Fruit quiz 2', config: QUIZ.config }).expect(200)).body.status).toBe('pending');
    await as(other.token).put(`/creations/${quiz.id}`, { title: 'Mine now', config: QUIZ.config }).expect(404);
  });

  it('takes a creation out of view after enough reports, blocks under-16 sharing and child profiles, and is in the data export', async () => {
    const maker = await player('reportedmaker');
    const lvl = (await as(maker.token).post('/creations', { ...LEVEL, share: true }).expect(201)).body;
    await as(admin).post(`/admin/creations/${lvl.id}/approve`, { reason: 'Fun level' }).expect(200);
    for (let i = 0; i < CREATION_LIMITS.reportsToHide; i++) {
      const r = await player(`reporter${i}`);
      await as(r.token).post(`/creations/${lvl.id}/report`, { reason: 'spam' }).expect(201);
      await as(r.token).post(`/creations/${lvl.id}/report`, { reason: 'spam' }).expect(i === CREATION_LIMITS.reportsToHide - 1 ? 404 : 201); // a second report is ignored
    }
    expect((await pool.query('SELECT status, hold_reasons FROM creations WHERE id=$1', [lvl.id])).rows[0]).toMatchObject({ status: 'pending', hold_reasons: ['reported'] });
    await request(app).get(`/api/v1/creations/${lvl.id}`).expect(404);
    // Under-16: can make and play, not share.
    const teen = await player('teenmaker', new Date().getUTCFullYear() - 14);
    await as(teen.token).post('/creations', { ...LEVEL, share: true }).expect(403);
    expect((await as(teen.token).post('/creations', LEVEL).expect(201)).body.status).toBe('private');
    // Child profiles never play other players' creations.
    await as(admin).post(`/admin/creations/${lvl.id}/approve`, { reason: 'Reviewed again, fine' }).expect(200);
    const parent = await player('creationparent');
    await as(parent.token).put('/family/pin', { pin: '2468', password: 'a long enough password' }).expect(200);
    const kid = (await as(parent.token).post('/family/profiles', { name: 'Robin', avatar: 'fox', birthYear: new Date().getUTCFullYear() - 8, bedtimeStart: null, bedtimeEnd: null, timezone: 'Europe/London' }).expect(201)).body.id as string;
    const devRes = await as(parent.token).post('/family/devices', { label: 'Tablet' }).expect(201);
    const device = ((devRes.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('h5_family='))!).split(';')[0]!;
    const sw = (await request(app).post('/api/v1/family/switch').set(H).set('Cookie', [device]).send({ profileId: kid }).expect(200)).body.token as string;
    expect((await as(sw).post('/game-sessions', { gameSlug: 'prism-breaker', creationId: lvl.id }).expect(403)).body.error.message).toMatch(/child profiles/);
    const exp = (await as(maker.token).get('/me/export').expect(200)).body;
    expect(exp.creations.map((c: { title: string }) => c.title)).toContain('Zigzag wall');
  });
});
