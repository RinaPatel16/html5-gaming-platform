import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { EDUCATOR_TERMS } from '../src/routes/education';

let pool: pg.Pool; let app: Express; let admin: string;
const H = { 'x-h5-client': 'web' };
async function player(name: string, birthYear = 1985) {
  const g = await guest(app);
  return (await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201)).body.token as string;
}
async function play(token: string, slug: string, score: number) {
  const s = await request(app).post('/api/v1/game-sessions').set(H).set(auth(token)).send({ gameSlug: slug, mode: 'practice' }).expect(201);
  await pool.query("UPDATE game_sessions SET status='finished', finished_at=now(), score=$2, integrity='verified' WHERE id=$1", [s.body.sessionId, score]);
}
beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','edadm@example.com','edadm','Ed Adm',$1,'admin')", [await hashPassword('staff password 123')]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'edadm@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.query("UPDATE feature_flags SET enabled=false WHERE key='educator-programme'"); await pool.end(); });

describe('UX-010: educator programme', () => {
  it('a verified adult educator runs a class; learners join by code with a nickname; the report shows only class games since joining', async () => {
    const teacher = await player('teacher1');
    await request(app).post('/api/v1/educators/register').set(H).set(auth(teacher)).send({ school: 'Hill School', roleTitle: 'Teacher', acceptTerms: EDUCATOR_TERMS }).expect(404); // flag off
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='educator-programme'");
    const teen = await player('teenteach', new Date().getUTCFullYear() - 15);
    await request(app).post('/api/v1/educators/register').set(H).set(auth(teen)).send({ school: 'Hill School', roleTitle: 'Teacher', acceptTerms: EDUCATOR_TERMS }).expect(403);
    await request(app).post('/api/v1/educators/register').set(H).set(auth(teacher)).send({ school: 'Hill School', roleTitle: 'Teacher', acceptTerms: 'old' }).expect(400);
    await request(app).post('/api/v1/educators/register').set(H).set(auth(teacher)).send({ school: 'Hill School', roleTitle: 'Teacher', acceptTerms: EDUCATOR_TERMS }).expect(201);
    await request(app).post('/api/v1/educators/register').set(H).set(auth(teacher)).send({ school: 'Hill School', roleTitle: 'Teacher', acceptTerms: EDUCATOR_TERMS }).expect(409);
    await request(app).post('/api/v1/classrooms').set(H).set(auth(teacher)).send({ name: 'Class 5B', games: ['sprint-sums'] }).expect(403); // pending

    const uid = (await pool.query("SELECT id FROM users WHERE username='teacher1'")).rows[0].id;
    await request(app).post(`/api/v1/admin/educators/${uid}/verify`).set(H).set(auth(teacher)).send({ reason: 'checked school' }).expect(403);
    await request(app).post(`/api/v1/admin/educators/${uid}/verify`).set(H).set(auth(admin)).send({}).expect(400);
    await request(app).post(`/api/v1/admin/educators/${uid}/verify`).set(H).set(auth(admin)).send({ reason: 'checked school staff page' }).expect(200);
    expect((await pool.query("SELECT details FROM audit_logs WHERE action='educator.verify' AND target=$1", [`user:${uid}`])).rows[0].details.reason).toBe('checked school staff page');

    await request(app).post('/api/v1/classrooms').set(H).set(auth(teacher)).send({ name: 'Class 5B', games: ['no-such-game'] }).expect(400);
    const created = await request(app).post('/api/v1/classrooms').set(H).set(auth(teacher)).send({ name: 'Class 5B', games: ['sprint-sums'] });
    expect(created.status).toBe(201);
    const cls = created.body;
    expect(cls.joinCode).toMatch(/^[A-Z2-9]{6}$/);

    // A learner plays before joining (not counted), joins as a guest, plays the class game and another game.
    const kid = await guest(app);
    await play(kid.token, 'sprint-sums', 500);
    await pool.query("UPDATE game_sessions SET finished_at = now() - interval '1 hour' WHERE score=500 AND user_id=(SELECT user_id FROM user_sessions ORDER BY created_at DESC LIMIT 1)");
    await request(app).post('/api/v1/classes/join').set(H).set(auth(kid.token)).send({ code: 'ZZZZZZ', nickname: 'Star' }).expect(404);
    await request(app).post('/api/v1/classes/join').set(H).set(auth(kid.token)).send({ code: cls.joinCode, nickname: 'fuck' }).expect(400);
    await request(app).post('/api/v1/classes/join').set(H).set(auth(kid.token)).send({ code: cls.joinCode.toLowerCase(), nickname: 'Star' }).expect(201);
    await play(kid.token, 'sprint-sums', 120);
    await play(kid.token, 'sprint-sums', 80);
    await play(kid.token, 'glowworm', 9999);
    expect((await request(app).get('/api/v1/classes').set(auth(kid.token)).expect(200)).body.items[0]).toMatchObject({ name: 'Class 5B', nickname: 'Star', games: [{ slug: 'sprint-sums' }] });

    const report = (await request(app).get(`/api/v1/classrooms/${cls.id}`).set(auth(teacher)).expect(200)).body;
    expect(report.members).toEqual([expect.objectContaining({ nickname: 'Star', plays: 2, best: 120 })]);
    expect(JSON.stringify(report)).not.toMatch(/username|email/);
    const other = await player('teacher2');
    await request(app).get(`/api/v1/classrooms/${cls.id}`).set(auth(other)).expect(403);

    // Removal is sticky; archiving closes the code.
    await request(app).delete(`/api/v1/classrooms/${cls.id}/members/${report.members[0].id}`).set(H).set(auth(teacher)).expect(204);
    await request(app).post('/api/v1/classes/join').set(H).set(auth(kid.token)).send({ code: cls.joinCode, nickname: 'Star' }).expect(403);
    await request(app).patch(`/api/v1/classrooms/${cls.id}`).set(H).set(auth(teacher)).send({ status: 'archived' }).expect(200);
    const kid2 = await guest(app);
    await request(app).post('/api/v1/classes/join').set(H).set(auth(kid2.token)).send({ code: cls.joinCode, nickname: 'Moon' }).expect(404);
    // Suspending the educator archives their classes.
    await request(app).patch(`/api/v1/classrooms/${cls.id}`).set(H).set(auth(teacher)).send({ status: 'active' }).expect(200);
    await request(app).post(`/api/v1/admin/educators/${uid}/suspend`).set(H).set(auth(admin)).send({ reason: 'not a teacher' }).expect(200);
    expect((await pool.query('SELECT status FROM classrooms WHERE id=$1', [cls.id])).rows[0].status).toBe('archived');
    await request(app).get('/api/v1/classrooms').set(auth(teacher)).expect(403);
  });
});
