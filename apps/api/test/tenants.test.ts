import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, auth } from './helpers';
import { hashPassword } from '../src/security';
import { contrast } from '../src/routes/tenants';
import { clearTenantCache, tenantOrigins } from '../src/services/tenants';

let pool: pg.Pool; let app: Express; let admin: string;
const H = { 'x-h5-client': 'web' };
beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','siteadm@example.com','siteadm','Site Adm',$1,'admin')", [await hashPassword('staff password 123')]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'siteadm@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.query('DELETE FROM tenants'); clearTenantCache(); await pool.end(); });

describe('I18N-002, CMP-004: white-label sites', () => {
  it('staff create a site with hosts, colours, a game list and a skin; the catalogue is scoped to it', async () => {
    const base = { slug: 'kids-arcade', name: 'Kids Arcade', hosts: ['kids.localhost:3000'], theme: { brand: '#5b2ee6', accent: '#ffc83d', tagline: 'Gentle games' }, skin: { primary: '#ff6a00', accent: '#00a3ff', label: 'Kids' }, gameScope: 'list', games: ['glowworm', 'pair-bloom'], status: 'active' };
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send(base).expect(400); // reason
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, theme: { brand: '#ffee88' }, reason: 'new partner' }).expect(400); // unreadable white text
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, games: [], reason: 'new partner' }).expect(409); // live list needs games
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, reason: 'new partner' }).expect(201);
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, slug: 'copycat', reason: 'dup host' }).expect(409); // host taken
    expect((await pool.query("SELECT details FROM audit_logs WHERE action='tenant.create' AND target='tenant:kids-arcade'")).rows[0].details.reason).toBe('new partner');

    const resolved = (await request(app).get('/api/v1/tenants/resolve?host=kids.localhost:3000').expect(200)).body.tenant;
    expect(resolved).toMatchObject({ slug: 'kids-arcade', name: 'Kids Arcade', skin: { label: 'Kids' }, gameScope: 'list' });
    expect((await request(app).get('/api/v1/tenants/resolve?host=other.example').expect(200)).body.tenant).toBeNull();

    // Scoped catalogue, detail, search and play; the main site is unchanged.
    const scoped = (await request(app).get('/api/v1/games?limit=100').set('x-h5-tenant', 'kids-arcade').expect(200)).body.items.map((g: { slug: string }) => g.slug).sort();
    expect(scoped).toEqual(['glowworm', 'pair-bloom']);
    expect((await request(app).get('/api/v1/games?limit=100').expect(200)).body.items.length).toBeGreaterThan(5);
    await request(app).get('/api/v1/games/prism-breaker').set('x-h5-tenant', 'kids-arcade').expect(404);
    await request(app).get('/api/v1/games/glowworm').set('x-h5-tenant', 'kids-arcade').expect(200);
    await request(app).get('/api/v1/games/prism-breaker').set('x-h5-tenant', 'no-such-site').expect(200); // unknown tenant: main site
    // Browsers on the tenant host may call the API (CORS) once the origin list refreshes.
    expect(await tenantOrigins(pool)).toEqual(expect.arrayContaining(['https://kids.localhost:3000', 'http://kids.localhost:3000']));

    // Pausing takes the site off.
    await request(app).put('/api/v1/admin/tenants/kids-arcade').set(H).set(auth(admin)).send({ ...base, status: 'paused', reason: 'pause' }).expect(200);
    expect((await request(app).get('/api/v1/tenants/resolve?host=kids.localhost:3000').expect(200)).body.tenant).toBeNull();
    await request(app).put('/api/v1/admin/tenants/kids-arcade').set(H).set(auth(admin)).send({ ...base, reason: 'back on' }).expect(200);
  });

  it('contrast check', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#5b2ee6', '#ffffff')).toBeGreaterThan(4.5);
    expect(contrast('#ffee88', '#ffffff')).toBeLessThan(4.5);
  });
});

describe('ADM-013: CMS and SEO pages', () => {
  it('staff write pages per language with a reason; drafts stay hidden; built-in addresses are reserved', async () => {
    const page = { title: 'School holidays', metaDescription: 'Games for the break', body: '## Ideas\n\nTry the daily puzzle.\n\n- One\n- Two', status: 'draft', reason: 'holiday page' };
    await request(app).put('/api/v1/admin/pages/privacy').set(H).set(auth(admin)).send(page).expect(409);
    await request(app).put('/api/v1/admin/pages/holidays').set(H).set(auth(admin)).send({ ...page, reason: '' }).expect(400);
    await request(app).put('/api/v1/admin/pages/holidays').set(H).set(auth(admin)).send(page).expect(200);
    await request(app).get('/api/v1/pages/holidays').expect(404); // draft
    await request(app).put('/api/v1/admin/pages/holidays').set(H).set(auth(admin)).send({ ...page, status: 'published' }).expect(200);
    await request(app).put('/api/v1/admin/pages/holidays').set(H).set(auth(admin)).send({ ...page, locale: 'es', title: 'Vacaciones', status: 'published' }).expect(200);
    expect((await request(app).get('/api/v1/pages/holidays').expect(200)).body.title).toBe('School holidays');
    expect((await request(app).get('/api/v1/pages/holidays?locale=es').expect(200)).body.title).toBe('Vacaciones');
    expect((await request(app).get('/api/v1/pages/holidays?locale=fr').expect(200)).body.locale).toBe('en'); // falls back to English
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='page.save' AND target LIKE 'page:holidays:%'")).rows[0].n).toBe(3);
    await request(app).put('/api/v1/admin/pages/rude').set(H).set(auth(admin)).send({ ...page, body: 'what the fuck' }).expect(400);
    await request(app).delete('/api/v1/admin/pages/holidays').set(H).set(auth(admin)).send({ locale: 'es', reason: 'not needed' }).expect(200);
    expect((await request(app).get('/api/v1/pages/holidays?locale=es').expect(200)).body.locale).toBe('en');
  });
});

describe('CMP-003: school sites', () => {
  it('go live only with a school agreement, never show ads, list all-ages games only and close social and shopping areas', async () => {
    const base = { slug: 'hill-school', name: 'Hill School Games', hosts: ['games.hill-school.localhost:3000'], profile: 'school', gameScope: 'all', status: 'active', reason: 'school asked' };
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send(base).expect(400); // no agreement
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, agreementRef: 'HS-2026-01', ads: true }).expect(400);
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ ...base, agreementRef: 'HS-2026-01' }).expect(201);
    clearTenantCache();
    expect((await request(app).get('/api/v1/tenants/resolve?host=games.hill-school.localhost:3000').expect(200)).body.tenant.profile).toBe('school');
    await pool.query("UPDATE games SET age_rating='12+' WHERE slug='lane-dodge'");
    const T = { 'x-h5-tenant': 'hill-school' };
    try {
      const list = (await request(app).get('/api/v1/games?limit=100').set(T).expect(200)).body.items.map((g: { slug: string }) => g.slug);
      expect(list).not.toContain('lane-dodge');
      expect(list).toContain('glowworm');
      await request(app).get('/api/v1/games/lane-dodge').set(T).expect(404);
      expect((await request(app).get('/api/v1/games?limit=100').expect(200)).body.items.map((g: { slug: string }) => g.slug)).toContain('lane-dodge'); // main site unchanged
      for (const path of ['/forums', '/friends', '/store/products', '/premium', '/rooms', '/shop', '/games/glowworm/reviews']) {
        expect((await request(app).get(`/api/v1${path}`).set(T)).body.error?.code, path).toBe('school_site');
      }
      await request(app).get('/api/v1/forums').expect((r) => expect(r.body.error?.code).not.toBe('school_site'));
      await request(app).get('/api/v1/daily').set(T).expect((r) => expect(r.body.error?.code).not.toBe('school_site'));
    } finally { await pool.query("UPDATE games SET age_rating='all' WHERE slug='lane-dodge'"); }
  });
});
