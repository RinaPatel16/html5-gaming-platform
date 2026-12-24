import express, { Router, type Request } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { BUILDS_DIR, checkBuild } from '../services/devbuilds';
import { notify } from '../services/engagement';
import { activeContract, MAX_ORDER_MINOR, MAX_PWYW_MULTIPLE, settle } from '../services/marketplace';
import { screenText } from '../services/moderation';
import { providerById } from '../services/payments';

type Role = 'owner' | 'admin' | 'developer' | 'viewer';
const RANK: Record<Role, number> = { viewer: 0, developer: 1, admin: 2, owner: 3 };
export const STORE_THEMES = ['classic', 'midnight', 'meadow', 'sunrise', 'arcade'] as const;
export const ASSET_MAX_MB = 25;
const ASSETS_DIR = join(BUILDS_DIR, 'assets');
const PRODUCT_COLUMNS = `p.id, p.kind, p.title, p.description, p.pricing, p.price_minor, p.suggested_minor, p.currency, p.licence, p.status, p.asset_bytes,
  s.slug AS studio_slug, s.name AS studio_name, s.store_theme, g.slug AS game_slug, g.thumbnail_path`;

/**
 * Marketplace (Phase 6 F): game and asset storefronts (MKT-001), creator storefronts with themes (MKT-002), pay what you
 * want with a minimum (MKT-003), multi-studio bundles with revenue shares (MKT-004) and versioned revenue-share
 * contracts with settlement and payouts (MKT-005). Behind the 'marketplace' flag, test payments only.
 */
export function marketplaceRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const storeOn = async () => {
    if (!(await db.query("SELECT enabled FROM feature_flags WHERE key='marketplace'")).rows[0]?.enabled) throw new ApiError(404, 'not_found', 'The store is not open yet');
  };
  const needRole = async (userId: string, studioId: string, min: Role) => {
    const role = (await db.query<{ role: Role }>('SELECT role FROM studio_members WHERE studio_id=$1 AND user_id=$2', [studioId, userId])).rows[0]?.role;
    if (!role) throw notFound('Studio');
    if (RANK[role] < RANK[min]) throw forbidden(`You need the ${min} role in this studio`);
    return role;
  };
  const productOf = async (id: string) => {
    const p = (await db.query('SELECT * FROM store_products WHERE id=$1', [parse(z.string().uuid(), id)])).rows[0];
    if (!p) throw notFound('Product');
    return p;
  };
  const admin = (req: Request) => requireRole(req, 'admin');

  /* ---------------- Public store ---------------- */
  r.get('/store', async (_req, res) => {
    await storeOn();
    const products = (await db.query(`SELECT ${PRODUCT_COLUMNS} FROM store_products p JOIN studios s ON s.id=p.studio_id LEFT JOIN games g ON g.id=p.game_id
      WHERE p.status='listed' ORDER BY p.created_at DESC LIMIT 100`)).rows;
    const bundles = (await db.query(`SELECT b.id, b.title, b.description, b.price_minor, b.currency,
        (SELECT json_agg(json_build_object('id', p.id, 'title', p.title, 'studio', s.name) ORDER BY p.title) FROM store_bundle_items i JOIN store_products p ON p.id=i.product_id JOIN studios s ON s.id=p.studio_id WHERE i.bundle_id=b.id) AS items
      FROM store_bundles b WHERE b.status='listed' ORDER BY b.created_at DESC`)).rows;
    res.json({ products, bundles, testMode: true });
  });
  r.get('/store/products/:id', async (req, res) => {
    await storeOn();
    const p = (await db.query(`SELECT ${PRODUCT_COLUMNS} FROM store_products p JOIN studios s ON s.id=p.studio_id LEFT JOIN games g ON g.id=p.game_id WHERE p.id=$1 AND p.status='listed'`, [parse(z.string().uuid(), req.params.id)])).rows[0];
    if (!p) throw notFound('Product');
    const owned = req.user ? !!(await db.query('SELECT 1 FROM store_entitlements WHERE user_id=$1 AND product_id=$2', [req.user.id, p.id])).rowCount : false;
    res.json({ ...p, owned });
  });
  r.get('/store/studios/:slug', async (req, res) => {
    await storeOn();
    const s = (await db.query('SELECT id, slug, name, store_theme, store_tagline FROM studios WHERE slug=$1', [parse(z.string().max(40), req.params.slug)])).rows[0];
    if (!s) throw notFound('Studio');
    const products = (await db.query(`SELECT ${PRODUCT_COLUMNS} FROM store_products p JOIN studios s ON s.id=p.studio_id LEFT JOIN games g ON g.id=p.game_id WHERE p.studio_id=$1 AND p.status='listed' ORDER BY p.created_at DESC`, [s.id])).rows;
    res.json({ slug: s.slug, name: s.name, theme: s.store_theme, tagline: s.store_tagline, products });
  });

  /** Checkout: adults only for money; a pay-what-you-want item with a zero minimum can be claimed free by any account. */
  r.post('/store/checkout', rateLimit('store-checkout', 10, 60_000), async (req, res) => {
    await storeOn();
    const u = requirePlayer(req);
    const b = parse(z.object({ productId: z.string().uuid().optional(), bundleId: z.string().uuid().optional(), amountMinor: z.number().int().min(0).max(MAX_ORDER_MINOR).optional() }).refine((x) => !!x.productId !== !!x.bundleId, 'Choose one product or bundle'), req.body);
    const item = b.productId
      ? (await db.query("SELECT id, title, pricing, price_minor, currency, studio_id FROM store_products WHERE id=$1 AND status='listed'", [b.productId])).rows[0]
      : (await db.query("SELECT id, title, 'fixed' AS pricing, price_minor, currency FROM store_bundles WHERE id=$1 AND status='listed'", [b.bundleId])).rows[0];
    if (!item) throw notFound('Product');
    let amount = item.price_minor as number;
    if (item.pricing === 'pwyw') {
      amount = b.amountMinor ?? item.price_minor;
      if (amount < item.price_minor) throw badRequest('That is below the minimum price');
      if (amount > Math.max(item.price_minor * MAX_PWYW_MULTIPLE, 10_000)) throw badRequest('That is more than this item accepts');
    } else if (b.amountMinor !== undefined && b.amountMinor !== amount) throw badRequest('This item has a fixed price');
    if (b.productId && (await db.query('SELECT 1 FROM store_entitlements WHERE user_id=$1 AND product_id=$2', [u.id, b.productId])).rowCount) throw conflict('You already own this');
    if (b.bundleId) {
      const missing = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM store_bundle_items i WHERE i.bundle_id=$1 AND NOT EXISTS (SELECT 1 FROM store_entitlements e WHERE e.user_id=$2 AND e.product_id=i.product_id)', [b.bundleId, u.id])).rows[0]!.n;
      if (!missing) throw conflict('You already own everything in this bundle');
    }
    const me = (await db.query<{ age_band: string | null; managed_by: string | null }>('SELECT age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0]!;
    if (me.managed_by) throw forbidden('Purchases are not available on child profiles');
    if (amount > 0 && me.age_band !== '18+') throw forbidden('Only adults can buy in the store. Ask a parent or guardian.');
    if (amount === 0) {
      // Free claim: no payment, nothing to split.
      await withTx(db, async (tx) => {
        const o = (await tx.query<{ id: string }>("INSERT INTO store_orders(user_id,product_id,amount_minor,currency,provider,provider_ref,status,test_mode,paid_at) VALUES ($1,$2,0,$3,'free',$4,'paid',false,now()) RETURNING id", [u.id, item.id, item.currency, `free_${randomUUID()}`])).rows[0]!;
        await tx.query('INSERT INTO store_entitlements(user_id,product_id,order_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [u.id, item.id, o.id]);
      });
      res.status(201).json({ owned: true });
      return;
    }
    const provider = providerById('test');
    if (!provider) throw new ApiError(503, 'unavailable', 'Payments are not set up yet');
    const ref = `test_store_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const o = (await db.query<{ id: string }>('INSERT INTO store_orders(user_id,product_id,bundle_id,amount_minor,currency,provider,provider_ref,test_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
      [u.id, b.productId ?? null, b.bundleId ?? null, amount, item.currency, provider.id, ref, provider.testMode])).rows[0]!;
    res.status(201).json({ orderId: o.id, checkoutUrl: `/checkout/test/${ref}`, amountMinor: amount, testMode: true });
  });

  r.get('/me/store', async (req, res) => {
    const u = requirePlayer(req);
    res.json({
      owned: (await db.query(`SELECT ${PRODUCT_COLUMNS}, e.granted_at FROM store_entitlements e JOIN store_products p ON p.id=e.product_id JOIN studios s ON s.id=p.studio_id LEFT JOIN games g ON g.id=p.game_id WHERE e.user_id=$1 ORDER BY e.granted_at DESC`, [u.id])).rows,
      orders: (await db.query(`SELECT so.id, so.amount_minor, so.currency, so.status, so.test_mode, so.created_at, COALESCE(p.title, b.title) AS title, pay.id AS payment_id
        FROM store_orders so LEFT JOIN store_products p ON p.id=so.product_id LEFT JOIN store_bundles b ON b.id=so.bundle_id LEFT JOIN payments pay ON pay.store_order_id=so.id WHERE so.user_id=$1 ORDER BY so.created_at DESC LIMIT 50`, [u.id])).rows,
    });
  });

  /** Asset pack download: owners only; the zip passed our file checks when it was uploaded. */
  r.get('/store/products/:id/download', async (req, res) => {
    const u = requirePlayer(req);
    const p = await productOf(req.params.id as string);
    if (p.kind !== 'asset-pack' || !p.asset_sha256) throw notFound('Download');
    const own = await db.query('SELECT 1 FROM store_entitlements WHERE user_id=$1 AND product_id=$2', [u.id, p.id]);
    const member = (await db.query('SELECT 1 FROM studio_members WHERE studio_id=$1 AND user_id=$2', [p.studio_id, u.id])).rowCount;
    if (!own.rowCount && !member) throw forbidden('Buy this asset pack to download it');
    const file = join(ASSETS_DIR, `${p.id}.zip`);
    if (!existsSync(file)) throw notFound('Download');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${p.title.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'assets'}.zip"`);
    res.send(readFileSync(file));
  });

  /* ---------------- Developer side ---------------- */
  r.get('/dev/studios/:id/store', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(z.string().uuid(), req.params.id);
    await needRole(u.id, id, 'viewer');
    const s = (await db.query('SELECT id, slug, name, store_theme, store_tagline FROM studios WHERE id=$1', [id])).rows[0];
    res.json({
      studio: s,
      contracts: (await db.query('SELECT id, version, platform_share_bp, hold_days, terms, status, accepted_at, created_at FROM revenue_contracts WHERE studio_id=$1 ORDER BY version DESC', [id])).rows,
      products: (await db.query(`SELECT p.*, g.slug AS game_slug, (SELECT count(*)::int FROM store_entitlements e WHERE e.product_id=p.id) AS owners FROM store_products p LEFT JOIN games g ON g.id=p.game_id WHERE p.studio_id=$1 ORDER BY p.created_at DESC`, [id])).rows,
      sales: (await db.query(`SELECT currency, COALESCE(sum(gross_minor),0)::int AS gross, COALESCE(sum(creator_minor),0)::int AS creator, COALESCE(sum(platform_minor),0)::int AS platform,
          COALESCE(sum(creator_minor) FILTER (WHERE payout_id IS NULL AND available_at <= now()),0)::int AS available, COALESCE(sum(creator_minor) FILTER (WHERE payout_id IS NULL AND available_at > now()),0)::int AS on_hold
        FROM revenue_lines WHERE studio_id=$1 GROUP BY currency`, [id])).rows,
      payouts: (await db.query('SELECT id, period_end, amount_minor, currency, lines, status, created_at FROM payouts WHERE studio_id=$1 ORDER BY period_end DESC', [id])).rows,
    });
  });
  r.put('/dev/studios/:id/store', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(z.string().uuid(), req.params.id);
    await needRole(u.id, id, 'admin');
    const b = parse(z.object({ theme: z.enum(STORE_THEMES), tagline: z.string().trim().max(140).default('') }), req.body);
    if (b.tagline && screenText(b.tagline, { under16: false }).hold) throw badRequest('Please keep the tagline free of links and contact details');
    await db.query('UPDATE studios SET store_theme=$2, store_tagline=$3 WHERE id=$1', [id, b.theme, b.tagline]);
    res.json({ ok: true });
  });

  const ProductBody = z.object({
    title: z.string().trim().min(3).max(80), description: z.string().trim().min(20).max(2000),
    pricing: z.enum(['fixed', 'pwyw']), priceMinor: z.number().int().min(0).max(MAX_ORDER_MINOR), suggestedMinor: z.number().int().min(0).max(MAX_ORDER_MINOR).nullable().default(null),
    currency: z.string().regex(/^[A-Z]{3}$/).default('INR'), licence: z.string().trim().max(2000).default(''),
  }).refine((p) => p.pricing === 'pwyw' || p.priceMinor > 0, 'A fixed price must be more than zero').refine((p) => p.suggestedMinor === null || (p.pricing === 'pwyw' && p.suggestedMinor >= p.priceMinor), 'A suggested price is for pay what you want and is at least the minimum');
  r.post('/dev/studios/:id/products', async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(z.string().uuid(), req.params.id);
    await needRole(u.id, id, 'admin');
    const b = parse(z.object({ kind: z.enum(['game', 'asset-pack']), gameSlug: z.string().regex(/^[a-z0-9-]{2,60}$/).optional() }).and(ProductBody), req.body);
    let gameId: string | null = null;
    if (b.kind === 'game') {
      gameId = (await db.query<{ game_id: string }>('SELECT dg.game_id FROM dev_games dg JOIN games g ON g.id=dg.game_id WHERE dg.studio_id=$1 AND g.slug=$2', [id, b.gameSlug ?? ''])).rows[0]?.game_id ?? null;
      if (!gameId) throw badRequest('Pick one of your studio\u2019s games');
    }
    if (b.kind === 'asset-pack' && b.licence.length < 20) throw badRequest('Say what buyers may do with the assets (at least 20 characters)');
    const screen = screenText(`${b.title}\n${b.description}`, { under16: false });
    if (screen.reasons.includes('strong language')) throw badRequest('Please reword the title or description');
    const row = await db.query('INSERT INTO store_products(studio_id,kind,game_id,title,description,pricing,price_minor,suggested_minor,currency,licence) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [id, b.kind, gameId, b.title, b.description, b.pricing, b.priceMinor, b.suggestedMinor, b.currency, b.licence]).catch((e) => {
      if ((e as { code?: string }).code === '23505') throw conflict('This game already has a store page');
      throw e;
    });
    res.status(201).json({ id: row.rows[0].id });
  });
  r.put('/dev/products/:id', async (req, res) => {
    const u = requirePlayer(req);
    const p = await productOf(req.params.id as string);
    await needRole(u.id, p.studio_id, 'admin');
    const b = parse(ProductBody, req.body);
    await db.query('UPDATE store_products SET title=$2, description=$3, pricing=$4, price_minor=$5, suggested_minor=$6, currency=$7, licence=$8, updated_at=now() WHERE id=$1',
      [p.id, b.title, b.description, b.pricing, b.priceMinor, b.suggestedMinor, b.currency, b.licence]);
    res.json({ ok: true });
  });
  r.post('/dev/products/:id/asset', rateLimit('dev-upload', 10, 60_000), express.raw({ type: ['application/zip', 'application/octet-stream'], limit: `${ASSET_MAX_MB + 1}mb` }), async (req, res) => {
    const u = requirePlayer(req);
    const p = await productOf(req.params.id as string);
    await needRole(u.id, p.studio_id, 'developer');
    if (p.kind !== 'asset-pack') throw badRequest('Only asset packs have a download');
    const zip = new Uint8Array(req.body as Buffer);
    // The same file checks as game builds, except that an asset pack needs no index.html.
    const { report } = checkBuild(zip);
    const fails = report.findings.filter((f) => f.level === 'fail' && f.code !== 'no-index');
    if (fails.length) { res.status(422).json({ ok: false, findings: fails }); return; }
    mkdirSync(ASSETS_DIR, { recursive: true });
    writeFileSync(join(ASSETS_DIR, `${p.id}.zip`), zip);
    const sha = createHash('sha256').update(zip).digest('hex');
    await db.query('UPDATE store_products SET asset_sha256=$2, asset_bytes=$3, updated_at=now() WHERE id=$1', [p.id, sha, zip.length]);
    res.json({ ok: true, files: report.files, bytes: zip.length });
  });
  r.post('/dev/products/:id/:action', async (req, res) => {
    parse(z.enum(['list', 'delist']), req.params.action);
    const u = requirePlayer(req);
    const p = await productOf(req.params.id as string);
    await needRole(u.id, p.studio_id, 'admin');
    if (req.params.action === 'list') {
      if (!(await activeContract(db, p.studio_id))) throw conflict('Accept a revenue-share contract before listing anything');
      if (p.kind === 'game' && !(await db.query("SELECT 1 FROM games WHERE id=$1 AND status='published'", [p.game_id])).rowCount) throw conflict('Release the game before listing it');
      if (p.kind === 'asset-pack' && !p.asset_sha256) throw conflict('Upload the asset pack first');
    } else if ((await db.query("SELECT 1 FROM store_bundle_items i JOIN store_bundles b ON b.id=i.bundle_id WHERE i.product_id=$1 AND b.status='listed'", [p.id])).rowCount) {
      throw conflict('This item is in a listed bundle; ask staff to take the bundle down first');
    }
    await db.query('UPDATE store_products SET status=$2, updated_at=now() WHERE id=$1', [p.id, req.params.action === 'list' ? 'listed' : 'delisted']);
    res.json({ ok: true });
  });
  r.post('/dev/contracts/:id/:action', async (req, res) => {
    parse(z.enum(['accept', 'decline']), req.params.action);
    const u = requirePlayer(req);
    const c = (await db.query("SELECT * FROM revenue_contracts WHERE id=$1 AND status='offered'", [parse(z.string().uuid(), req.params.id)])).rows[0];
    if (!c) throw notFound('Contract');
    await needRole(u.id, c.studio_id, 'owner');
    await withTx(db, async (tx) => {
      if (req.params.action === 'accept') {
        await tx.query("UPDATE revenue_contracts SET status='superseded' WHERE studio_id=$1 AND status='accepted'", [c.studio_id]);
        await tx.query("UPDATE revenue_contracts SET status='accepted', accepted_by=$2, accepted_at=now() WHERE id=$1", [c.id, u.id]);
      } else await tx.query("UPDATE revenue_contracts SET status='declined' WHERE id=$1", [c.id]);
      await audit(tx, u.id, `revenue-contract.${req.params.action}`, c.id, { studio: c.studio_id, version: c.version });
    });
    res.json({ ok: true });
  });

  /* ---------------- Staff ---------------- */
  r.get('/admin/marketplace', async (req, res) => {
    admin(req);
    res.json({
      enabled: !!(await db.query("SELECT enabled FROM feature_flags WHERE key='marketplace'")).rows[0]?.enabled,
      studios: (await db.query(`SELECT s.id, s.slug, s.name, (SELECT json_agg(json_build_object('id', c.id, 'version', c.version, 'shareBp', c.platform_share_bp, 'holdDays', c.hold_days, 'status', c.status) ORDER BY c.version DESC) FROM revenue_contracts c WHERE c.studio_id=s.id) AS contracts FROM studios s ORDER BY s.name LIMIT 200`)).rows,
      products: (await db.query("SELECT p.id, p.title, p.kind, p.status, p.price_minor, p.pricing, s.name AS studio FROM store_products p JOIN studios s ON s.id=p.studio_id WHERE p.status='listed' ORDER BY p.title")).rows,
      bundles: (await db.query('SELECT b.*, (SELECT json_agg(json_build_object(\'productId\', i.product_id, \'shareBp\', i.share_bp)) FROM store_bundle_items i WHERE i.bundle_id=b.id) AS items FROM store_bundles b ORDER BY b.created_at DESC')).rows,
      payouts: (await db.query('SELECT p.*, s.name AS studio FROM payouts p JOIN studios s ON s.id=p.studio_id ORDER BY p.created_at DESC LIMIT 100')).rows,
      orders: (await db.query(`SELECT so.id, so.amount_minor, so.currency, so.status, so.created_at, COALESCE(p.title, b.title) AS title, pay.id AS payment_id FROM store_orders so
        LEFT JOIN store_products p ON p.id=so.product_id LEFT JOIN store_bundles b ON b.id=so.bundle_id LEFT JOIN payments pay ON pay.store_order_id=so.id ORDER BY so.created_at DESC LIMIT 50`)).rows,
    });
  });
  r.post('/admin/studios/:id/contracts', async (req, res) => {
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ platformShareBp: z.number().int().min(0).max(10_000), holdDays: z.number().int().min(0).max(120).default(14), terms: z.string().trim().min(20).max(5000), reason: z.string().trim().min(3).max(300) }), req.body);
    const owner = (await db.query<{ user_id: string }>("SELECT user_id FROM studio_members WHERE studio_id=$1 AND role='owner'", [id])).rows[0];
    if (!owner) throw notFound('Studio');
    const c = await withTx(db, async (tx) => {
      await tx.query("UPDATE revenue_contracts SET status='superseded' WHERE studio_id=$1 AND status='offered'", [id]);
      const v = (await tx.query<{ v: number }>('SELECT COALESCE(max(version),0)+1 AS v FROM revenue_contracts WHERE studio_id=$1', [id])).rows[0]!.v;
      const row = (await tx.query<{ id: string }>('INSERT INTO revenue_contracts(studio_id,version,platform_share_bp,hold_days,terms,offered_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [id, v, b.platformShareBp, b.holdDays, b.terms, u.id])).rows[0]!;
      await audit(tx, u.id, 'revenue-contract.offer', row.id, { reason: b.reason, studio: id, version: v, platformShareBp: b.platformShareBp, holdDays: b.holdDays });
      return { id: row.id, version: v };
    });
    await notify(db, owner.user_id, { kind: 'developer', title: `Revenue-share contract version ${c.version} is ready`, body: 'Read and accept it in the developer portal before listing items in the store.', link: '/developers' });
    res.status(201).json(c);
  });
  r.post('/admin/bundles', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ title: z.string().trim().min(3).max(80), description: z.string().trim().max(1000).default(''), priceMinor: z.number().int().min(1).max(MAX_ORDER_MINOR), currency: z.string().regex(/^[A-Z]{3}$/).default('INR'),
      items: z.array(z.object({ productId: z.string().uuid(), shareBp: z.number().int().min(1).max(10_000) })).min(2).max(20), reason: z.string().trim().min(3).max(300) }), req.body);
    if (b.items.reduce((s, i) => s + i.shareBp, 0) !== 10_000) throw badRequest('Item shares must add up to 100%');
    if (new Set(b.items.map((i) => i.productId)).size !== b.items.length) throw badRequest('Each item can be in a bundle once');
    const ps = (await db.query("SELECT id, currency FROM store_products WHERE id=ANY($1) AND status='listed'", [b.items.map((i) => i.productId)])).rows;
    if (ps.length !== b.items.length) throw badRequest('Every item must be listed in the store');
    if (ps.some((p) => p.currency !== b.currency)) throw badRequest('Every item must use the bundle currency');
    const id = await withTx(db, async (tx) => {
      const row = (await tx.query<{ id: string }>('INSERT INTO store_bundles(title,description,price_minor,currency,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [b.title, b.description, b.priceMinor, b.currency, u.id])).rows[0]!;
      for (const i of b.items) await tx.query('INSERT INTO store_bundle_items(bundle_id,product_id,share_bp) VALUES ($1,$2,$3)', [row.id, i.productId, i.shareBp]);
      await audit(tx, u.id, 'bundle.create', row.id, { reason: b.reason, items: b.items });
      return row.id;
    });
    res.status(201).json({ id });
  });
  r.post('/admin/bundles/:id/:action', async (req, res) => {
    parse(z.enum(['list', 'delist']), req.params.action);
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    if (req.params.action === 'list') {
      const bad = (await db.query("SELECT 1 FROM store_bundle_items i JOIN store_products p ON p.id=i.product_id WHERE i.bundle_id=$1 AND p.status<>'listed'", [id])).rowCount;
      if (bad) throw conflict('Every item must still be listed');
    }
    const up = await db.query('UPDATE store_bundles SET status=$2 WHERE id=$1', [id, req.params.action === 'list' ? 'listed' : 'delisted']);
    if (!up.rowCount) throw notFound('Bundle');
    await audit(db, u.id, `bundle.${req.params.action}`, id, { reason });
    res.json({ ok: true });
  });
  r.post('/admin/settlements', async (req, res) => {
    const u = admin(req);
    const b = parse(z.object({ periodEnd: z.string().date(), reason: z.string().trim().min(3).max(300) }), req.body);
    if (b.periodEnd > new Date().toISOString().slice(0, 10)) throw badRequest('A settlement can only cover dates that have passed');
    const made = await withTx(db, async (tx) => {
      const m = await settle(tx, b.periodEnd, u.id);
      await audit(tx, u.id, 'settlement.run', b.periodEnd, { reason: b.reason, payouts: m.length });
      return m;
    });
    res.json({ payouts: made });
  });
  r.post('/admin/payouts/:id/:action', async (req, res) => {
    parse(z.enum(['approve', 'hold', 'mark-paid']), req.params.action);
    const u = admin(req);
    const id = parse(z.string().uuid(), req.params.id);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const p = (await db.query('SELECT * FROM payouts WHERE id=$1', [id])).rows[0];
    if (!p) throw notFound('Payout');
    const next = { approve: 'approved', hold: 'held', 'mark-paid': 'paid-test' }[req.params.action as 'approve' | 'hold' | 'mark-paid'];
    if (req.params.action === 'mark-paid') {
      if (p.status !== 'approved') throw conflict('Approve the payout first');
      // No payout provider exists: only test payouts can be marked paid, and no money moves.
      if (!providerById('test')) throw new ApiError(503, 'unavailable', 'Payouts need an approved payout provider');
    }
    if (req.params.action === 'approve' && p.created_by === u.id) throw forbidden('Someone else must approve this payout');
    await db.query('UPDATE payouts SET status=$2, approved_by=CASE WHEN $2=\'approved\' THEN $3 ELSE approved_by END WHERE id=$1', [id, next, u.id]);
    await audit(db, u.id, `payout.${req.params.action}`, id, { reason });
    res.json({ ok: true, status: next });
  });

  return r;
}
