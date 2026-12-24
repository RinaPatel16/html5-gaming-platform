import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { DEFAULT_AD_RULES, purgeAdViews } from '../src/routes/ads';

let pool: pg.Pool;
let app: Express;
let adminTok: string;
const H = { 'x-h5-client': 'web' };
const UA = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0' };

async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const decide = (placement: string, tok?: string, extra = '') => {
  const r = request(app).get(`/api/v1/ads/decision?placement=${placement}${extra}`).set(UA);
  return tok ? r.set(auth(tok)) : r;
};
const event = (viewId: string, type: string, tok?: string, ua = UA) => {
  const r = request(app).post('/api/v1/ads/events').set(H).set(ua).send({ viewId, type });
  return tok ? r.set(auth(tok)) : r;
};
const consent = (tok: string, ads: boolean) => request(app).put('/api/v1/me/consent').set(H).set(auth(tok)).send({ analytics: false, marketing: false, ads }).expect(200);
const ageImpression = (viewId: string, seconds: number) => pool.query(`UPDATE ad_views SET impression_at = now() - ($2 || ' seconds')::interval WHERE id=$1`, [viewId, String(seconds)]);

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','adsadmin@example.com','adsadmin','Ads Admin',$1,'admin')`, [await hashPassword('staff password 123')]);
  adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'adsadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.end(); });

describe('MON-001/MON-002: ads framework', () => {
  it('serves nothing while the ads flag is off (the default)', async () => {
    expect((await decide('banner').expect(200)).body).toEqual({ ad: null, reason: 'off' });
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='ads'");
  });

  it('serves labelled house ads in four formats; guests only get all-ages creatives; rewarded needs an account', async () => {
    for (const f of ['banner', 'native', 'interstitial']) {
      const r = (await decide(f).expect(200)).body;
      expect(r.ad).toMatchObject({ format: f, label: 'Ad', link: expect.stringMatching(/^\//) });
    }
    expect((await decide('rewarded').expect(200)).body).toEqual({ ad: null, reason: 'sign-in' });
    await pool.query("UPDATE ad_creatives SET audience='16+' WHERE format='banner'");
    expect((await decide('banner').expect(200)).body.reason).toBe('none'); // guest age unknown
    const adult = await player('adultviewer');
    expect((await decide('banner', adult.token).expect(200)).body.ad).not.toBeNull();
    await pool.query("UPDATE ad_creatives SET audience='all' WHERE format='banner'");
    await decide('popup').expect(400);
  });

  it('never shows ads to under-16s, child profiles, ad-free players, on publisher-ad games or where the licence forbids ads', async () => {
    const teen = await player('teenviewer', new Date().getUTCFullYear() - 14);
    expect((await decide('banner', teen.token).expect(200)).body).toEqual({ ad: null, reason: 'age' });
    const kid = await guest(app);
    const parent = await player('adsparent');
    await pool.query('UPDATE users SET managed_by=$2 WHERE id=$1', [kid.id, parent.id]);
    expect((await decide('banner', kid.token).expect(200)).body.reason).toBe('age');
    const premium = await player('adfreeviewer');
    await pool.query("INSERT INTO entitlements(user_id, benefit, source) VALUES ($1,'ad-free','test')", [premium.id]);
    expect((await decide('interstitial', premium.token).expect(200)).body.reason).toBe('ad-free');
    expect((await request(app).get('/api/v1/me/ads').set(auth(premium.token)).expect(200)).body).toMatchObject({ shown: false, reason: 'ad-free' });
    await pool.query("UPDATE games SET provider_ads=true WHERE slug='pop-drift'");
    expect((await decide('banner', undefined, '&game=pop-drift').expect(200)).body.reason).toBe('provider-ads');
    await pool.query("UPDATE games SET provider_ads=false WHERE slug='pop-drift'");
    await pool.query("UPDATE licences SET ads_allowed=false WHERE id=(SELECT licence_id FROM games WHERE slug='word-weave')");
    expect((await decide('banner', undefined, '&game=word-weave').expect(200)).body.reason).toBe('licence');
    expect((await decide('banner', undefined, '&game=glowworm').expect(200)).body.ad).not.toBeNull();
  });

  it('links views to an account only with ad consent; caps apply to consented players; withdrawing consent unlinks', async () => {
    const p = await player('capviewer');
    const v0 = (await decide('banner', p.token).expect(200)).body.ad.viewId;
    expect((await pool.query('SELECT user_id FROM ad_views WHERE id=$1', [v0])).rows[0].user_id).toBeNull();
    await consent(p.token, true);
    for (let i = 0; i < DEFAULT_AD_RULES.bannerPerHour; i++) {
      const v = (await decide('banner', p.token).expect(200)).body.ad.viewId;
      expect((await event(v, 'impression', p.token).expect(200)).body.counted).toBe(true);
    }
    expect((await decide('banner', p.token).expect(200)).body).toEqual({ ad: null, reason: 'cap' });
    const i1 = (await decide('interstitial', p.token).expect(200)).body.ad.viewId;
    await event(i1, 'impression', p.token).expect(200);
    expect((await decide('interstitial', p.token).expect(200)).body.reason).toBe('cap'); // minimum gap between interstitials
    expect((await pool.query('SELECT count(*)::int AS n FROM ad_views WHERE user_id=$1', [p.id])).rows[0].n).toBeGreaterThan(0);
    await consent(p.token, false);
    expect((await pool.query('SELECT count(*)::int AS n FROM ad_views WHERE user_id=$1', [p.id])).rows[0].n).toBe(0);
    const exp = await request(app).get('/api/v1/me/export').set(auth(p.token)).expect(200);
    expect(exp.body.consent.at(-1)).toMatchObject({ ads: false });
  });

  it('rewarded ads pay XP only for a completed view, never for clicks, at most 3 a day, once per view', async () => {
    const p = await player('rewardviewer');
    const xp0 = (await pool.query('SELECT xp FROM users WHERE id=$1', [p.id])).rows[0].xp;
    const v = (await decide('rewarded', p.token).expect(200)).body.ad;
    expect(v).toMatchObject({ durationS: DEFAULT_AD_RULES.minViewSeconds, reward: { xp: DEFAULT_AD_RULES.rewardedXp } });
    await event(v.viewId, 'complete', p.token).expect(200).then((r) => expect(r.body).toMatchObject({ counted: false, reason: 'complete without impression' }));
    const v2 = (await decide('rewarded', p.token).expect(200)).body.ad;
    await event(v2.viewId, 'impression', p.token).expect(200);
    await ageImpression(v2.viewId, 2);
    await event(v2.viewId, 'click', p.token).expect(200);
    expect((await pool.query('SELECT xp FROM users WHERE id=$1', [p.id])).rows[0].xp).toBe(xp0); // clicking earns nothing
    await event(v2.viewId, 'complete', p.token).expect(409); // watched 2 s only
    await ageImpression(v2.viewId, DEFAULT_AD_RULES.minViewSeconds + 1);
    expect((await event(v2.viewId, 'complete', p.token).expect(200)).body).toMatchObject({ counted: true, xp: DEFAULT_AD_RULES.rewardedXp });
    expect((await event(v2.viewId, 'complete', p.token).expect(200)).body).toMatchObject({ xp: 0, reason: 'repeat' });
    const other = await player('viewthief');
    await event(v2.viewId, 'complete', other.token).expect(404); // someone else's view
    for (let i = 0; i < 2; i++) {
      const w = (await decide('rewarded', p.token).expect(200)).body.ad;
      await event(w.viewId, 'impression', p.token).expect(200);
      await ageImpression(w.viewId, 20);
      expect((await event(w.viewId, 'complete', p.token).expect(200)).body.xp).toBe(DEFAULT_AD_RULES.rewardedXp);
    }
    expect((await decide('rewarded', p.token).expect(200)).body.reason).toBe('cap');
    expect((await pool.query('SELECT xp FROM users WHERE id=$1', [p.id])).rows[0].xp).toBe(xp0 + 3 * DEFAULT_AD_RULES.rewardedXp);
    expect((await pool.query("SELECT count(*)::int AS n FROM reward_ledger WHERE user_id=$1 AND reason='rewarded-ad'", [p.id])).rows[0].n).toBe(3);
  });
});

describe('MON-007: invalid traffic and reconciliation', () => {
  it('flags bots, click-without-impression, too-fast clicks and bursts; reconciliation compares with network reports', async () => {
    const a = (await decide('banner').expect(200)).body.ad.viewId;
    expect((await event(a, 'impression', undefined, { 'user-agent': 'python-requests/2.31' }).expect(200)).body).toMatchObject({ counted: false, reason: 'automated client' });
    const b = (await decide('banner').expect(200)).body.ad.viewId;
    expect((await event(b, 'click').expect(200)).body.reason).toBe('click without impression');
    const c = (await decide('native').expect(200)).body.ad.viewId;
    await event(c, 'impression').expect(200);
    expect((await event(c, 'click').expect(200)).body.reason).toBe('click too fast');
    const d = (await decide('native').expect(200)).body.ad.viewId;
    await event(d, 'impression').expect(200);
    await ageImpression(d, 3);
    expect((await event(d, 'click').expect(200)).body.counted).toBe(true);
    expect((await event(d, 'click').expect(200)).body.reason).toBe('repeat');
    // Burst: a consented player loading ads faster than a person could.
    const p = await player('burster');
    await consent(p.token, true);
    await request(app).put('/api/v1/admin/ads/rules').set(H).set(auth(adminTok)).send({ ...DEFAULT_AD_RULES, bannerPerHour: 60, nativePerHour: 60, maxImpressionsPerMinute: 3, reason: 'tighten for test' }).expect(200);
    const results = [];
    for (let i = 0; i < 5; i++) { const v = (await decide(i % 2 ? 'native' : 'banner', p.token).expect(200)).body.ad.viewId; results.push((await event(v, 'impression', p.token).expect(200)).body); }
    expect(results.filter((r) => r.reason === 'impression burst').length).toBe(2);
    await request(app).put('/api/v1/admin/ads/rules').set(H).set(auth(adminTok)).send({ ...DEFAULT_AD_RULES, reason: 'restore' }).expect(200);

    const today = new Date().toISOString().slice(0, 10);
    const ours = (await request(app).get(`/api/v1/admin/ads/reconciliation?from=${today}&to=${today}`).set(auth(adminTok)).expect(200)).body;
    const mine = ours.days[0].ours;
    expect(mine.invalid).toBeGreaterThanOrEqual(5);
    expect(ours.invalidReasons.map((r: { reason: string }) => r.reason)).toEqual(expect.arrayContaining(['automated client', 'click without impression', 'click too fast', 'impression burst']));
    await request(app).put(`/api/v1/admin/ads/network-reports/${today}`).set(H).set(auth(adminTok)).send({ network: 'house', impressions: mine.impressions + 10, clicks: mine.clicks, reason: 'daily report' }).expect(204);
    const rec = (await request(app).get(`/api/v1/admin/ads/reconciliation?from=${today}&to=${today}`).set(auth(adminTok)).expect(200)).body.days[0];
    expect(rec.network).toMatchObject({ impressions: mine.impressions + 10 });
    expect(rec.impressionGapPercent).toBeCloseTo((10 / mine.impressions) * 100, 0);
    expect(rec.clickGapPercent).toBe(0);
    const g = await guest(app);
    await request(app).get(`/api/v1/admin/ads/reconciliation?from=${today}&to=${today}`).set(auth(g.token)).expect(401);
  });

  it('admin manages creatives and rules with reasons; old views lose their account link', async () => {
    await request(app).post('/api/v1/admin/ads/creatives').set(H).set(auth(adminTok)).send({ name: 'Outside', format: 'banner', title: 'Elsewhere', link: 'https://example.com', reason: 'try' }).expect(400);
    const c = await request(app).post('/api/v1/admin/ads/creatives').set(H).set(auth(adminTok)).send({ name: 'Season', format: 'banner', title: 'The winter season is on', link: '/season', reason: 'promo' }).expect(201);
    await request(app).patch(`/api/v1/admin/ads/creatives/${c.body.id}`).set(H).set(auth(adminTok)).send({ active: false }).expect(400);
    await request(app).patch(`/api/v1/admin/ads/creatives/${c.body.id}`).set(H).set(auth(adminTok)).send({ active: false, reason: 'pause' }).expect(204);
    const list = (await request(app).get('/api/v1/admin/ads').set(auth(adminTok)).expect(200)).body;
    expect(list).toMatchObject({ enabled: true, rules: DEFAULT_AD_RULES });
    expect(list.creatives.find((x: { id: string }) => x.id === c.body.id).active).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'ads.%'")).rows[0].n).toBeGreaterThanOrEqual(4);
    await pool.query("UPDATE ad_views SET issued_at = now() - interval '31 days' WHERE user_id IS NOT NULL");
    expect(await purgeAdViews(pool)).toBeGreaterThan(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM ad_views WHERE user_id IS NOT NULL AND issued_at < now() - interval \'30 days\'')).rows[0].n).toBe(0);
    await pool.query("UPDATE feature_flags SET enabled=false WHERE key='ads'");
  });
});
