import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { DEFAULT_ECONOMY } from '../src/services/economy';

let pool: pg.Pool;
let app: Express;
let adminTok: string;
let admin2Tok: string;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(tok)).send(b) });
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const setFlag = (key: string, on: boolean) => pool.query('UPDATE feature_flags SET enabled=$2 WHERE key=$1', [key, on]);
const grant = (username: string, amount: number) => as(adminTok).post('/admin/coins/grant', { username, amount, reason: 'test coins' }).expect(201);
const wallet = async (tok: string) => (await as(tok).get('/me/wallet').expect(200)).body;
const buy = (tok: string, item: string, extra: object = {}, key = randomUUID()) => as(tok).post(`/shop/${item}/buy`, { payWith: 'coins', idempotencyKey: key, ...extra });
async function befriend(a: string, b: string) { await pool.query('INSERT INTO friendships(user_id,friend_id) VALUES ($1,$2),($2,$1) ON CONFLICT DO NOTHING', [a, b]); }
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  ({ pool, app } = await setup());
  const hash = await hashPassword('staff password 123');
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','ecoadmin@example.com','ecoadmin','Eco Admin',$1,'admin'), ('player','ecoadmin2@example.com','ecoadmin2','Eco Admin 2',$1,'admin')`, [hash]);
  adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'ecoadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
  admin2Tok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'ecoadmin2@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.end(); });

describe('GAM-009: virtual coins (non-cash, earned only)', () => {
  it('quests pay coins only while coins are on, within a daily cap, once per quest; coins can never be bought', async () => {
    const p = await player('coinearner');
    const runs = async () => {
      for (const slug of ['glowworm', 'sprint-sums', 'pair-bloom', 'reflex-lab', 'prism-breaker']) for (let i = 0; i < 8; i++)
        await pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity) SELECT $1, id, 'ranked', 1, 'finished', now(), 10, 60000, 'verified' FROM games WHERE slug=$2`, [p.id, slug]);
    };
    await runs();
    const quests = (await as(p.token).get('/me/quests').expect(200)).body.quests.filter((q: { complete: boolean }) => q.complete);
    expect(quests.length).toBeGreaterThanOrEqual(2);
    // Off: the first claim pays XP and no coins.
    const c0 = (await as(p.token).post(`/me/quests/${quests[0].id}/claim`).expect(200)).body;
    expect(c0).toMatchObject({ coinsAwarded: 0 });
    expect(c0.xpAwarded).toBeGreaterThan(0);
    await setFlag('coins', true);
    let total = 0;
    for (const q of quests.slice(1)) {
      const c = (await as(p.token).post(`/me/quests/${q.id}/claim`).expect(200)).body;
      total += c.coinsAwarded;
      expect((await as(p.token).post(`/me/quests/${q.id}/claim`).expect(200)).body.coinsAwarded).toBe(0);
    }
    expect(total).toBe(Math.min((quests.length - 1) * DEFAULT_ECONOMY.coinsPerQuest, DEFAULT_ECONOMY.dailyEarnCap));
    const w = await wallet(p.token);
    expect(w.coins).toEqual({ earned: total, purchased: 0, total });
    expect(w.note).toMatch(/no cash value/);
    expect((await as(p.token).post('/me/coins/purchase', { amount: 100 }).expect(403)).body.error.code).toBe('not_available');
    const g = await guest(app);
    expect((await as(g.token).get('/me/wallet').expect(200)).body.coins.total).toBe(0);
  });
});

describe('MON-005/MON-006: item shop and consumables', () => {
  it('is off by default; coin purchases are atomic and idempotent; items show exactly what you get', async () => {
    await request(app).get('/api/v1/shop').expect(404);
    await setFlag('item-shop', true);
    const shop = (await request(app).get('/api/v1/shop').expect(200)).body;
    expect(shop.items.map((i: { id: string }) => i.id).sort()).toEqual(['shop-frame-meadow', 'shop-streak-shield', 'shop-title-collector']);
    expect(shop.items.find((i: { id: string }) => i.id === 'shop-streak-shield').contents).toBe('1 × Streak shield');
    const p = await player('shopper');
    await buy(p.token, 'shop-frame-meadow').expect(400); // no coins
    await grant('shopper', 200);
    const key = randomUUID();
    const first = (await buy(p.token, 'shop-frame-meadow', {}, key).expect(201)).body;
    expect(first.coins).toEqual({ earned: 50, purchased: 0, total: 50 });
    const again = (await buy(p.token, 'shop-frame-meadow', {}, key).expect(200)).body;
    expect(again).toMatchObject({ purchaseId: first.purchaseId, repeat: true });
    expect((await wallet(p.token)).coins.total).toBe(50); // charged once
    await buy(p.token, 'shop-frame-meadow').expect(409); // already owned
    const inv = (await as(p.token).get('/me/cosmetics').expect(200)).body.items.find((i: { id: string }) => i.id === 'frame-meadow');
    expect(inv.owned).toBe(true);
    expect((await pool.query("SELECT origin FROM user_items WHERE user_id=$1 AND item_id='frame-meadow'", [p.id])).rows[0].origin).toBe('coins');
    await as(p.token).put('/me/cosmetics', { frame: 'frame-meadow' }).expect(200);
    // Concurrent buys with different keys can't overspend.
    await grant('shopper', 30); // 80 coins: room for two shields, not three
    const results = await Promise.all([1, 2, 3].map(() => buy(p.token, 'shop-streak-shield')));
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect((await wallet(p.token)).coins.total).toBe(0);
    expect((await wallet(p.token)).consumables).toEqual([{ consumable: 'streak-shield', origin: 'coins', quantity: 2 }]);
    const g = await guest(app);
    await buy(g.token, 'shop-streak-shield').expect(401);
  });

  it('a streak shield covers one missed day, once per day and per key, and keeps the streak going', async () => {
    const p = await player('shielder');
    await grant('shielder', 100);
    await buy(p.token, 'shop-streak-shield').expect(201);
    const at = (offset: number) => pool.query(`INSERT INTO game_sessions(user_id,game_id,mode,seed,status,finished_at,score,duration_ms,integrity) SELECT $1, id, 'ranked', 1, 'finished', $2, 10, 60000, 'verified' FROM games WHERE slug='glowworm'`, [p.id, `${day(offset)}T12:00:00Z`]);
    // Played today, and 3 and 4 days ago; missed 1 and 2 days ago. The weekly grace covers one, the shield the other.
    for (const o of [0, -3, -4]) await at(o);
    const before = (await as(p.token).get('/me/streak').expect(200)).body.current;
    expect(before).toBe(1);
    await as(p.token).post('/me/consumables/streak-shield/use', { day: day(0), idempotencyKey: randomUUID() }).expect(400); // not today
    await as(p.token).post('/me/consumables/streak-shield/use', { day: day(-3), idempotencyKey: randomUUID() }).expect(400); // played that day
    await as(p.token).post('/me/consumables/streak-shield/use', { day: day(-9), idempotencyKey: randomUUID() }).expect(400); // too old
    const key = randomUUID();
    expect((await as(p.token).post('/me/consumables/streak-shield/use', { day: day(-1), idempotencyKey: key }).expect(200)).body).toEqual({ used: true, day: day(-1) });
    expect((await as(p.token).post('/me/consumables/streak-shield/use', { day: day(-1), idempotencyKey: key }).expect(200)).body).toMatchObject({ used: false, repeat: true });
    expect((await wallet(p.token)).consumables).toEqual([]); // used once, not twice
    await as(p.token).post('/me/consumables/streak-shield/use', { day: day(-2), idempotencyKey: randomUUID() }).expect(400); // none left
    expect((await as(p.token).get('/me/streak').expect(200)).body.current).toBe(3);
  });
});

describe('GAM-012: gifting', () => {
  it('only with gifting on, to friends, with earned coins, never to children, within a daily limit', async () => {
    const a = await player('giver');
    const b = await player('getter');
    const kid = await player('younggetter', new Date().getUTCFullYear() - 14);
    await grant('giver', 500);
    await buy(a.token, 'shop-title-collector', { giftTo: 'getter' }).expect(404); // gifting off
    await setFlag('gifting', true);
    await buy(a.token, 'shop-title-collector', { giftTo: 'getter' }).expect(403); // not friends
    await befriend(a.id, b.id);
    await befriend(a.id, kid.id);
    await buy(a.token, 'shop-title-collector', { giftTo: 'younggetter' }).expect(403);
    await buy(a.token, 'shop-title-collector', { giftTo: 'getter', payWith: 'money' }).expect(400);
    await buy(a.token, 'shop-title-collector', { giftTo: 'getter' }).expect(201);
    await buy(a.token, 'shop-title-collector', { giftTo: 'getter' }).expect(409); // they have it
    expect((await pool.query("SELECT origin FROM user_items WHERE user_id=$1 AND item_id='title-collector'", [b.id])).rows[0].origin).toBe('gift');
    expect((await as(b.token).get('/me/notifications').expect(200)).body.items.some((n: { kind: string; title: string }) => n.kind === 'gift' && n.title.includes('Collector title'))).toBe(true);
    await buy(a.token, 'shop-streak-shield', { giftTo: 'getter' }).expect(201);
    await buy(a.token, 'shop-streak-shield', { giftTo: 'getter' }).expect(201);
    expect((await buy(a.token, 'shop-streak-shield', { giftTo: 'getter' }).expect(429)).body.error.message).toContain('3 gifts a day');
    expect((await as(b.token).get('/me/gifts').expect(200)).body.items).toHaveLength(3);
    expect((await wallet(b.token)).consumables).toEqual([{ consumable: 'streak-shield', origin: 'gift', quantity: 2 }]);
    await setFlag('gifting', false);
  });
});

describe('MON-005: buying items with money (test provider) and refunds', () => {
  it('adults only; the item arrives once after the test checkout; a full refund takes it back', async () => {
    await as(adminTok).put('/admin/shop/shop-frame-meadow', { active: true, priceCoins: 150, priceMinor: 4900 }).expect(400);
    await as(adminTok).put('/admin/shop/shop-frame-meadow', { active: true, priceCoins: 150, priceMinor: 4900, reason: 'test price' }).expect(204);
    const p = await player('moneybuyer');
    const teen = await player('teenmoney', new Date().getUTCFullYear() - 17);
    await as(p.token).post('/shop/shop-frame-meadow/buy', { payWith: 'money', idempotencyKey: randomUUID() }).expect(400); // payments switched off
    await setFlag('subscriptions', true);
    await as(teen.token).post('/shop/shop-frame-meadow/buy', { payWith: 'money', idempotencyKey: randomUUID() }).expect(403);
    const o = (await as(p.token).post('/shop/shop-frame-meadow/buy', { payWith: 'money', idempotencyKey: randomUUID() }).expect(201)).body;
    expect(o).toMatchObject({ status: 'pending', testMode: true, checkoutUrl: expect.stringMatching(/^\/checkout\/test\/test_ord_/) });
    const ref = o.checkoutUrl.split('/').pop();
    expect((await as(p.token).get(`/payments/test/checkout/${ref}`).expect(200)).body).toMatchObject({ plan: 'Meadow frame', priceMinor: 4900 });
    expect((await as(p.token).post(`/payments/test/checkout/${ref}`, { outcome: 'pay' }).expect(200)).body).toEqual({ outcome: 'paid' });
    await as(p.token).post(`/payments/test/checkout/${ref}`, { outcome: 'pay' }).expect(409);
    expect((await pool.query("SELECT origin FROM user_items WHERE user_id=$1 AND item_id='frame-meadow'", [p.id])).rows[0].origin).toBe('money');
    const pay = (await as(p.token).get('/me/subscription').expect(200)).body.payments[0];
    expect(pay).toMatchObject({ description: 'Meadow frame', amountMinor: 4900, status: 'succeeded', testMode: true });
    expect((await as(p.token).get(`/me/payments/${pay.id}/receipt`).expect(200)).body.text).toContain('Date: ');
    await as(p.token).put('/me/cosmetics', { frame: 'frame-meadow' }).expect(200);
    await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { reason: 'bought by mistake' }).expect(200);
    expect((await pool.query("SELECT count(*)::int AS n FROM user_items WHERE user_id=$1 AND item_id='frame-meadow'", [p.id])).rows[0].n).toBe(0);
    expect((await as(p.token).get('/me/cosmetics').expect(200)).body.equipped.frame).toBeNull();
    // A declined checkout delivers nothing.
    const o2 = (await as(p.token).post('/shop/shop-frame-meadow/buy', { payWith: 'money', idempotencyKey: randomUUID() }).expect(201)).body;
    expect((await as(p.token).post(`/payments/test/checkout/${o2.checkoutUrl.split('/').pop()}`, { outcome: 'decline' }).expect(200)).body).toEqual({ outcome: 'order failed' });
    expect((await pool.query("SELECT count(*)::int AS n FROM user_items WHERE user_id=$1 AND item_id='frame-meadow'", [p.id])).rows[0].n).toBe(0);
    await setFlag('subscriptions', false);
  });

  it('admin economy view and audited rules', async () => {
    const v = (await as(adminTok).get('/admin/economy').expect(200)).body;
    expect(v.flags).toMatchObject({ coins: true, 'item-shop': true });
    expect(v.coins.issued).toBeGreaterThan(0);
    expect(v.items.find((i: { id: string }) => i.id === 'shop-streak-shield').gifted).toBe(2);
    await as(adminTok).put('/admin/economy/rules', { ...DEFAULT_ECONOMY, coinsPerQuest: 5 }).expect(400);
    await as(adminTok).put('/admin/economy/rules', { ...DEFAULT_ECONOMY, coinsPerQuest: 5, reason: 'slower coins' }).expect(200);
    expect((await as(adminTok).get('/admin/economy').expect(200)).body.rules.coinsPerQuest).toBe(5);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('economy.rules','coins.grant','shop.item')")).rows[0].n).toBeGreaterThanOrEqual(5);
    const p = await player('notadmin');
    await as(p.token).get('/admin/economy').expect(403);
  });
});

describe('TRN-007: brand-sponsored events', () => {
  it('a sponsor needs a signed contract covering the dates and a second admin’s approval before the event can be published', async () => {
    const starts = new Date(Date.now() + 86_400_000).toISOString();
    const ends = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const ev = { slug: 'sponsored-sprint', title: 'Sponsored sprint', description: 'A friendly sprint.', kind: 'festival', game: 'sprint-sums', startsAt: starts, endsAt: ends, published: true, config: {}, rewardItem: null, reason: 'new event' };
    await as(adminTok).post('/admin/events', ev).expect(201);
    const c = (await as(adminTok).post('/admin/contracts', { counterparty: 'Example Brand', kind: 'sponsor', status: 'awaiting-owner', startsAt: day(0), endsAt: day(3), reason: 'sponsor terms' }).expect(201)).body.id;
    const other = (await as(adminTok).post('/admin/contracts', { counterparty: 'A provider', kind: 'game-provider', status: 'signed', reason: 'provider' }).expect(201)).body.id;
    await as(adminTok).put('/admin/events/sponsored-sprint/sponsor', { sponsorName: 'Example Brand', contractId: other, reason: 'wrong kind' }).expect(400);
    expect((await as(adminTok).put('/admin/events/sponsored-sprint/sponsor', { sponsorName: 'Example Brand', contractId: c, reason: 'brand deal' }).expect(200)).body.published).toBe(false);
    await as(adminTok).put('/admin/events/sponsored-sprint', ev).expect(409); // not approved
    await as(adminTok).post('/admin/events/sponsored-sprint/sponsor/approve', { reason: 'self' }).expect(403);
    await as(admin2Tok).post('/admin/events/sponsored-sprint/sponsor/approve', { reason: 'checked' }).expect(409); // unsigned
    await as(adminTok).patch(`/admin/contracts/${c}`, { status: 'signed', reason: 'owner signed' }).expect(204);
    await as(admin2Tok).post('/admin/events/sponsored-sprint/sponsor/approve', { reason: 'checked' }).expect(409); // contract ends before the event
    await as(adminTok).patch(`/admin/contracts/${c}`, { endsAt: day(10), reason: 'extended' }).expect(204);
    await as(admin2Tok).post('/admin/events/sponsored-sprint/sponsor/approve', { reason: 'contract checked' }).expect(200);
    await as(adminTok).put('/admin/events/sponsored-sprint', ev).expect(200);
    const pub = (await request(app).get('/api/v1/live-events/sponsored-sprint').expect(200)).body;
    expect(JSON.stringify(pub)).toContain('Sponsored by Example Brand');
    // Changing the sponsor takes it offline again.
    await as(adminTok).put('/admin/events/sponsored-sprint/sponsor', { sponsorName: 'Other Brand', contractId: c, reason: 'swap' }).expect(200);
    await request(app).get('/api/v1/live-events/sponsored-sprint').expect(404);
    await setFlag('coins', false);
    await setFlag('item-shop', false);
  });
});
