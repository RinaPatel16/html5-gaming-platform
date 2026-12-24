import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type pg from 'pg';
import type { Express } from 'express';
import { setup, auth } from './helpers';
import { hashPassword } from '../src/security';

let pool: pg.Pool; let app: Express; let admin: string;
beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','langadmin@example.com','langadmin','Lang Admin',$1,'admin') ON CONFLICT DO NOTHING", [await hashPassword('staff password 123')]);
  admin = (await request(app).post('/api/v1/auth/login').set('x-h5-client', 'web').send({ email: 'langadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.query("UPDATE games SET languages='{en}'"); await pool.end(); });

describe('GD-005: game languages', () => {
  it('every game says its languages; staff set them with a reason (audited); players filter by language', async () => {
    const g = (await request(app).get('/api/v1/games/prism-breaker').expect(200)).body;
    expect(g.languages).toEqual(['en']);
    await request(app).patch('/api/v1/admin/games/prism-breaker').set(auth(admin)).send({ languages: ['xx'], reason: 'bad code' }).expect(400);
    await request(app).patch('/api/v1/admin/games/prism-breaker').set(auth(admin)).send({ languages: ['en', 'hi'] }).expect(400); // reason required
    const out = (await request(app).patch('/api/v1/admin/games/prism-breaker').set(auth(admin)).send({ languages: ['en', 'hi', 'hi'], reason: 'Hindi text added' }).expect(200)).body;
    expect(out.languages).toEqual(['en', 'hi']);
    const a = await pool.query("SELECT details FROM audit_logs WHERE action='game.update' AND target='game:prism-breaker' ORDER BY created_at DESC LIMIT 1");
    expect(a.rows[0].details.reason).toBe('Hindi text added');
    const hi = (await request(app).get('/api/v1/games?language=hi').expect(200)).body;
    expect(hi.items.map((x: { slug: string }) => x.slug)).toEqual(['prism-breaker']);
    expect(hi.items[0].languages).toEqual(['en', 'hi']);
    expect((await request(app).get('/api/v1/games?language=gu').expect(200)).body.items).toHaveLength(0);
  });
});
