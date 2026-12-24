import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { dispatchWebhooks, normaliseOrigin, privateAddress, signWebhook, webhookTarget } from '../src/services/partners';

let pool: pg.Pool;
let app: Express;
let admin: string;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({
  get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)),
  post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
  put: (p: string, b: object = {}) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
  del: (p: string) => request(app).delete(`/api/v1${p}`).set(H).set(auth(tok)),
});
const partner = (key: string, p: string) => request(app).get(`/api/v1${p}`).set('X-Api-Key', key);
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return r.body.token as string;
}
const flag = (on: boolean) => request(app).patch('/api/v1/admin/flags/publisher-portal').set(H).set(auth(admin)).send({ enabled: on, reason: 'publisher tests' }).expect(200);

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','pubadmin@example.com','pubadmin','Pub Admin',$1,'admin')", [await hashPassword('staff password 123')]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'pubadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await flag(false); await pool.end(); });

describe('MKT-006..010: publisher portal and distribution', () => {
  it('registration, sandbox and live keys, verification, scopes, quotas, domains and game rights', async () => {
    const pub = await player('pubowner');
    const body = { slug: 'arcade-partner', name: 'Arcade Partner', website: 'https://partner.example', acceptTerms: true };
    await as(pub).post('/publishers/register', body).expect(404); // flag off
    await flag(true);
    await as(await player('pubkid', new Date().getUTCFullYear() - 15)).post('/publishers/register', { ...body, slug: 'kid-partner' }).expect(403);
    await as(pub).post('/publishers/register', { ...body, acceptTerms: false }).expect(400);
    await as(pub).post('/publishers/register', body).expect(201);
    const me = (await as(pub).get('/publishers/me').expect(200)).body;
    expect(me.publisher.status).toBe('pending');

    // Before verification: sandbox keys only, and at most 3 games.
    await as(pub).post('/publishers/me/keys', { name: 'live', environment: 'live', scopes: ['catalogue:read'] }).expect(409);
    const sb = (await as(pub).post('/publishers/me/keys', { name: 'test', environment: 'sandbox', scopes: ['catalogue:read'] }).expect(201)).body;
    expect(sb.key).toMatch(/^jl_sandbox_[0-9a-f]{12}_/);
    expect(JSON.stringify((await as(pub).get('/publishers/me').expect(200)).body)).not.toContain(sb.key.split('_').pop()); // shown once
    const cat = (await as(pub).get('/publishers/catalogue').expect(200)).body.items.map((g: { slug: string }) => g.slug);
    expect(cat).toContain('glowworm');
    expect(cat).not.toContain('mini-maker');
    for (const s of cat.slice(0, 3)) await as(pub).put(`/publishers/me/games/${s}`).expect(200);
    await as(pub).put(`/publishers/me/games/${cat[3]}`).expect(409);
    // A Premium-only game is not distributable.
    await pool.query("UPDATE games SET subscriber_only=true WHERE slug='reflex-lab'");
    await as(pub).put('/publishers/me/games/reflex-lab').expect(409);
    await pool.query("UPDATE games SET subscriber_only=false WHERE slug='reflex-lab'");

    // Partner API with the sandbox key: only the picked games, partner fields only.
    const list = (await partner(sb.key, '/partner/v1/games').expect(200)).body;
    expect(list.total).toBe(3);
    expect(list.environment).toBe('sandbox');
    const one = list.items[0];
    expect(one.embedUrl).toMatch(/\/embed\/arcade-partner\//);
    expect(Object.keys(one)).not.toContain('plays');
    await partner(sb.key, `/partner/v1/games/${cat[5]}`).expect(404); // not picked
    await partner(sb.key, '/partner/v1/analytics').expect(403); // scope
    await partner('jl_sandbox_000000000000_' + 'x'.repeat(32), '/partner/v1/games').expect(401);
    await request(app).get('/api/v1/partner/v1/games').expect(401);
    // Sandbox quota: 30 a minute.
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await partner(sb.key, '/partner/v1/games?limit=1')).status;
    expect(last).toBe(429);

    // Domains: exact https origins; localhost only for testing; no paths.
    await as(pub).put('/publishers/me/domains', { origins: ['https://games.partner.example/path'] }).expect(400);
    await as(pub).put('/publishers/me/domains', { origins: ['http://partner.example'] }).expect(400);
    const d = (await as(pub).put('/publishers/me/domains', { origins: ['https://games.partner.example', 'http://localhost:5173', 'https://games.partner.example/'] }).expect(200)).body;
    expect(d.origins).toEqual(['https://games.partner.example', 'http://localhost:5173']);
    // Until verified, embeds only work on the publisher's own computer.
    expect((await request(app).get('/api/v1/embed/arcade-partner').expect(200)).body.allowedOrigins).toEqual(['http://localhost:5173']);

    // Verification by staff, with a reason, audited; the owner is told.
    const id = me.publisher.id;
    await as(admin).post(`/admin/publishers/${id}/verify`, {}).expect(400);
    await as(admin).post(`/admin/publishers/${id}/verify`, { reason: 'Business checked' }).expect(200);
    expect((await pool.query("SELECT details FROM audit_logs WHERE action='publisher.verify' AND target='publisher:arcade-partner'")).rows[0].details.reason).toBe('Business checked');
    const embed = (await request(app).get('/api/v1/embed/arcade-partner').expect(200)).body;
    expect(embed.allowedOrigins).toEqual(['https://games.partner.example', 'http://localhost:5173']);
    expect(embed.games).toHaveLength(3);
    const live = (await as(pub).post('/publishers/me/keys', { name: 'live', environment: 'live', scopes: ['catalogue:read', 'analytics:read'] }).expect(201)).body;
    await partner(live.key, '/partner/v1/games').expect(200);
    await partner(live.key.replace('jl_live_', 'jl_sandbox_'), '/partner/v1/games').expect(401); // environment is part of the key

    // Embed and QR launch counts, then analytics.
    await request(app).post('/api/v1/embed/arcade-partner/events').set(H).send({ game: cat[0], kind: 'embed_load' }).expect(202);
    await request(app).post('/api/v1/embed/arcade-partner/events').set(H).send({ game: cat[0], kind: 'play_start' }).expect(202);
    await request(app).post('/api/v1/embed/arcade-partner/events').set(H).send({ game: cat[0], kind: 'launch' }).expect(202);
    await request(app).post('/api/v1/embed/arcade-partner/events').set(H).send({ game: cat[6], kind: 'embed_load' }).expect(404); // not offered
    const an = (await partner(live.key, '/partner/v1/analytics').expect(200)).body.items;
    expect(an.filter((r: { slug: string }) => r.slug === cat[0]).map((r: { kind: string; n: number }) => `${r.kind}:${r.n}`).sort()).toEqual(['embed_load:1', 'launch:1', 'play_start:1']);

    // Suspension stops every key and embed; revoking a key stops it.
    await as(pub).del(`/publishers/me/keys/${sb.id}`).expect(200);
    await partner(sb.key, '/partner/v1/games').expect(401);
    await as(admin).post(`/admin/publishers/${id}/suspend`, { reason: 'Terms broken' }).expect(200);
    await partner(live.key, '/partner/v1/games').expect(403);
    await request(app).get('/api/v1/embed/arcade-partner').expect(404);
    await as(admin).post(`/admin/publishers/${id}/reinstate`, { reason: 'Resolved' }).expect(200);
    await partner(live.key, '/partner/v1/games').expect(200);
  });

  it('signed webhooks for test events and game changes, retries, and refused private addresses', async () => {
    const got: { headers: IncomingHttpHeaders; body: string }[] = [];
    let fail = true;
    const srv = createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { got.push({ headers: req.headers, body: b }); res.writeHead(fail ? 500 : 204).end(); }); });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/hook`;
    try {
      const pub = await player('hookowner');
      await as(pub).post('/publishers/register', { slug: 'hook-partner', name: 'Hook Partner', website: 'https://hooks.example', acceptTerms: true }).expect(201);
      await as(pub).put('/publishers/me/games/glowworm').expect(200);
      await as(pub).post('/publishers/me/webhooks', { url: 'https://10.0.0.5/hook', events: ['game.updated'] }).expect(400);
      await as(pub).post('/publishers/me/webhooks', { url: 'http://hooks.example/hook', events: ['game.updated'] }).expect(400);
      const w = (await as(pub).post('/publishers/me/webhooks', { url, events: ['game.updated', 'game.removed'] }).expect(201)).body;
      expect(w.secret).toMatch(/^whsec_/);

      await as(pub).post(`/publishers/me/webhooks/${w.id}/test`).expect(202);
      await dispatchWebhooks(pool);
      expect(got).toHaveLength(1);
      let dl = (await as(pub).get(`/publishers/me/webhooks/${w.id}/deliveries`).expect(200)).body.items[0];
      expect(dl).toMatchObject({ status: 'pending', attempts: 1, last_status: 500 }); // will be retried
      fail = false;
      await pool.query("UPDATE webhook_deliveries SET next_at=now() WHERE status='pending'");
      await dispatchWebhooks(pool);
      dl = (await as(pub).get(`/publishers/me/webhooks/${w.id}/deliveries`).expect(200)).body.items[0];
      expect(dl).toMatchObject({ status: 'delivered', attempts: 2 });
      // The signature checks out with the secret.
      const sig = String(got[1]!.headers['joyloop-signature']);
      const [, t, v1] = /^t=(\d+), v1=([0-9a-f]{64})$/.exec(sig)!;
      expect(v1).toBe(signWebhook(w.secret, t!, got[1]!.body));
      expect(JSON.parse(got[1]!.body).event).toBe('test');

      // A game the partner offers is hidden by staff: game.removed goes out.
      await request(app).patch('/api/v1/admin/games/glowworm').set(H).set(auth(admin)).send({ status: 'hidden', reason: 'partner webhook test' }).expect(200);
      await dispatchWebhooks(pool);
      const removed = got.map((g) => JSON.parse(g.body)).find((b) => b.event === 'game.removed');
      expect(removed?.game.slug).toBe('glowworm');
      await request(app).patch('/api/v1/admin/games/glowworm').set(H).set(auth(admin)).send({ status: 'published', reason: 'restore after test' }).expect(200);
    } finally { srv.close(); }
  });

  it('address checks', async () => {
    expect(normaliseOrigin('https://Games.Example.com')).toBe('https://games.example.com');
    expect(normaliseOrigin('https://1.2.3.4')).toBeNull();
    expect(normaliseOrigin('https://example.com/x')).toBeNull();
    expect(normaliseOrigin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    for (const ip of ['10.1.1.1', '172.20.0.1', '192.168.1.1', '169.254.169.254', '127.0.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.64.0.1']) expect(privateAddress(ip)).toBe(true);
    for (const ip of ['8.8.8.8', '2606:4700::1111']) expect(privateAddress(ip)).toBe(false);
    expect((await webhookTarget('https://user:pw@example.com/')).ok).toBe(false);
    expect((await webhookTarget('https://example.com:8443/')).ok).toBe(false);
  });
});
