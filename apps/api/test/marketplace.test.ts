import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { strToU8, zipSync } from 'fflate';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { bundleShares, split } from '../src/services/marketplace';

let pool: pg.Pool;
let app: Express;
let admin1: string, admin2: string;
const H = { 'x-h5-client': 'web' };
const as = (tok: string) => ({
  get: (p: string) => request(app).get(`/api/v1${p}`).set(auth(tok)),
  post: (p: string, b: object = {}) => request(app).post(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
  put: (p: string, b: object = {}) => request(app).put(`/api/v1${p}`).set(H).set(auth(tok)).send(b),
});
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return { token: r.body.token as string, id: r.body.user.id as string };
}
async function staff(name: string) {
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player',$1,$2,$3,$4,'admin')", [`${name}@example.com`, name, name, await hashPassword('staff password 123')]);
  return (await request(app).post('/api/v1/auth/login').set(H).send({ email: `${name}@example.com`, password: 'staff password 123' }).expect(200)).body.token as string;
}
const GAME = (slug: string) => ({ slug, title: `Game ${slug}`, shortDescription: 'A small test game for the marketplace.', description: 'A small game used to test the store, bundles and payouts.', howToPlay: 'Tap to play each round.', category: 'arcade', orientation: 'any', devices: ['desktop'], inputs: ['mouse'], sessionMinutes: 2, difficulty: 'easy', rightsStatement: 'All code and art were made by our studio for this test game.', aiDisclosure: 'code' });
async function studioWithGame(name: string) {
  const dev = await player(name);
  await as(dev.token).post('/dev/register', { slug: `${name}-studio`, displayName: `${name} Studio`, agreeTerms: true }).expect(201);
  const studio = (await as(dev.token).get('/dev/me').expect(200)).body.studios[0].id as string;
  await as(dev.token).post(`/dev/studios/${studio}/games`, GAME(`${name}-game`)).expect(201);
  const lic = (await pool.query("INSERT INTO licences(owner,source,commercial_use,redistribution,modification,ads_allowed,offline_cache,provenance,title) VALUES ('Studio','developer',true,true,false,false,true,'test','test') RETURNING id")).rows[0].id;
  await pool.query("UPDATE games SET status='published', licence_id=$2 WHERE slug=$1", [`${name}-game`, lic]);
  return { dev, studio, slug: `${name}-game` };
}
async function contract(studio: string, dev: string, shareBp: number, holdDays = 0) {
  const c = (await as(admin1).post(`/admin/studios/${studio}/contracts`, { platformShareBp: shareBp, holdDays, terms: 'Test revenue-share terms for the marketplace tests.', reason: 'test set-up' }).expect(201)).body;
  await as(dev).post(`/dev/contracts/${c.id}/accept`).expect(200);
  return c;
}
const pay = async (tok: string, body: object) => {
  const c = (await as(tok).post('/store/checkout', body).expect(201)).body;
  const ref = c.checkoutUrl.split('/').pop();
  expect((await as(tok).post(`/payments/test/checkout/${ref}`, { outcome: 'pay' }).expect(200)).body.outcome).toBe('paid');
  return c.orderId as string;
};

beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("UPDATE feature_flags SET enabled=true WHERE key='developer-portal'");
  admin1 = await staff('mkadmin1');
  admin2 = await staff('mkadmin2');
});
afterAll(async () => { await pool.query("UPDATE feature_flags SET enabled=false WHERE key='marketplace'"); await pool.end(); });

describe('MKT: money maths', () => {
  it('splits exactly and keeps bundle shares adding up to the price', () => {
    expect(split(49900, 3000)).toEqual({ platform: 14970, creator: 34930 });
    expect(split(99, 3333)).toEqual({ platform: 33, creator: 66 });
    const parts = bundleShares(1001, [{ productId: 'a', shareBp: 3333 }, { productId: 'b', shareBp: 3333 }, { productId: 'c', shareBp: 3334 }]);
    expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(1001);
  });
});

describe('MKT-001..005: store, creator storefronts, pay what you want, bundles, contracts and payouts', () => {
  it('stays closed while the flag is off', async () => {
    await request(app).get('/api/v1/store').expect(404);
  });

  it('lists only under an accepted contract, gates paid games, takes test payments, splits revenue and settles payouts', async () => {
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='marketplace'");
    const a = await studioWithGame('mka');
    const b = await studioWithGame('mkb');
    // MKT-001: a fixed-price game. Listing needs an accepted contract.
    const game = (await as(a.dev.token).post(`/dev/studios/${a.studio}/products`, { kind: 'game', gameSlug: a.slug, title: 'Paid test game', description: 'A paid game page for the store tests.', pricing: 'fixed', priceMinor: 49900 }).expect(201)).body.id;
    await as(a.dev.token).post(`/dev/products/${game}/list`).expect(409);
    // Contracts are versioned; only the studio owner accepts.
    const stranger = await player('mkstranger');
    const c1 = (await as(admin1).post(`/admin/studios/${a.studio}/contracts`, { platformShareBp: 3000, holdDays: 0, terms: 'Test revenue-share terms for the marketplace tests.', reason: 'test' }).expect(201)).body;
    expect(c1.version).toBe(1);
    await as(stranger.token).post(`/dev/contracts/${c1.id}/accept`).expect(404);
    await as(a.dev.token).post(`/dev/contracts/${c1.id}/accept`).expect(200);
    await as(a.dev.token).post(`/dev/products/${game}/list`).expect(200);
    // MKT-002: themed storefront.
    await as(a.dev.token).put(`/dev/studios/${a.studio}/store`, { theme: 'midnight', tagline: 'Small games, made with care.' }).expect(200);
    await as(a.dev.token).put(`/dev/studios/${a.studio}/store`, { theme: 'custom-css', tagline: '' }).expect(400);
    const front = (await request(app).get('/api/v1/store/studios/mka-studio').expect(200)).body;
    expect(front).toMatchObject({ theme: 'midnight', tagline: 'Small games, made with care.' });
    expect(front.products.map((p: { title: string }) => p.title)).toEqual(['Paid test game']);

    // A paid game needs to be owned to play.
    const buyer = await player('mkbuyer');
    expect((await as(buyer.token).post('/game-sessions', { gameSlug: a.slug }).expect(402)).body.error.message).toMatch(/Buy Paid test game/);
    // Under-18s and child profiles can't pay; a fixed price can't be changed by the buyer.
    const teen = await player('mkteen', new Date().getUTCFullYear() - 16);
    await as(teen.token).post('/store/checkout', { productId: game }).expect(403);
    await as(buyer.token).post('/store/checkout', { productId: game, amountMinor: 100 }).expect(400);
    const order1 = await pay(buyer.token, { productId: game });
    await as(buyer.token).post('/game-sessions', { gameSlug: a.slug }).expect(201);
    await as(buyer.token).post('/store/checkout', { productId: game }).expect(409);
    const lines = (await pool.query('SELECT gross_minor, platform_minor, creator_minor, contract_id FROM revenue_lines WHERE order_id=$1', [order1])).rows;
    expect(lines).toEqual([{ gross_minor: 49900, platform_minor: 14970, creator_minor: 34930, contract_id: c1.id }]);
    expect((await pool.query('SELECT receipt_no, test_mode FROM payments WHERE store_order_id=$1', [order1])).rows[0]).toMatchObject({ test_mode: true });

    // MKT-003: an asset pack at pay what you want with a minimum; the download is for owners only and passes file checks.
    await contract(b.studio, b.dev.token, 2000, 7);
    const pack = (await as(b.dev.token).post(`/dev/studios/${b.studio}/products`, { kind: 'asset-pack', title: 'Pixel sprites', description: 'Forty small sprites for arcade games.', pricing: 'pwyw', priceMinor: 10000, suggestedMinor: 25000, licence: 'Use in any game, commercial or not. Do not resell the files on their own.' }).expect(201)).body.id;
    await as(b.dev.token).post(`/dev/products/${pack}/list`).expect(409);
    const bad = await request(app).post(`/api/v1/dev/products/${pack}/asset`).set(H).set(auth(b.dev.token)).set('Content-Type', 'application/zip').send(Buffer.from(zipSync({ 'run.exe': strToU8('MZ...') })));
    expect(bad.status).toBe(422);
    await request(app).post(`/api/v1/dev/products/${pack}/asset`).set(H).set(auth(b.dev.token)).set('Content-Type', 'application/zip').send(Buffer.from(zipSync({ 'sprites/hero.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'LICENCE.txt': strToU8('Use in any game.') }))).expect(200);
    await as(b.dev.token).post(`/dev/products/${pack}/list`).expect(200);
    await as(buyer.token).get(`/store/products/${pack}/download`).expect(403);
    await as(buyer.token).post('/store/checkout', { productId: pack, amountMinor: 9999 }).expect(400);
    await as(buyer.token).post('/store/checkout', { productId: pack, amountMinor: 10_000_000 }).expect(400);
    const order2 = await pay(buyer.token, { productId: pack, amountMinor: 30000 });
    const dl = await as(buyer.token).get(`/store/products/${pack}/download`).expect(200);
    expect(dl.headers['content-type']).toMatch(/zip/);
    // Held for the contract's hold period before it can be paid out.
    expect((await pool.query('SELECT creator_minor, available_at > now() + interval \'6 days\' AS held FROM revenue_lines WHERE order_id=$1', [order2])).rows[0]).toEqual({ creator_minor: 24000, held: true });

    // MKT-004: a bundle across both studios with shares that add up to 100%.
    await as(admin1).post('/admin/bundles', { title: 'Starter bundle', priceMinor: 50000, items: [{ productId: game, shareBp: 6000 }, { productId: pack, shareBp: 3000 }], reason: 'test' }).expect(400);
    const bundle = (await as(admin1).post('/admin/bundles', { title: 'Starter bundle', priceMinor: 50000, items: [{ productId: game, shareBp: 6000 }, { productId: pack, shareBp: 4000 }], reason: 'test' }).expect(201)).body.id;
    await as(admin1).post(`/admin/bundles/${bundle}/list`, { reason: 'test' }).expect(200);
    await as(buyer.token).post('/store/checkout', { bundleId: bundle }).expect(409); // owns both already
    const buyer2 = await player('mkbuyer2');
    const order3 = await pay(buyer2.token, { bundleId: bundle });
    const bl = (await pool.query('SELECT s.slug, l.gross_minor, l.platform_minor, l.creator_minor FROM revenue_lines l JOIN studios s ON s.id=l.studio_id WHERE l.order_id=$1 ORDER BY s.slug', [order3])).rows;
    expect(bl).toEqual([{ slug: 'mka-studio', gross_minor: 30000, platform_minor: 9000, creator_minor: 21000 }, { slug: 'mkb-studio', gross_minor: 20000, platform_minor: 4000, creator_minor: 16000 }]);
    expect((await as(buyer2.token).get('/me/store').expect(200)).body.owned).toHaveLength(2);

    // A new contract version applies only to later sales.
    await contract(a.studio, a.dev.token, 1000, 0);
    expect((await pool.query("SELECT status FROM revenue_contracts WHERE id=$1", [c1.id])).rows[0].status).toBe('superseded');
    expect((await pool.query('SELECT contract_id FROM revenue_lines WHERE order_id=$1', [order1])).rows[0].contract_id).toBe(c1.id);

    // Refunds: a full refund reverses the split and takes the game back.
    const payment1 = (await pool.query('SELECT id FROM payments WHERE store_order_id=$1', [order1])).rows[0].id;
    await as(admin1).post(`/admin/payments/${payment1}/refund`, { reason: 'Buyer asked within the refund window' }).expect(200);
    expect((await pool.query("SELECT sum(creator_minor)::int AS c FROM revenue_lines WHERE order_id=$1", [order1])).rows[0].c).toBe(0);
    await as(buyer.token).post('/game-sessions', { gameSlug: a.slug }).expect(402);

    // MKT-005: settlement pays out only what is past its hold; someone other than the person who ran it approves.
    const today = new Date().toISOString().slice(0, 10);
    const run = (await as(admin1).post('/admin/settlements', { periodEnd: today, reason: 'test settlement' }).expect(200)).body.payouts;
    expect(run).toEqual([{ studioId: a.studio, amountMinor: 21000, lines: 3 }]); // studio B's lines are still on hold
    const payout = (await pool.query('SELECT id FROM payouts WHERE studio_id=$1', [a.studio])).rows[0].id;
    await as(admin1).post(`/admin/payouts/${payout}/mark-paid`, { reason: 'test' }).expect(409);
    await as(admin1).post(`/admin/payouts/${payout}/approve`, { reason: 'test' }).expect(403);
    await as(admin2).post(`/admin/payouts/${payout}/approve`, { reason: 'Checked against the sales report' }).expect(200);
    expect((await as(admin2).post(`/admin/payouts/${payout}/mark-paid`, { reason: 'test payout' }).expect(200)).body.status).toBe('paid-test');
    const dash = (await as(a.dev.token).get(`/dev/studios/${a.studio}/store`).expect(200)).body;
    expect(dash.payouts[0]).toMatchObject({ amount_minor: 21000, status: 'paid-test' });
    expect(dash.sales[0]).toMatchObject({ creator: 21000 });
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action IN ('payout.approve','payout.mark-paid','settlement.run','bundle.create','revenue-contract.offer','revenue-contract.accept')")).rows[0].n).toBeGreaterThanOrEqual(7);
  });
});
