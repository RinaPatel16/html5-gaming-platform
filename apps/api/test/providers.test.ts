import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { syncProvider } from '../src/providers/sync';
import { enforceLicenceExpiry, qualityReport, runHealthChecks, type Probe } from '../src/providers/ops';
import type { ProviderAdapter } from '../src/providers/types';

let pool: pg.Pool;
let app: Express;
let adminTok: string;
let editorTok: string;
const H = { 'x-h5-client': 'web' };

/** A non-fixture adapter whose pages the test controls (stands in for a licensed provider). */
class TestAdapter implements ProviderAdapter {
  readonly id = 'test-provider';
  readonly name = 'Test provider';
  readonly isFixture = false;
  constructor(public pages: unknown[][]) {}
  async listCatalogue(cursor?: string) { const i = cursor ? Number(cursor) : 0; return { games: this.pages[i] ?? [], nextCursor: i + 1 < this.pages.length ? String(i + 1) : undefined }; }
  async healthCheck() { return { ok: true }; }
}
const game = (id: string, over: Record<string, unknown> = {}) => ({ providerGameId: id, title: `Partner Game ${id}`, developer: 'Partner Studio', launchUrl: `https://partner.example/${id}/`, thumbnailUrl: `https://partner.example/${id}.png`, categories: ['puzzle'], ...over });

async function staff(name: string, role: 'admin' | 'editor') {
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player',$1,$2,$5,$3,$4)`, [`${name}@example.com`, name, await hashPassword('staff password 123'), role, name]);
  return (await request(app).post('/api/v1/auth/login').set(H).send({ email: `${name}@example.com`, password: 'staff password 123' }).expect(200)).body.token as string;
}
const A = () => ({
  get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(adminTok)),
  post: (p: string, b: object) => request(app).post(`/api/v1${p}`).set(H).set(auth(adminTok)).send(b),
  patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(adminTok)).send(b),
  put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(adminTok)).send(b),
});
const licence = (over: Record<string, unknown> = {}) => ({ title: 'Partner catalogue licence', owner: 'Partner Studio', source: 'provider', commercialUse: true, redistribution: false, modification: false, adsAllowed: true, offlineCache: false, provenance: 'Test agreement', reason: 'record licence', ...over });

beforeAll(async () => {
  ({ pool, app } = await setup());
  adminTok = await staff('provadmin', 'admin');
  editorTok = await staff('proveditor', 'editor');
  await pool.query("UPDATE feature_flags SET enabled=true WHERE key='provider-catalogue'");
});
afterAll(async () => { await pool.end(); });

describe('PRV-003: sync runs, duplicate fingerprints and metadata versions', () => {
  it('records every run, stores a version only when metadata changes, and lists what changed', async () => {
    const a = new TestAdapter([[game('p1'), game('p2', { title: 'Glowworm!' })]]);
    const r1 = await syncProvider(pool, a, { trigger: 'scheduled' });
    expect(r1).toMatchObject({ fetched: 2, created: 1, duplicates: [{ providerGameId: 'p2', matches: 'glowworm' }] });
    const r2 = await syncProvider(pool, a);
    expect(r2).toMatchObject({ created: 0, updated: 0, unchanged: 1 });
    a.pages = [[game('p1', { shortDescription: 'Now with a description.', categories: ['puzzle', 'brain'] })]];
    const r3 = await syncProvider(pool, a);
    expect(r3).toMatchObject({ updated: 1, unchanged: 0 });
    const v = await A().get('/admin/games/test-provider-p1/versions').expect(200);
    expect(v.body.items.map((x: { version: number }) => x.version)).toEqual([2, 1]);
    expect(v.body.items[0].changed.sort()).toEqual(['categories', 'shortDescription']);
    const runs = await pool.query("SELECT trigger, created, updated, unchanged, finished_at IS NOT NULL AS done FROM provider_sync_runs WHERE provider_id='test-provider' ORDER BY started_at");
    expect(runs.rows).toEqual([
      { trigger: 'scheduled', created: 1, updated: 0, unchanged: 0, done: true },
      { trigger: 'manual', created: 0, updated: 0, unchanged: 1, done: true },
      { trigger: 'manual', created: 0, updated: 1, unchanged: 0, done: true },
    ]);
    // A failing feed is recorded with its error.
    const broken: ProviderAdapter = { ...a, id: 'test-provider', name: 'x', isFixture: false, listCatalogue: async () => { throw new Error('feed timed out'); }, healthCheck: async () => ({ ok: false }) };
    await expect(syncProvider(pool, broken)).rejects.toThrow('feed timed out');
    expect((await pool.query("SELECT error FROM provider_sync_runs WHERE provider_id='test-provider' ORDER BY started_at DESC LIMIT 1")).rows[0].error).toBe('feed timed out');
  });

  it('manual sync from the admin API is admin-only, audited and refused while the flag is off', async () => {
    await request(app).post('/api/v1/admin/providers/dev-fixture/sync').set(H).set(auth(editorTok)).send({ reason: 'try' }).expect(403);
    await A().post('/admin/providers/dev-fixture/sync', {}).expect(400);
    await A().post('/admin/providers/nope/sync', { reason: 'x1' }).expect(404);
    const r = await A().post('/admin/providers/dev-fixture/sync', { reason: 'first import' }).expect(200);
    expect(r.body).toMatchObject({ provider: 'dev-fixture', created: 2 });
    const list = await A().get('/admin/providers').expect(200);
    expect(list.body).toMatchObject({ enabled: true, items: [{ id: 'dev-fixture', fixture: true, lastRun: { created: 2, invalid: 1 } }] });
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action='provider.sync' AND target='provider:dev-fixture'")).rowCount).toBe(1);
    await pool.query("UPDATE feature_flags SET enabled=false WHERE key='provider-catalogue'");
    await A().post('/admin/providers/dev-fixture/sync', { reason: 'again' }).expect(409);
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='provider-catalogue'");
  });
});

describe('PRV-005/LIC-002/PRV-007: licences, territories, expiry and provider ads', () => {
  let lic: string;
  it('licences are validated and audited; games need a valid licence to publish; territory rules filter the catalogue and play', async () => {
    await A().post('/admin/licences', licence({ territories: ['WORLD', 'IN'] })).expect(400);
    await A().post('/admin/licences', licence({ territories: ['india'] })).expect(400);
    await A().post('/admin/licences', licence({ startsAt: '2027-02-01', expiresAt: '2027-01-01' })).expect(400);
    await request(app).post('/api/v1/admin/licences').set(H).set(auth(editorTok)).send(licence()).expect(403);
    const made = await A().post('/admin/licences', licence({ territories: ['IN', 'GB'], blockedTerritories: [] })).expect(201);
    lic = made.body.id;
    expect(made.body).toMatchObject({ state: 'active', territories: ['IN', 'GB'] });
    await A().patch('/admin/games/test-provider-p1', { status: 'published', reason: 'go live' }).expect(409); // no licence yet
    await A().put('/admin/games/test-provider-p1/licence', { licenceId: lic, reason: 'attach' }).expect(204);
    await A().patch('/admin/games/test-provider-p1', { status: 'published', reason: 'go live' }).expect(200);

    // Unknown territory sees WORLD licences only, so not this game.
    await request(app).get('/api/v1/games/test-provider-p1').expect(404);
    const anon = await request(app).get('/api/v1/games?limit=50').expect(200);
    expect(anon.body.items.map((g: { slug: string }) => g.slug)).not.toContain('test-provider-p1');
    // A player in India sees it and can start it; a player in the US cannot.
    const inP = await guest(app); await pool.query("UPDATE users SET country='IN' WHERE id=$1", [inP.id]);
    const usP = await guest(app); await pool.query("UPDATE users SET country='US' WHERE id=$1", [usP.id]);
    expect((await request(app).get('/api/v1/games/test-provider-p1').set(auth(inP.token)).expect(200)).body).toMatchObject({ slug: 'test-provider-p1' });
    await request(app).get('/api/v1/games/test-provider-p1').set(auth(usP.token)).expect(404);
    await request(app).post('/api/v1/game-sessions').set(H).set(auth(usP.token)).send({ gameSlug: 'test-provider-p1' }).expect(404);
    const sugg = await request(app).get('/api/v1/search/suggest?q=Partner').set(auth(usP.token)).expect(200);
    expect(sugg.body.games).toEqual([]);
    // Blocking a territory takes effect immediately and is audited.
    await A().patch(`/admin/licences/${lic}`, { blockedTerritories: ['IN'], reason: 'rights carve-out' }).expect(200);
    await request(app).get('/api/v1/games/test-provider-p1').set(auth(inP.token)).expect(404);
    await A().patch(`/admin/licences/${lic}`, { blockedTerritories: [], territories: ['WORLD'], reason: 'worldwide now' }).expect(200);
    const card = (await request(app).get('/api/v1/games/test-provider-p1').expect(200)).body;
    expect(card.providerAds).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='licence.update'")).rows[0].n).toBe(2);
  });

  it('PRV-007: games whose provider shows its own ads are labelled', async () => {
    await syncProvider(pool, new TestAdapter([[game('p1', { shortDescription: 'Now with a description.', categories: ['puzzle', 'brain'], providerAds: true })]]));
    const g = (await request(app).get('/api/v1/games/test-provider-p1').expect(200)).body;
    expect(g).toMatchObject({ providerAds: true, badges: expect.arrayContaining(['provider-ads']) });
  });

  it('an expired licence quarantines the game automatically and blocks re-publishing until renewed', async () => {
    await A().patch(`/admin/licences/${lic}`, { expiresAt: '2020-01-01', reason: 'contract ended' }).expect(200);
    const g = (await pool.query("SELECT status, quarantine_reason, status_before_quarantine FROM games WHERE slug='test-provider-p1'")).rows[0];
    expect(g).toMatchObject({ status: 'quarantined', quarantine_reason: 'Licence expired on 2020-01-01', status_before_quarantine: 'published' });
    await request(app).get('/api/v1/games/test-provider-p1').expect(404);
    expect(await enforceLicenceExpiry(pool)).toEqual([]); // idempotent
    await A().post('/admin/games/test-provider-p1/restore', { reason: 'try' }).expect(409);
    await A().patch('/admin/games/test-provider-p1', { status: 'published', reason: 'try again' }).expect(409);
    expect((await A().get('/admin/licences?state=expired').expect(200)).body.items[0]).toMatchObject({ id: lic, state: 'expired', games: ['test-provider-p1'] });
    await A().patch(`/admin/licences/${lic}`, { expiresAt: null, reason: 'renewed' }).expect(200);
    expect((await A().post('/admin/games/test-provider-p1/restore', { reason: 'licence renewed' }).expect(200)).body).toEqual({ slug: 'test-provider-p1', status: 'published' });
    await request(app).get('/api/v1/games/test-provider-p1').expect(200);
  });
});

describe('PRV-004/PRV-006: health checks, automatic quarantine and quality reports', () => {
  it('two failed launch checks in a row quarantine a game; a broken thumbnail is reported but does not hide it', async () => {
    const status: Record<string, number> = {};
    const probe: Probe = async (url) => { const s = status[url] ?? 200; return { ok: s < 400, status: s }; };
    status['https://partner.example/p1.png'] = 404;
    let r = await runHealthChecks(pool, probe, { providerId: 'test-provider' });
    expect(r).toMatchObject({ checked: 1, launchFailures: 0, thumbFailures: 1, quarantined: [] });
    status['https://partner.example/p1/'] = 503;
    r = await runHealthChecks(pool, probe, { providerId: 'test-provider' });
    expect(r.quarantined).toEqual([]); // one failure is not enough
    r = await runHealthChecks(pool, probe, { providerId: 'test-provider' });
    expect(r.quarantined).toEqual(['test-provider-p1']);
    expect((await pool.query("SELECT status, quarantine_reason FROM games WHERE slug='test-provider-p1'")).rows[0]).toMatchObject({ status: 'quarantined', quarantine_reason: expect.stringMatching(/failed 2 health checks.*503/) });
    expect((await pool.query("SELECT actor_id FROM audit_logs WHERE action='game.quarantine' AND details->>'automatic'='true' ORDER BY created_at DESC LIMIT 1")).rows[0].actor_id).toBeNull();
    // Quarantined games are not re-checked, and coming back is a person's decision.
    expect((await runHealthChecks(pool, probe, { providerId: 'test-provider' })).checked).toBe(0);
    const rep = await A().get('/admin/providers/test-provider/report').expect(200);
    expect(rep.body).toMatchObject({ provider: 'test-provider', byStatus: { quarantined: 1 }, issues: { launchBroken: 1, thumbBroken: 1, providerAds: 1, noLicence: 0 } });
    expect(rep.body.recentRuns.length).toBeGreaterThan(0);
    await request(app).get('/api/v1/admin/providers/test-provider/report').set(auth(editorTok)).expect(403);
    const direct = await qualityReport(pool, 'dev-fixture');
    expect(direct.issues.noLicence).toBe(2);
    expect(direct.issues.noDescription).toBe(2);
  });
});
