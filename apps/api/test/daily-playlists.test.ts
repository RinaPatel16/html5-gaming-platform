import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { EDITORIAL } from '../src/catalogue';

let pool: pg.Pool;
let app: Express;
const H = { 'x-h5-client': 'web' };
const tokens: Record<string, string> = {};
async function staff(name: string, role: 'admin' | 'editor') {
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player',$1,$2,$5,$3,$4)`, [`${name}@example.com`, name, await hashPassword('staff password 123'), role, name]);
  return (await request(app).post('/api/v1/auth/login').set(H).send({ email: `${name}@example.com`, password: 'staff password 123' }).expect(200)).body.token as string;
}
async function player(name: string) {
  const g = await guest(app);
  return (await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear: 1990, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201)).body.token as string;
}
beforeAll(async () => {
  ({ pool, app } = await setup());
  tokens.ed = await staff('editor1', 'editor');
  tokens.ad = await staff('admin1', 'admin');
});
afterAll(async () => { await pool.end(); });

describe('INN-018: Game of the Day', () => {
  it('rotates fairly by day, is the same for everyone, appears on home, and staff can pin a day (audited)', async () => {
    const days = ['2027-01-01', '2027-01-02', '2027-01-03'];
    const picks = [];
    for (const d of days) picks.push((await request(app).get(`/api/v1/game-of-the-day?day=${d}`).expect(200)).body);
    expect(new Set(picks.map((p) => p.game.slug)).size).toBe(3); // consecutive days differ
    expect(picks[0]).toMatchObject({ pinned: false, why: expect.stringMatching(/rotation/) });
    const again = await request(app).get('/api/v1/game-of-the-day?day=2027-01-01').expect(200);
    expect(again.body.game.slug).toBe(picks[0].game.slug);
    // Over 15 days every published game gets exactly one turn.
    const many = new Set<string>();
    for (let i = 1; i <= 15; i++) many.add((await request(app).get(`/api/v1/game-of-the-day?day=2027-02-${String(i).padStart(2, '0')}`).expect(200)).body.game.slug);
    expect(many.size).toBe(15);
    await request(app).get('/api/v1/game-of-the-day?day=2027-13-45').expect(400);

    const home = await request(app).get('/api/v1/home').expect(200);
    const s = home.body.sections.find((x: { key: string }) => x.key === 'game-of-the-day');
    expect(s.games).toHaveLength(1);

    const g = await guest(app);
    await request(app).put('/api/v1/admin/game-of-the-day/2027-01-01').set(H).set(auth(g.token)).send({ game: 'word-weave', reason: 'try' }).expect(401);
    await request(app).put('/api/v1/admin/game-of-the-day/2027-01-01').set(H).set(auth(tokens.ed!)).send({ game: 'word-weave' }).expect(400); // reason required
    const pin = await request(app).put('/api/v1/admin/game-of-the-day/2027-01-01').set(H).set(auth(tokens.ed!)).send({ game: 'word-weave', note: 'New this week.', reason: 'launch' }).expect(200);
    expect(pin.body).toMatchObject({ pinned: true, why: 'New this week.', game: { slug: 'word-weave' } });
    const a = await pool.query("SELECT action FROM audit_logs WHERE target='day:2027-01-01'");
    expect(a.rows.map((r) => r.action)).toContain('gotd.pin');
    await request(app).delete('/api/v1/admin/game-of-the-day/2027-01-01').set(H).set(auth(tokens.ed!)).send({ reason: 'undo' }).expect(204);
    expect((await request(app).get('/api/v1/game-of-the-day?day=2027-01-01').expect(200)).body.game.slug).toBe(picks[0].game.slug);
  });
});

describe('DIS-028: daily trivia, facts and reaction test', () => {
  it('shows one approved trivia and fact a day without the answer; answering reveals it', async () => {
    const c = await request(app).get('/api/v1/daily/content').expect(200);
    expect(c.body.trivia).toMatchObject({ kind: 'trivia', choices: expect.any(Array) });
    expect(c.body.trivia).not.toHaveProperty('answer');
    expect(c.body.fact).toMatchObject({ kind: 'fact' });
    expect(c.body.reaction).toEqual({ game: 'reflex-lab', path: '/game/reflex-lab?mode=daily' });
    expect(c.body.gameOfTheDay.game.slug).toBeTruthy();
    const seeded = EDITORIAL.find((e) => e.body === c.body.trivia.body)!;
    const right = await request(app).post(`/api/v1/daily/trivia/${c.body.trivia.id}/answer`).set(H).send({ choice: seeded.answer }).expect(200);
    expect(right.body).toMatchObject({ correct: true, answer: seeded.answer });
    const wrong = await request(app).post(`/api/v1/daily/trivia/${c.body.trivia.id}/answer`).set(H).send({ choice: (seeded.answer! + 1) % seeded.choices!.length }).expect(200);
    expect(wrong.body.correct).toBe(false);
    await request(app).post(`/api/v1/daily/trivia/${c.body.fact.id}/answer`).set(H).send({ choice: 0 }).expect(404);
  });

  it('scheduled items need review by a different staff member before players see them', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const p = await player('plainplayer');
    await request(app).post('/api/v1/admin/editorial').set(H).set(auth(p)).send({ kind: 'fact', body: 'Not allowed to write this.', source: 'x' }).expect(403);
    await request(app).post('/api/v1/admin/editorial').set(H).set(auth(tokens.ed!)).send({ kind: 'trivia', body: 'A question with no choices?', source: 'test' }).expect(400);
    await request(app).post('/api/v1/admin/editorial').set(H).set(auth(tokens.ed!)).send({ kind: 'fact', body: 'Facts never have choices.', choices: ['a', 'b'], answer: 0, source: 'test' }).expect(400);
    const created = await request(app).post('/api/v1/admin/editorial').set(H).set(auth(tokens.ed!))
      .send({ kind: 'fact', publishOn: today, body: 'Sprint Sums is in the Brain Gym series.', source: 'catalogue' }).expect(201);
    expect((await request(app).get('/api/v1/daily/content').expect(200)).body.fact.body).not.toBe('Sprint Sums is in the Brain Gym series.'); // draft is hidden
    await request(app).post(`/api/v1/admin/editorial/${created.body.id}/review`).set(H).set(auth(tokens.ed!)).send({ decision: 'approve', reason: 'self' }).expect(403);
    await request(app).post(`/api/v1/admin/editorial/${created.body.id}/review`).set(H).set(auth(tokens.ad!)).send({ decision: 'approve' }).expect(400);
    await request(app).post(`/api/v1/admin/editorial/${created.body.id}/review`).set(H).set(auth(tokens.ad!)).send({ decision: 'approve', reason: 'checked against the catalogue' }).expect(204);
    await request(app).post(`/api/v1/admin/editorial/${created.body.id}/review`).set(H).set(auth(tokens.ad!)).send({ decision: 'reject', reason: 'again' }).expect(409);
    expect((await request(app).get('/api/v1/daily/content').expect(200)).body.fact.body).toBe('Sprint Sums is in the Brain Gym series.');
    // A second approved fact for the same day is refused.
    const dup = await request(app).post('/api/v1/admin/editorial').set(H).set(auth(tokens.ed!)).send({ kind: 'fact', publishOn: today, body: 'Another fact for the same day.', source: 'test' }).expect(201);
    await request(app).post(`/api/v1/admin/editorial/${dup.body.id}/review`).set(H).set(auth(tokens.ad!)).send({ decision: 'approve', reason: 'ok' }).expect(409);
    const list = await request(app).get('/api/v1/admin/editorial').set(auth(tokens.ad!)).expect(200);
    expect(list.body.items[0]).toMatchObject({ status: 'draft' });
    const audit = await pool.query("SELECT action FROM audit_logs WHERE target=$1", [`editorial:${created.body.id}`]);
    expect(audit.rows.map((r) => r.action).sort()).toEqual(['editorial.approve', 'editorial.create']);
  });
});

describe('INN-004: player playlists (remix collections)', () => {
  it('players build playlists, share by link, others remix them; private ones stay private; limits and screening apply', async () => {
    const a = await player('listmaker');
    const b = await player('remixer');
    const g = await guest(app);
    await request(app).post('/api/v1/playlists').set(H).set(auth(g.token)).send({ title: 'Guest list' }).expect(401);
    await request(app).post('/api/v1/playlists').set(H).set(auth(a)).send({ title: 'x' }).expect(400);
    await request(app).post('/api/v1/playlists').set(H).set(auth(a)).send({ title: 'Bad', games: ['no-such-game'] }).expect(400);
    const p = await request(app).post('/api/v1/playlists').set(H).set(auth(a)).send({ title: 'Five-minute brain break', games: ['sprint-sums', 'word-weave'] }).expect(201);
    expect(p.body).toMatchObject({ mine: true, shared: false, games: [{ slug: 'sprint-sums' }, { slug: 'word-weave' }] });
    const code = p.body.code;
    await request(app).get(`/api/v1/playlists/${code}`).set(auth(b)).expect(404); // private
    await request(app).post(`/api/v1/playlists/${code}/games`).set(H).set(auth(b)).send({ game: 'pop-drift' }).expect(404); // not the owner
    await request(app).post(`/api/v1/playlists/${code}/games`).set(H).set(auth(a)).send({ game: 'pop-drift' }).expect(200);
    await request(app).post(`/api/v1/playlists/${code}/games`).set(H).set(auth(a)).send({ game: 'pop-drift' }).expect(200); // idempotent
    const shared = await request(app).patch(`/api/v1/playlists/${code}`).set(H).set(auth(a)).send({ shared: true, description: 'Quick ones.' }).expect(200);
    expect(shared.body.games.map((x: { slug: string }) => x.slug)).toEqual(['sprint-sums', 'word-weave', 'pop-drift']);
    const seen = await request(app).get(`/api/v1/playlists/${code}`).expect(200);
    expect(seen.body).toMatchObject({ mine: false, owner: 'listmaker', description: 'Quick ones.' });
    const remix = await request(app).post('/api/v1/playlists').set(H).set(auth(b)).send({ title: 'My remix', remixOf: code }).expect(201);
    expect(remix.body).toMatchObject({ remixedFrom: code, games: [{ slug: 'sprint-sums' }, { slug: 'word-weave' }, { slug: 'pop-drift' }] });
    await request(app).patch(`/api/v1/playlists/${remix.body.code}`).set(H).set(auth(b)).send({ games: ['pop-drift', 'sprint-sums'] }).expect(200);
    expect((await request(app).get(`/api/v1/playlists/${code}`).expect(200)).body.games).toHaveLength(3); // the original is unchanged
    const mine = await request(app).get('/api/v1/me/playlists').set(auth(b)).expect(200);
    expect(mine.body.items).toEqual([expect.objectContaining({ title: 'My remix', games: 2 })]);
    const exp = await request(app).get('/api/v1/me/export').set(auth(a)).expect(200);
    expect(exp.body.playlists[0]).toMatchObject({ title: 'Five-minute brain break', games: ['sprint-sums', 'word-weave', 'pop-drift'] });
    await pool.query("UPDATE playlists SET shared=false WHERE code=$1", [code]);
    await request(app).post('/api/v1/playlists').set(H).set(auth(b)).send({ title: 'Sneaky', remixOf: code }).expect(404);
    await request(app).delete(`/api/v1/playlists/${code}`).set(H).set(auth(b)).expect(404);
    await request(app).delete(`/api/v1/playlists/${code}`).set(H).set(auth(a)).expect(204);
    for (let i = 0; i < 19; i++) await request(app).post('/api/v1/playlists').set(H).set(auth(b)).send({ title: `List ${i}` }).expect(201);
    await request(app).post('/api/v1/playlists').set(H).set(auth(b)).send({ title: 'One too many' }).expect(409);
  });
});

describe('INN-013: Performance Lab', () => {
  it('shows measured download sizes and hides load times until there are enough real loads', async () => {
    const r1 = await request(app).get('/api/v1/performance').expect(200);
    const nm = r1.body.items.find((x: { slug: string }) => x.slug === 'number-garden');
    expect(nm.downloadBytes).toBeGreaterThan(1000);
    expect(nm).toMatchObject({ loads7d: 0, avgLoadMs: null, successRate: null });
    for (let i = 0; i < 20; i++) await request(app).post('/api/v1/telemetry/load').set(H).send({ game: 'number-garden', ok: i !== 0, ms: 400 }).expect((r) => expect(r.status).toBeLessThan(300));
    const r2 = await request(app).get('/api/v1/performance').expect(200);
    const after = r2.body.items.find((x: { slug: string }) => x.slug === 'number-garden');
    expect(after).toMatchObject({ loads7d: 20, avgLoadMs: 400, successRate: 95 });
  });
});

describe('INN-004…INN-018: innovation register', () => {
  it('every Phase 4 innovation has a hypothesis, a measure, an experiment and an honest status', async () => {
    const { readFileSync } = await import('node:fs');
    const doc = readFileSync(new URL('../../../docs/INNOVATION_REGISTER.md', import.meta.url), 'utf8');
    for (const id of ['INN-004', 'INN-005', 'INN-006', 'INN-007', 'INN-011', 'INN-012', 'INN-013', 'INN-014', 'INN-015', 'INN-016', 'INN-017', 'INN-018']) {
      const start = doc.indexOf(`### ${id} `);
      expect(start, id).toBeGreaterThan(0);
      const next = doc.indexOf('\n### ', start + 5);
      const section = doc.slice(start, next < 0 ? undefined : next);
      for (const field of ['**Hypothesis:**', '**Measure:**', '**Status:**']) expect(section, `${id} ${field}`).toContain(field);
      expect(section, `${id} experiment`).toMatch(/\*\*Experiment:\*\*/);
      expect(section, `${id} claims no results`).not.toMatch(/\bresults? (showed|was|were)\b/i);
    }
  });
});
