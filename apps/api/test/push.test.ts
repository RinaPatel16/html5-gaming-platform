import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { notify } from '../src/services/engagement';
import { dispatchPush } from '../src/services/push';

/** OPS-010 against a local stand-in for a browser push service (the real ones are only reachable from a browser). */
let pool: pg.Pool;
let app: Express;
let push: Server;
let base = '';
let status = 201;
const hits: { url: string; headers: Record<string, string | string[] | undefined>; bytes: number }[] = [];
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b), put: (p: string, b: object = {}) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b) });
const b64u = (b: Buffer) => b.toString('base64url');
const browserKeys = () => { const e = createECDH('prime256v1'); e.generateKeys(); return { p256dh: b64u(e.getPublicKey()), auth: b64u(randomBytes(16)) }; };

beforeAll(async () => {
  ({ pool, app } = await setup());
  push = createServer((req, res) => { let n = 0; req.on('data', (c) => { n += c.length; }); req.on('end', () => { hits.push({ url: req.url ?? '', headers: req.headers, bytes: n }); res.writeHead(status).end(); }); });
  await new Promise<void>((r) => push.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(push.address() as { port: number }).port}`;
});
afterAll(async () => { push.close(); await pool.end(); });

describe('OPS-010: web push', () => {
  it('is opt-in per browser, pushes each notice once with VAPID and encryption, and respects kinds and quiet hours', async () => {
    const g = await guest(app);
    const reg = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear: 1990, email: 'pushy@example.com', password: 'a long enough password', username: 'pushy' }).expect(201);
    const tok = reg.body.token as string, id = reg.body.user.id as string;
    expect((await request(app).get('/api/v1/push/key').expect(200)).body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    // Off by default: nothing is pushed before the player turns it on.
    expect((await as(tok).get('/me/notification-prefs').expect(200)).body.push).toBe(false);
    // Guests can't subscribe; endpoints must be a real push service (no arbitrary URLs).
    await request(app).post('/api/v1/me/push/subscriptions').set(H).set(auth(g.token)).send({ endpoint: `${base}/x`, keys: browserKeys() }).expect(401);
    await as(tok).post('/me/push/subscriptions', { endpoint: 'https://evil.example.com/hook', keys: browserKeys() }).expect(400);
    await as(tok).post('/me/push/subscriptions', { endpoint: `${base}/push/one`, keys: browserKeys() }).expect(201);
    expect((await as(tok).get('/me/notification-prefs').expect(200)).body.push).toBe(true);
    // Outside quiet hours (none set), a notice is pushed once.
    await as(tok).put('/me/notification-prefs', { quietStart: 0, quietEnd: 0 }).expect(200);
    await notify(pool, id, { kind: 'system', title: 'Hello from the test', body: 'Body text', link: '/notifications' });
    await dispatchPush(pool);
    await dispatchPush(pool);
    const mine = hits.filter((h) => h.url === '/push/one');
    expect(mine).toHaveLength(1);
    expect(String(mine[0]!.headers.authorization)).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(mine[0]!.headers['content-encoding']).toBe('aes128gcm');
    expect(mine[0]!.bytes).toBeGreaterThan(100); // encrypted; the push service never sees the text
    // A kind the player turned off is not pushed; neither is anything in quiet hours.
    await as(tok).put('/me/notification-prefs', { achievements: false }).expect(200);
    await notify(pool, id, { kind: 'achievement', title: 'Achievement unlocked', body: '' });
    const h = new Date().getUTCHours();
    await notify(pool, id, { kind: 'system', title: 'Sleep tight', body: '' });
    await as(tok).put('/me/notification-prefs', { quietStart: h, quietEnd: (h + 2) % 24 }).expect(200);
    await dispatchPush(pool);
    const states = (await pool.query('SELECT title, push_state FROM notifications WHERE user_id=$1 ORDER BY created_at', [id])).rows;
    expect(states.find((s) => s.title === 'Achievement unlocked')!.push_state).toBe('kind-off');
    expect(states.find((s) => s.title === 'Sleep tight')!.push_state).toBe('quiet-hours');
    expect(hits.filter((x) => x.url === '/push/one')).toHaveLength(1);
    // A test the player asks for is sent even in quiet hours (they just pressed the button).
    await as(tok).post('/me/push/test').expect(200);
    expect((await pool.query("SELECT push_state FROM notifications WHERE user_id=$1 AND dedupe_key LIKE 'push-test:%'", [id])).rows[0].push_state).toBe('sent');
    expect(hits.filter((x) => x.url === '/push/one')).toHaveLength(2);
    // A browser that dropped its subscription (410) is removed.
    await as(tok).put('/me/notification-prefs', { quietStart: 0, quietEnd: 0 }).expect(200);
    status = 410;
    await notify(pool, id, { kind: 'system', title: 'Gone', body: '' });
    await dispatchPush(pool);
    expect((await as(tok).get('/me/push/subscriptions').expect(200)).body.count).toBe(0);
    status = 201;
    // Turning off in a browser removes it.
    await as(tok).post('/me/push/subscriptions', { endpoint: `${base}/push/two`, keys: browserKeys() }).expect(201);
    await request(app).delete('/api/v1/me/push/subscriptions').set(H).set(auth(tok)).send({ endpoint: `${base}/push/two` }).expect(200);
    expect((await as(tok).get('/me/push/subscriptions').expect(200)).body.count).toBe(0);
  });
});
