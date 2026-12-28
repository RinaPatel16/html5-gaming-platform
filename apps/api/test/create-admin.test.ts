import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { createAdmin, ensureFirstAdmin } from '../src/services/createAdmin';
import { auth, setup } from './helpers';

let pool: pg.Pool; let app: Express;
const H = { 'x-h5-client': 'web' };
const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').set(H).send({ email, password });
beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { await pool.end(); });

describe('production admin account', () => {
  it('makes the first admin from the settings once, and never again', async () => {
    await expect(ensureFirstAdmin(pool, 'first@example.com', 'short')).rejects.toThrow();
    expect(await ensureFirstAdmin(pool, undefined, 'a generated password')).toBe(false);
    expect(await ensureFirstAdmin(pool, 'first@example.com', 'a generated password')).toBe(true);
    await login('first@example.com', 'a generated password').expect(200);
    expect(await ensureFirstAdmin(pool, 'other@example.com', 'another generated one')).toBe(false);
    await pool.query("DELETE FROM audit_logs WHERE action='admin.create'");
  });

  it('creates an admin with a random password and records it in the audit log', async () => {
    const a = await createAdmin(pool, ' Owner@Example.com ');
    expect(a).toMatchObject({ email: 'owner@example.com', created: true });
    expect(a.password).toMatch(/^[\w-]{24}$/);
    expect((await login(a.email, a.password).expect(200)).body.user.role).toBe('admin');
    const log = await pool.query("SELECT details FROM audit_logs WHERE action='admin.create'");
    expect(log.rows).toHaveLength(1);
    await expect(createAdmin(pool, 'not-an-email')).rejects.toThrow();
  });

  it('takes an existing account away from whoever held it: new password, sessions ended, two-step sign-in reset', async () => {
    const old = (await request(app).post('/api/v1/auth/register').set(H).send({ email: 'taken@example.com', password: 'someone elses password', username: 'taken_name', birthYear: 1990 }).expect(201)).body.token as string;
    await pool.query("UPDATE users SET mfa_secret='x', mfa_enabled_at=now() WHERE email='taken@example.com'");
    const a = await createAdmin(pool, 'taken@example.com');
    expect(a.created).toBe(false);
    await login(a.email, 'someone elses password').expect(401);
    await request(app).get('/api/v1/admin/flags').set(auth(old)).expect(401);
    const res = await login(a.email, a.password).expect(200);
    expect(res.body.mfaRequired).toBeUndefined();
    expect(res.body.user.role).toBe('admin');
  });
});
