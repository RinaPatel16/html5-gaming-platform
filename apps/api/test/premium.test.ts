import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { expireSubscriptions, signTestEvent } from '../src/services/payments';

let pool: pg.Pool;
let app: Express;
let adminTok: string;
const H = { 'x-h5-client': 'web' };
const PLAN = { name: 'Premium (monthly)', period: 'month', priceMinor: 9900, currency: 'INR', benefits: ['ad-free', 'extra-save-slots', 'premium-cosmetics', 'detailed-stats', 'subscriber-games'], active: true, reason: 'test price only' };

async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const as = (tok: string) => ({ get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)), post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b), put: (p: string, b: object) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b), patch: (p: string, b: object) => request(app).patch(`/api/v1${p}`).set(H).set(auth(tok)).send(b) });
async function subscribe(tok: string, outcome: 'pay' | 'decline' = 'pay') {
  const co = await as(tok).post('/me/subscription', { planId: 'premium-monthly' }).expect(201);
  expect(co.body).toMatchObject({ testMode: true, checkoutUrl: expect.stringMatching(/^\/checkout\/test\//) });
  const ref = co.body.checkoutUrl.split('/').pop();
  expect((await as(tok).get(`/payments/test/checkout/${ref}`).expect(200)).body).toMatchObject({ priceMinor: 9900, currency: 'INR', testMode: true });
  return (await as(tok).post(`/payments/test/checkout/${ref}`, { outcome }).expect(200)).body;
}
const benefits = async (tok: string) => (await as(tok).get('/me/subscription').expect(200)).body.benefits.map((b: { id: string }) => b.id);

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query(`INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','premadmin@example.com','premadmin','Prem Admin',$1,'admin')`, [await hashPassword('staff password 123')]);
  adminTok = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'premadmin@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await pool.end(); });

describe('MON-003/MON-004: premium plans and the test payment provider', () => {
  it('is off by default; plans have no price until an admin sets one; only adults can buy', async () => {
    expect((await request(app).get('/api/v1/premium').expect(200)).body).toMatchObject({ enabled: false, plans: [] });
    const p = await player('earlybird');
    await as(p.token).post('/me/subscription', { planId: 'premium-monthly' }).expect(404);
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='subscriptions'");
    expect((await request(app).get('/api/v1/premium').expect(200)).body.plans).toEqual([]); // seeded without a price
    await as(adminTok).put('/admin/plans/premium-monthly', { ...PLAN, priceMinor: null }).expect(400);
    await as(adminTok).put('/admin/plans/premium-monthly', { ...PLAN, reason: undefined }).expect(400);
    await as(adminTok).put('/admin/plans/premium-monthly', PLAN).expect(200);
    const plans = (await request(app).get('/api/v1/premium').expect(200)).body.plans;
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ id: 'premium-monthly', priceMinor: 9900, benefits: expect.arrayContaining([{ id: 'ad-free', text: 'No ads anywhere on the site' }]) });
    const teen = await player('teenbuyer', new Date().getUTCFullYear() - 16);
    await as(teen.token).post('/me/subscription', { planId: 'premium-monthly' }).expect(403);
    const g = await guest(app);
    await as(g.token).post('/me/subscription', { planId: 'premium-monthly' }).expect(401);
    await as(p.token).post('/me/subscription', { planId: 'premium-yearly' }).expect(404); // not offered
  });

  it('a paid checkout activates Premium, grants each benefit to the period end, and emails a test receipt', async () => {
    const p = await player('subscriber');
    expect(await subscribe(p.token)).toEqual({ outcome: 'paid' });
    const me = (await as(p.token).get('/me/subscription').expect(200)).body;
    expect(me.subscription).toMatchObject({ status: 'active', plan: { id: 'premium-monthly' }, cancelAtPeriodEnd: false, testMode: true });
    expect(new Date(me.subscription.renewsAt).getTime()).toBeGreaterThan(Date.now() + 27 * 86_400_000);
    expect(me.benefits.map((b: { id: string }) => b.id).sort()).toEqual(['ad-free', 'detailed-stats', 'extra-save-slots', 'premium-cosmetics', 'subscriber-games']);
    expect(me.payments).toHaveLength(1);
    expect(me.payments[0]).toMatchObject({ status: 'succeeded', amountMinor: 9900, currency: 'INR', receiptNo: expect.stringMatching(/^JL-\d+$/), testMode: true });
    const rc = (await as(p.token).get(`/me/payments/${me.payments[0].id}/receipt`).expect(200)).body;
    expect(rc.text).toContain('TEST MODE: no money was charged.');
    expect(rc.text).toContain('₹99.00');
    const mail = (await pool.query("SELECT subject, body FROM email_outbox WHERE to_addr='subscriber@example.com' AND template='receipt'")).rows;
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toContain(me.payments[0].receiptNo);
    const other = await player('nosy');
    await as(other.token).get(`/me/payments/${me.payments[0].id}/receipt`).expect(404);
    await as(p.token).post('/me/subscription', { planId: 'premium-monthly' }).expect(409);
  });

  it('a declined checkout grants nothing; webhooks need a valid, fresh signature and are processed once', async () => {
    const p = await player('declined');
    expect(await subscribe(p.token, 'decline')).toEqual({ outcome: 'checkout failed' });
    expect(await benefits(p.token)).toEqual([]);
    const s = (await pool.query("SELECT s.id, s.provider_ref FROM subscriptions s JOIN users u ON u.id=s.user_id WHERE u.username='subscriber'")).rows[0];
    const end = new Date(Date.now() + 60 * 86_400_000).toISOString();
    const event = { id: 'evt_manual_1', created: 0, type: 'invoice.paid', subscriptionRef: s.provider_ref, paymentRef: 'test_pay_manual', amountMinor: 9900, currency: 'INR', periodStart: new Date().toISOString(), periodEnd: end };
    const raw = JSON.stringify(event);
    const hook = (sig: string, body = raw) => request(app).post('/api/v1/payments/webhook/test').set('content-type', 'application/json').set('x-test-signature', sig).send(body);
    await hook('t=1,v1=' + 'a'.repeat(64)).expect(400);
    await hook(signTestEvent(raw, Math.floor(Date.now() / 1000) - 3600)).expect(400); // too old (replay)
    await hook(signTestEvent(raw, undefined, 'wrong-secret')).expect(400);
    await hook(signTestEvent(raw), raw.replace('9900', '1')).expect(400); // body changed after signing
    expect((await hook(signTestEvent(raw)).expect(200)).body).toEqual({ outcome: 'paid' });
    expect((await hook(signTestEvent(raw)).expect(200)).body).toEqual({ outcome: 'duplicate' });
    const again = { ...event, id: 'evt_manual_2' }; // same payment, new event id
    expect((await hook(signTestEvent(JSON.stringify(again)), JSON.stringify(again)).expect(200)).body).toEqual({ outcome: 'duplicate payment' });
    expect((await pool.query("SELECT count(*)::int AS n FROM payments WHERE provider_ref='test_pay_manual'")).rows[0].n).toBe(1);
    await request(app).post('/api/v1/payments/webhook/stripe').set('content-type', 'application/json').set('x-test-signature', signTestEvent(raw)).send(raw).expect(400);
  });

  it('renewals extend benefits; a failed renewal gives a grace period, then Premium expires', async () => {
    const p = await player('renewer');
    await subscribe(p.token);
    const sub = (await pool.query('SELECT id, current_period_end FROM subscriptions WHERE user_id=$1', [p.id])).rows[0];
    await as(adminTok).post(`/admin/subscriptions/${sub.id}/test-renewal`, { outcome: 'pay' }).expect(400); // reason needed
    await as(adminTok).post(`/admin/subscriptions/${sub.id}/test-renewal`, { outcome: 'pay', reason: 'renewal check' }).expect(200);
    const after = (await pool.query('SELECT current_period_end FROM subscriptions WHERE id=$1', [sub.id])).rows[0].current_period_end;
    expect(after.getTime()).toBeGreaterThan(sub.current_period_end.getTime() + 27 * 86_400_000);
    const ent = (await pool.query("SELECT ends_at FROM entitlements WHERE subscription_id=$1 AND benefit='ad-free'", [sub.id])).rows;
    expect(ent).toHaveLength(1);
    expect(ent[0].ends_at.getTime()).toBe(after.getTime());
    expect((await as(p.token).get('/me/subscription').expect(200)).body.payments.filter((x: { status: string }) => x.status === 'succeeded')).toHaveLength(2);

    await as(adminTok).post(`/admin/subscriptions/${sub.id}/test-renewal`, { outcome: 'decline', reason: 'failure check' }).expect(200);
    const pd = (await as(p.token).get('/me/subscription').expect(200)).body;
    expect(pd.subscription.status).toBe('past_due');
    expect(pd.benefits.length).toBe(5); // still on during the grace period
    // Grace runs out.
    await pool.query("UPDATE subscriptions SET grace_until=now() - interval '1 minute' WHERE id=$1", [sub.id]);
    await pool.query("UPDATE entitlements SET ends_at=now() - interval '1 minute' WHERE subscription_id=$1", [sub.id]);
    expect(await expireSubscriptions(pool)).toBeGreaterThanOrEqual(1);
    expect((await as(p.token).get('/me/subscription').expect(200)).body.subscription.status).toBe('expired');
    expect(await benefits(p.token)).toEqual([]);
  });

  it('cancelling keeps benefits until the period ends and stops renewal; resume undoes it; then it expires', async () => {
    const p = await player('canceller');
    await subscribe(p.token);
    await as(p.token).post('/me/subscription/cancel').expect(200);
    let me = (await as(p.token).get('/me/subscription').expect(200)).body;
    expect(me.subscription).toMatchObject({ status: 'active', cancelAtPeriodEnd: true, renewsAt: null });
    expect(me.benefits).toHaveLength(5);
    await as(p.token).post('/me/subscription/resume').expect(200);
    expect((await as(p.token).get('/me/subscription').expect(200)).body.subscription.cancelAtPeriodEnd).toBe(false);
    await as(p.token).post('/me/subscription/cancel').expect(200);
    await pool.query("UPDATE subscriptions SET current_period_end=now() - interval '1 minute' WHERE user_id=$1", [p.id]);
    await pool.query("UPDATE entitlements SET ends_at=now() - interval '1 minute' WHERE user_id=$1", [p.id]);
    await expireSubscriptions(pool);
    me = (await as(p.token).get('/me/subscription').expect(200)).body;
    expect(me.subscription.status).toBe('expired');
    expect(me.benefits).toEqual([]);
    await as(p.token).post('/me/subscription/resume').expect(404);
  });

  it('refunds: partial keeps Premium; full refund ends it now; never more than was paid; audited', async () => {
    const p = await player('refundee');
    await subscribe(p.token);
    const pay = (await as(p.token).get('/me/subscription').expect(200)).body.payments[0];
    await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { amountMinor: 2000 }).expect(400);
    expect((await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { amountMinor: 2000, reason: 'service outage' }).expect(200)).body).toMatchObject({ status: 'partially_refunded', refundedMinor: 2000 });
    expect(await benefits(p.token)).toHaveLength(5);
    await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { amountMinor: 9000, reason: 'too much' }).expect(400);
    expect((await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { reason: 'asked within 7 days' }).expect(200)).body).toMatchObject({ status: 'refunded', refundedMinor: 9900 });
    const me = (await as(p.token).get('/me/subscription').expect(200)).body;
    expect(me.subscription.status).toBe('canceled');
    expect(me.benefits).toEqual([]);
    expect((await as(p.token).get(`/me/payments/${pay.id}/receipt`).expect(200)).body.text).toContain('Refunded: ₹99.00');
    await as(adminTok).post(`/admin/payments/${pay.id}/refund`, { reason: 'again' }).expect(409);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action='payments.refund'")).rows[0].n).toBe(2);
    await as(p.token).post(`/admin/payments/${pay.id}/refund`, { reason: 'self service' }).expect(403);
  });
});

describe('MON-003/MON-009: benefits are enforced', () => {
  it('ad-free, six save slots (locked after Premium ends), premium cosmetics, detailed stats, Premium games', async () => {
    const p = await player('benefits');
    const free = await player('freeplayer');
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='ads'");
    expect((await as(free.token).get('/ads/decision?placement=banner').expect(200)).body.ad).not.toBeNull();
    await subscribe(p.token);
    expect((await as(p.token).get('/ads/decision?placement=banner').expect(200)).body.reason).toBe('ad-free');
    await pool.query("UPDATE feature_flags SET enabled=false WHERE key='ads'");

    // Save slots
    await as(free.token).put('/me/saves/glowworm', { data: { a: 1 }, expectedVersion: 0, slot: 4 }).expect(403);
    expect((await as(free.token).get('/me/saves/glowworm/slots').expect(200)).body).toMatchObject({ limit: 3 });
    await as(p.token).put('/me/saves/glowworm', { data: { a: 5 }, expectedVersion: 0, slot: 5 }).expect(200);
    let slots = (await as(p.token).get('/me/saves/glowworm/slots').expect(200)).body;
    expect(slots.limit).toBe(6);
    expect(slots.slots).toHaveLength(6);
    // Premium cosmetics
    expect((await as(free.token).get('/me/cosmetics').expect(200)).body.items.find((i: { id: string }) => i.id === 'frame-aurora').owned).toBe(false);
    await as(free.token).put('/me/cosmetics', { frame: 'frame-aurora' }).expect(400);
    await as(p.token).put('/me/cosmetics', { frame: 'frame-aurora' }).expect(200);
    // Detailed stats
    expect((await as(free.token).get('/me/stats/detailed').expect(403)).body.error.code).toBe('premium_required');
    expect((await as(p.token).get('/me/stats/detailed').expect(200)).body).toHaveProperty('games');
    // Premium games
    await as(adminTok).put('/admin/games/pop-drift/subscriber-only', { value: true, reason: 'premium pilot' }).expect(200);
    const card = (await request(app).get('/api/v1/games/pop-drift').expect(200)).body;
    expect(JSON.stringify(card)).toContain('"subscriberOnly":true');
    expect((await as(free.token).post('/game-sessions', { gameSlug: 'pop-drift', mode: 'practice' }).expect(403)).body.error.code).toBe('premium_required');
    await as(p.token).post('/game-sessions', { gameSlug: 'pop-drift', mode: 'practice' }).expect(201);
    // Premium ends: slot 5 is kept but locked, the premium frame comes off, Premium games lock again.
    await pool.query("UPDATE entitlements SET ends_at=now() - interval '1 second' WHERE user_id=$1", [p.id]);
    slots = (await as(p.token).get('/me/saves/glowworm/slots').expect(200)).body;
    expect(slots.limit).toBe(3);
    expect(slots.slots.find((s: { slot: number }) => s.slot === 5)).toMatchObject({ used: true, locked: true });
    expect((await as(p.token).get('/me/saves/glowworm?slot=5').expect(200)).body.data).toEqual({ a: 5 });
    await as(p.token).put('/me/saves/glowworm', { data: { a: 6 }, expectedVersion: 1, slot: 5 }).expect(403);
    expect((await as(p.token).get('/me/cosmetics').expect(200)).body.equipped.frame).toBeNull();
    await as(p.token).post('/game-sessions', { gameSlug: 'pop-drift', mode: 'practice' }).expect(403);
    await as(adminTok).put('/admin/games/pop-drift/subscriber-only', { value: false, reason: 'pilot over' }).expect(200);
  });

  it('support can grant a benefit for a while, with a reason', async () => {
    const p = await player('comped');
    await as(adminTok).post('/admin/entitlements', { username: 'comped', benefit: 'ad-free', days: 30 }).expect(400);
    await as(adminTok).post('/admin/entitlements', { username: 'comped', benefit: 'ad-free', days: 30, reason: 'sorry for the outage' }).expect(201);
    expect(await benefits(p.token)).toEqual(['ad-free']);
  });
});

describe('ADM-011: admin views for premium, revenue reconciliation and contracts', () => {
  it('overview, reconciliation against provider events, and an audited contracts register', async () => {
    const ov = (await as(adminTok).get('/admin/premium').expect(200)).body;
    expect(ov.enabled).toBe(true);
    expect(ov.subscriptions.active).toBeGreaterThanOrEqual(1);
    expect(ov.payments.length).toBeGreaterThan(3);
    const today = new Date().toISOString().slice(0, 10);
    const rec = (await as(adminTok).get(`/admin/payments/reconciliation?from=${today}&to=${today}`).expect(200)).body;
    const d = rec.days.find((x: { currency: string }) => x.currency === 'INR');
    expect(d.testMode).toBe(true);
    expect(d.netMinor).toBe(d.grossMinor - d.refundedMinor);
    expect(d.refundedMinor).toBe(9900);
    expect(rec.paymentsWithoutEvent).toEqual([]);
    // A payment booked with no provider event behind it shows up for review.
    await pool.query("INSERT INTO payments(provider,provider_ref,description,amount_minor,currency,status,test_mode) VALUES ('test','test_orphan','orphan',100,'INR','succeeded',true)");
    expect((await as(adminTok).get(`/admin/payments/reconciliation?from=${today}&to=${today}`).expect(200)).body.paymentsWithoutEvent).toHaveLength(1);

    await as(adminTok).post('/admin/contracts', { counterparty: 'Example Games Ltd', kind: 'game-provider', status: 'awaiting-owner' }).expect(400);
    await as(adminTok).post('/admin/contracts', { counterparty: 'Example Games Ltd', kind: 'game-provider', status: 'draft', startsAt: '2027-02-01', endsAt: '2027-01-01', reason: 'draft terms' }).expect(400);
    const c = await as(adminTok).post('/admin/contracts', { counterparty: 'Example Games Ltd', kind: 'game-provider', status: 'awaiting-owner', startsAt: today, endsAt: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10), reason: 'draft terms received' }).expect(201);
    await as(adminTok).patch(`/admin/contracts/${c.body.id}`, { status: 'signed', reason: 'owner signed' }).expect(204);
    const list = (await as(adminTok).get('/admin/contracts').expect(200)).body.items;
    expect(list[0]).toMatchObject({ counterparty: 'Example Games Ltd', status: 'signed', ending_soon: true });
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action LIKE 'contracts.%'")).rows[0].n).toBe(2);
    const g = await guest(app);
    await as(g.token).get('/admin/contracts').expect(401);
  });

  it('deleting an account stops its subscription but keeps the payment records', async () => {
    const p = await player('leaver');
    await subscribe(p.token);
    const subId = (await pool.query('SELECT id FROM subscriptions WHERE user_id=$1', [p.id])).rows[0].id;
    await request(app).delete('/api/v1/me').set(H).set(auth(p.token)).send({ password: 'a long enough password' }).expect((r) => expect([200, 204]).toContain(r.status));
    expect((await pool.query('SELECT status FROM subscriptions WHERE id=$1', [subId])).rows[0].status).toBe('canceled');
    expect((await pool.query('SELECT count(*)::int AS n FROM payments WHERE subscription_id=$1', [subId])).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM entitlements WHERE subscription_id=$1', [subId])).rows[0].n).toBe(0);
    await pool.query("UPDATE feature_flags SET enabled=false WHERE key='subscriptions'");
  });
});
