import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { coinBalance, deliverItem, economyRules, economyRulesSchema, flag, spendCoins } from '../services/economy';
import { notify } from '../services/engagement';
import { providerById } from '../services/payments';

const off = (what: string) => new ApiError(404, 'not_found', `${what} is not available`);
const SLUG = z.string().regex(/^[a-z0-9-]{2,60}$/);

/** Coins, the item shop, consumables and gifts (GAM-009, MON-005, MON-006, GAM-012) and sponsored events (TRN-007). */
export function economyRoutes(db: pg.Pool) {
  const r = Router();
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const playerRow = async (db2: pg.Pool | pg.PoolClient, id: string) =>
    (await db2.query<{ id: string; kind: string; age_band: string | null; managed_by: string | null; username: string | null }>('SELECT id, kind, age_band, managed_by, username FROM users WHERE id=$1', [id])).rows[0];
  const isChild = (u: { managed_by: string | null; age_band: string | null }) => !!u.managed_by || u.age_band === '13-15';

  r.get('/me/wallet', async (req, res) => {
    const u = requireUser(req);
    const cons = await db.query('SELECT consumable, origin, quantity FROM user_consumables WHERE user_id=$1 AND quantity > 0 ORDER BY consumable, origin', [u.id]);
    const hist = await db.query('SELECT amount, origin, reason, created_at FROM coin_ledger WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [u.id]);
    res.json({ coinsEnabled: await flag(db, 'coins'), shopEnabled: await flag(db, 'item-shop'), coins: await coinBalance(db, u.id),
      consumables: cons.rows, history: hist.rows, note: 'Coins have no cash value. They can’t be bought, sold, swapped or cashed out.' });
  });

  /** Buying coins stays off until a legal review (charter: no cash-equivalent coins). */
  r.post('/me/coins/purchase', (_req, _res) => { throw new ApiError(403, 'not_available', 'Coins can only be earned by playing. Buying coins is not offered.'); });

  r.get('/shop', async (req, res) => {
    if (!(await flag(db, 'item-shop'))) throw off('The shop');
    const items = await db.query(`SELECT si.*, c.style, c.kind AS cosmetic_kind FROM shop_items si LEFT JOIN cosmetic_items c ON c.id=si.cosmetic_item_id WHERE si.active ORDER BY si.kind, si.price_coins`);
    const owned = req.user ? new Set((await db.query<{ item_id: string }>('SELECT item_id FROM user_items WHERE user_id=$1', [req.user.id])).rows.map((x) => x.item_id)) : new Set<string>();
    res.json({ moneyEnabled: !!providerById('test') && (await flag(db, 'subscriptions')), giftingEnabled: await flag(db, 'gifting'),
      items: items.rows.map((i) => ({ id: i.id, kind: i.kind, name: i.name, description: i.description, quantity: i.quantity, priceCoins: i.price_coins, priceMinor: i.price_minor, currency: i.currency,
        style: i.style ?? null, cosmeticKind: i.cosmetic_kind ?? null, owned: i.cosmetic_item_id ? owned.has(i.cosmetic_item_id) : false, contents: i.kind === 'cosmetic' ? `Exactly the ${i.name}` : `${i.quantity} × ${i.name}` })) });
  });

  /**
   * Buy an item, for yourself or (with gifting on) for a friend. Same key, same result: a retried request never
   * charges twice. Coins: settled at once. Money: goes through the payment provider's checkout (adults only).
   */
  r.post('/shop/:id/buy', rateLimit('shop-buy', 20, 60_000), async (req, res) => {
    const u = requireUser(req);
    if (!(await flag(db, 'item-shop'))) throw off('The shop');
    const id = parse(SLUG, req.params.id);
    const b = parse(z.object({ payWith: z.enum(['coins', 'money']), idempotencyKey: z.string().uuid(), giftTo: z.string().min(2).max(40).optional() }), req.body);
    const me = (await playerRow(db, u.id))!;
    if (me.kind === 'guest') throw new ApiError(401, 'unauthorized', 'Create an account to use the shop');
    if (b.payWith === 'money' && (me.age_band !== '18+' || me.managed_by)) throw forbidden('Only adults can pay with money. Ask a parent or guardian.');
    const key = `${u.id}:${b.idempotencyKey}`;
    const prior = (await db.query('SELECT id, status, provider_ref FROM shop_purchases WHERE idempotency_key=$1', [key])).rows[0];
    if (prior) { res.json({ purchaseId: prior.id, status: prior.status, repeat: true, checkoutUrl: prior.status === 'pending' && prior.provider_ref ? `/checkout/test/${prior.provider_ref}` : undefined }); return; }
    const item = (await db.query('SELECT * FROM shop_items WHERE id=$1 AND active', [id])).rows[0];
    if (!item) throw notFound('Item');

    let recipient = me;
    if (b.giftTo) {
      if (!(await flag(db, 'gifting'))) throw off('Gifting');
      if (b.payWith !== 'coins') throw badRequest('Gifts are paid with earned coins');
      if (isChild(me)) throw forbidden('Gifting is for players 16 and over');
      const t = (await db.query<{ id: string }>("SELECT id FROM users WHERE lower(username)=lower($1) AND kind='player'", [b.giftTo])).rows[0];
      if (!t) throw notFound('Player');
      if (!(await db.query('SELECT 1 FROM friendships WHERE user_id=$1 AND friend_id=$2', [u.id, t.id])).rowCount) throw forbidden('You can only send gifts to friends');
      recipient = (await playerRow(db, t.id))!;
      if (isChild(recipient)) throw forbidden('That player can’t receive gifts');
      const rules = await economyRules(db);
      const sent = Number((await db.query<{ n: string }>("SELECT count(*) AS n FROM gifts WHERE from_user=$1 AND created_at >= date_trunc('day', now())", [u.id])).rows[0]!.n);
      if (sent >= rules.giftsPerDay) throw new ApiError(429, 'rate_limited', `You can send ${rules.giftsPerDay} gifts a day`);
    }
    // Ownership and limits, checked for whoever receives the item.
    if (item.kind === 'cosmetic' && (await db.query('SELECT 1 FROM user_items WHERE user_id=$1 AND item_id=$2', [recipient.id, item.cosmetic_item_id])).rowCount) throw conflict(b.giftTo ? 'They already have that' : 'You already have that');
    if (item.kind === 'consumable' && item.max_per_user) {
      const have = Number((await db.query<{ n: string }>('SELECT coalesce(sum(quantity),0) AS n FROM user_consumables WHERE user_id=$1 AND consumable=$2', [recipient.id, item.consumable])).rows[0]!.n);
      if (have + item.quantity > item.max_per_user) throw conflict(`At most ${item.max_per_user} can be held at once`);
    }

    if (b.payWith === 'coins') {
      if (!(await flag(db, 'coins')) || !item.price_coins) throw badRequest('This item can’t be bought with coins');
      const out = await withTx(db, async (tx) => {
        const pid = (await tx.query<{ id: string }>("INSERT INTO shop_purchases(user_id,item_id,paid_with,price_coins,status,idempotency_key,gift_to) VALUES ($1,$2,'coins',$3,'completed',$4,$5) RETURNING id",
          [u.id, item.id, item.price_coins, key, b.giftTo ? recipient.id : null])).rows[0]!.id;
        if (b.giftTo) {
          const bal = await coinBalance(tx, u.id);
          if (bal.earned < item.price_coins) throw badRequest('Not enough earned coins');
        }
        try { await spendCoins(tx, u.id, item.price_coins, b.giftTo ? `gift:${item.id}` : `shop:${item.id}`, `shop:${pid}`); }
        catch (e) { if ((e as Error).message === 'insufficient') throw badRequest('Not enough coins'); throw e; }
        await deliverItem(tx, recipient.id, item, b.giftTo ? 'gift' : 'coins', pid);
        if (b.giftTo) {
          await tx.query('INSERT INTO gifts(purchase_id,from_user,to_user,item_id) VALUES ($1,$2,$3,$4)', [pid, u.id, recipient.id, item.id]);
          await notify(tx, recipient.id, { kind: 'gift', title: `${me.username ?? 'A friend'} sent you a gift: ${item.name}`, link: '/shop', dedupeKey: `gift:${pid}` });
        }
        return pid;
      });
      res.status(201).json({ purchaseId: out, status: 'completed', coins: await coinBalance(db, u.id) });
      return;
    }

    // Money: a priced item, the subscriptions/payments switch on, and a provider (test only, never in production).
    const provider = providerById('test');
    if (!item.price_minor || !provider || !(await flag(db, 'subscriptions'))) throw badRequest('This item can’t be bought with money');
    const ref = `test_ord_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const pid = (await db.query<{ id: string }>("INSERT INTO shop_purchases(user_id,item_id,paid_with,status,provider,provider_ref,idempotency_key) VALUES ($1,$2,'money','pending','test',$3,$4) RETURNING id", [u.id, item.id, ref, key])).rows[0]!.id;
    res.status(201).json({ purchaseId: pid, status: 'pending', checkoutUrl: `/checkout/test/${ref}`, testMode: true });
  });

  /** MON-006: use a streak shield on a day you missed in the last 7 days. Each day and each key counts once. */
  r.post('/me/consumables/streak-shield/use', async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.object({ day: z.string().date(), idempotencyKey: z.string().uuid() }), req.body);
    const key = `${u.id}:${b.idempotencyKey}`;
    const out = await withTx(db, async (tx) => {
      const prior = (await tx.query('SELECT target FROM consumable_uses WHERE idempotency_key=$1', [key])).rows[0];
      if (prior) return { used: false, repeat: true, day: prior.target };
      const today = new Date().toISOString().slice(0, 10);
      const age = (Date.parse(today) - Date.parse(b.day)) / 86_400_000;
      if (age < 1 || age > 7) throw badRequest('Pick a day from the last 7 days, before today');
      if ((await tx.query("SELECT 1 FROM game_sessions WHERE user_id=$1 AND status='finished' AND (finished_at AT TIME ZONE 'UTC')::date=$2 LIMIT 1", [u.id, b.day])).rowCount) throw badRequest('You played that day, so it needs no shield');
      if ((await tx.query("SELECT 1 FROM consumable_uses WHERE user_id=$1 AND consumable='streak-shield' AND target=$2", [u.id, b.day])).rowCount) throw conflict('That day is already covered');
      // Use gifts and earned ones first, then coin-bought, then money-bought (most refundable last).
      const row = (await tx.query("SELECT origin FROM user_consumables WHERE user_id=$1 AND consumable='streak-shield' AND quantity > 0 ORDER BY array_position(ARRAY['gift','earned','coins','money'], origin) LIMIT 1 FOR UPDATE", [u.id])).rows[0];
      if (!row) throw badRequest('You have no streak shields');
      await tx.query("UPDATE user_consumables SET quantity=quantity-1 WHERE user_id=$1 AND consumable='streak-shield' AND origin=$2", [u.id, row.origin]);
      await tx.query("INSERT INTO consumable_uses(user_id,consumable,origin,target,idempotency_key) VALUES ($1,'streak-shield',$2,$3,$4)", [u.id, row.origin, b.day, key]);
      return { used: true, day: b.day };
    });
    res.json(out);
  });

  r.get('/me/gifts', async (req, res) => {
    const u = requireUser(req);
    const q = `SELECT g.created_at, si.name, uf.username AS from_name, ut.username AS to_name, g.from_user=$1 AS sent FROM gifts g JOIN shop_items si ON si.id=g.item_id
      LEFT JOIN users uf ON uf.id=g.from_user LEFT JOIN users ut ON ut.id=g.to_user WHERE g.from_user=$1 OR g.to_user=$1 ORDER BY g.created_at DESC LIMIT 50`;
    res.json({ items: (await db.query(q, [u.id])).rows });
  });

  /* ---------- Admin ---------- */

  r.get('/admin/economy', async (req, res) => {
    admin(req);
    const totals = (await db.query(`SELECT coalesce(sum(amount) FILTER (WHERE amount > 0),0)::int AS issued, coalesce(-sum(amount) FILTER (WHERE amount < 0),0)::int AS spent FROM coin_ledger`)).rows[0];
    const sales = (await db.query(`SELECT si.id, si.name, si.active, si.price_coins, si.price_minor, si.currency, count(sp.id) FILTER (WHERE sp.status='completed')::int AS sold, count(sp.id) FILTER (WHERE sp.gift_to IS NOT NULL)::int AS gifted
      FROM shop_items si LEFT JOIN shop_purchases sp ON sp.item_id=si.id GROUP BY si.id ORDER BY si.id`)).rows;
    const flags = (await db.query("SELECT key, enabled FROM feature_flags WHERE key IN ('coins','item-shop','gifting')")).rows;
    res.json({ rules: await economyRules(db), flags: Object.fromEntries(flags.map((f) => [f.key, f.enabled])), coins: totals, items: sales });
  });

  r.put('/admin/economy/rules', async (req, res) => {
    const u = admin(req);
    const b = parse(economyRulesSchema.extend({ reason: z.string().trim().min(3).max(300) }), req.body);
    const { reason, ...rules } = b;
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO settings(key,value) VALUES ('economy',$1) ON CONFLICT (key) DO UPDATE SET value=$1", [rules]);
      await audit(tx, u.id, 'economy.rules', 'settings:economy', { reason, after: rules });
    });
    res.json(rules);
  });

  r.post('/admin/coins/grant', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ username: z.string().min(2).max(40), amount: z.number().int().min(1).max(500), reason: z.string().trim().min(3).max(300) }), req.body);
    const t = (await db.query<{ id: string }>("SELECT id FROM users WHERE lower(username)=lower($1) AND kind='player'", [b.username])).rows[0];
    if (!t) throw notFound('Player');
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO coin_ledger(user_id,amount,origin,reason,idempotency_key) VALUES ($1,$2,'earned','support grant',$3)", [t.id, b.amount, `admin:${randomUUID()}`]);
      await audit(tx, u.id, 'coins.grant', `user:${t.id}`, { reason: b.reason, amount: b.amount });
    });
    res.status(201).json({ coins: await coinBalance(db, t.id) });
  });

  r.put('/admin/shop/:id', async (req, res) => {
    const u = admin(req);
    const id = parse(SLUG, req.params.id);
    const b = parse(z.object({ active: z.boolean(), priceCoins: z.number().int().positive().nullable(), priceMinor: z.number().int().positive().nullable(), reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE shop_items SET active=$2, price_coins=$3, price_minor=$4 WHERE id=$1', [id, b.active, b.priceCoins, b.priceMinor]);
      if (!up.rowCount) throw notFound('Item');
      await audit(tx, u.id, 'shop.item', `shop:${id}`, { reason: b.reason, active: b.active, priceCoins: b.priceCoins, priceMinor: b.priceMinor });
    });
    res.status(204).end();
  });

  /* ---------- TRN-007: sponsored events ---------- */

  /** Attach (or remove) a sponsor. The event is taken offline until a second admin approves the sponsorship. */
  r.put('/admin/events/:slug/sponsor', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ sponsorName: z.string().trim().min(2).max(80).nullable(), contractId: z.string().uuid().nullable(), reason: z.string().trim().min(3).max(300) }), req.body);
    if ((b.sponsorName === null) !== (b.contractId === null)) throw badRequest('A sponsor needs a contract, and a contract needs a sponsor name');
    await withTx(db, async (tx) => {
      if (b.contractId && !(await tx.query("SELECT 1 FROM contracts WHERE id=$1 AND kind='sponsor'", [b.contractId])).rowCount) throw badRequest('Pick a sponsor contract from the contracts register');
      const up = await tx.query(`UPDATE live_events SET sponsor_name=$2, sponsor_contract_id=$3, sponsor_set_by=$4, sponsor_approved_by=NULL, sponsor_approved_at=NULL,
        published=CASE WHEN $2::text IS NULL THEN published ELSE false END, updated_at=now() WHERE slug=$1 AND deleted_at IS NULL`, [req.params.slug, b.sponsorName, b.contractId, b.sponsorName ? u.id : null]);
      if (!up.rowCount) throw notFound('Event');
      await audit(tx, u.id, 'event.sponsor', `event:${req.params.slug}`, { reason: b.reason, sponsor: b.sponsorName, contractId: b.contractId });
    });
    res.json({ ok: true, published: b.sponsorName ? false : undefined });
  });

  /** A second admin approves: the contract must be signed and cover the event's dates. */
  r.post('/admin/events/:slug/sponsor/approve', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const e = (await tx.query(`SELECT e.id, e.sponsor_set_by, e.starts_at, e.ends_at, c.status, c.starts_at AS c_start, c.ends_at AS c_end FROM live_events e
        JOIN contracts c ON c.id=e.sponsor_contract_id WHERE e.slug=$1 AND e.deleted_at IS NULL FOR UPDATE OF e`, [req.params.slug])).rows[0];
      if (!e) throw notFound('Sponsored event');
      if (e.sponsor_set_by === u.id) throw forbidden('Another admin must approve a sponsorship you set up');
      if (e.status !== 'signed') throw conflict('The sponsor contract is not signed');
      if ((e.c_start && e.c_start > e.starts_at) || (e.c_end && new Date(e.c_end).getTime() + 86_400_000 < e.ends_at.getTime())) throw conflict('The contract does not cover the event dates');
      await tx.query('UPDATE live_events SET sponsor_approved_by=$2, sponsor_approved_at=now() WHERE id=$1', [e.id, u.id]);
      await audit(tx, u.id, 'event.sponsor.approve', `event:${req.params.slug}`, { reason: b.reason });
    });
    res.json({ ok: true });
  });

  return r;
}

/** Called before an event is published: a sponsored event needs an approved sponsorship (TRN-007). */
export async function assertSponsorReady(db: pg.Pool | pg.PoolClient, slug: string) {
  const e = (await db.query('SELECT sponsor_name, sponsor_approved_at FROM live_events WHERE slug=$1', [slug])).rows[0];
  if (e?.sponsor_name && !e.sponsor_approved_at) throw conflict('A sponsored event can be published only after another admin approves the sponsorship');
}
