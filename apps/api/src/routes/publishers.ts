import { sharedProfile } from './innovation';
import { randomBytes } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, conflict, forbidden, hitQuota, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import {
  DISTRIBUTABLE, PARTNER_GAME_COLUMNS, PARTNER_LIMITS, PARTNER_SCOPES, PUBLISHER_TERMS_VERSION, WEBHOOK_EVENTS,
  countPartner, emitPartnerEvent, hashKey, isLocalOrigin, newKey, normaliseOrigin, partnerGame, sameHash, splitKey, webhookTarget,
} from '../services/partners';

const SLUG = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Use 3 to 40 lowercase letters, digits and dashes');
const GAME = z.string().regex(/^[a-z0-9-]{2,60}$/);
const REASON = z.string().trim().min(3).max(300);

interface Publisher { id: string; owner_id: string; slug: string; name: string; website: string; description: string; status: 'pending' | 'verified' | 'suspended'; status_reason: string | null; created_at: string }
interface PartnerReq extends Request { partner?: { publisher: Publisher; keyId: string; env: 'live' | 'sandbox'; scopes: string[] } }

/**
 * Publisher portal and distribution (MKT-006..010, FND-017). Publishers register, get scoped secret API keys (live keys
 * only once staff verify them; sandbox keys at once), list the sites allowed to embed, pick games whose rights allow
 * distribution, subscribe to signed webhooks and read daily counts. Everything is behind the 'publisher-portal' flag.
 */
export function publisherRoutes(db: pg.Pool) {
  const r = Router();
  const portalOn = async () => !!(await db.query("SELECT enabled FROM feature_flags WHERE key='publisher-portal'")).rows[0]?.enabled;
  const closed = () => new ApiError(404, 'not_found', 'The publisher portal is not open yet');

  async function mine(req: Request) {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw closed();
    const p = (await db.query<Publisher>('SELECT * FROM publishers WHERE owner_id=$1', [u.id])).rows[0];
    if (!p) throw notFound('Publisher account');
    return { u, p };
  }

  r.post('/publishers/register', rateLimit('pub-register', 5, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw closed();
    const b = parse(z.object({
      slug: SLUG, name: z.string().trim().min(2).max(60), description: z.string().trim().max(600).default(''),
      website: z.string().url().regex(/^https:\/\//, 'Use an https:// address').max(200), acceptTerms: z.literal(true),
    }), req.body);
    const me = (await db.query<{ age_band: string | null; managed_by: string | null }>('SELECT age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0]!;
    if (me.managed_by || me.age_band !== '18+') throw forbidden('Publisher accounts are for adults (18 and over) acting for a business');
    await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM publishers WHERE owner_id=$1', [u.id])).rowCount) throw conflict('You already have a publisher account');
      if ((await tx.query('SELECT 1 FROM publishers WHERE slug=$1', [b.slug])).rowCount) throw conflict('That name is taken');
      await tx.query('INSERT INTO publishers(owner_id,slug,name,website,description,terms_version) VALUES ($1,$2,$3,$4,$5,$6)', [u.id, b.slug, b.name, b.website, b.description, PUBLISHER_TERMS_VERSION]);
    });
    res.status(201).json({ slug: b.slug, status: 'pending' });
  });

  r.get('/publishers/me', async (req, res) => {
    const u = requirePlayer(req);
    const open = await portalOn();
    const p = (await db.query<Publisher>('SELECT * FROM publishers WHERE owner_id=$1', [u.id])).rows[0];
    if (!p) { res.json({ open, publisher: null, termsVersion: PUBLISHER_TERMS_VERSION, limits: PARTNER_LIMITS, scopes: PARTNER_SCOPES, events: WEBHOOK_EVENTS }); return; }
    const [keys, domains, games, hooks] = await Promise.all([
      db.query('SELECT id, name, prefix, environment, scopes, rate_per_min, created_at, last_used_at, revoked_at FROM publisher_keys WHERE publisher_id=$1 ORDER BY created_at DESC', [p.id]),
      db.query('SELECT origin FROM publisher_domains WHERE publisher_id=$1 ORDER BY origin', [p.id]),
      db.query(`SELECT g.slug, g.title, pg.added_at FROM publisher_games pg JOIN games g ON g.id=pg.game_id WHERE pg.publisher_id=$1 ORDER BY g.title`, [p.id]),
      db.query('SELECT id, url, events, active, failures, created_at FROM publisher_webhooks WHERE publisher_id=$1 ORDER BY created_at', [p.id]),
    ]);
    res.json({
      open, termsVersion: PUBLISHER_TERMS_VERSION, limits: PARTNER_LIMITS, scopes: PARTNER_SCOPES, events: WEBHOOK_EVENTS,
      publisher: { id: p.id, slug: p.slug, name: p.name, website: p.website, description: p.description, status: p.status, statusReason: p.status_reason, createdAt: p.created_at },
      keys: keys.rows, domains: domains.rows.map((d) => d.origin), games: games.rows, webhooks: hooks.rows,
    });
  });

  r.patch('/publishers/me', async (req, res) => {
    const { p } = await mine(req);
    const b = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), description: z.string().trim().max(600).optional(), website: z.string().url().regex(/^https:\/\//).max(200).optional() }), req.body);
    await db.query('UPDATE publishers SET name=COALESCE($2,name), description=COALESCE($3,description), website=COALESCE($4,website) WHERE id=$1', [p.id, b.name ?? null, b.description ?? null, b.website ?? null]);
    res.json({ ok: true });
  });

  // Keys: the full key is returned once. Live keys need a verified publisher.
  r.post('/publishers/me/keys', rateLimit('pub-keys', 10, 60_000), async (req, res) => {
    const { p } = await mine(req);
    const b = parse(z.object({ name: z.string().trim().min(1).max(40), environment: z.enum(['live', 'sandbox']), scopes: z.array(z.enum(PARTNER_SCOPES)).min(1) }), req.body);
    if (p.status === 'suspended') throw forbidden('This publisher account is suspended');
    if (b.environment === 'live' && p.status !== 'verified') throw new ApiError(409, 'not_verified', 'Live keys are available once we have verified your account. Use a sandbox key until then.');
    const n = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM publisher_keys WHERE publisher_id=$1 AND revoked_at IS NULL', [p.id])).rows[0]!.n;
    if (n >= PARTNER_LIMITS.keys) throw new ApiError(409, 'too_many', `At most ${PARTNER_LIMITS.keys} active keys`);
    const k = newKey(b.environment);
    const rate = b.environment === 'live' ? PARTNER_LIMITS.livePerMin : PARTNER_LIMITS.sandboxPerMin;
    const row = (await db.query('INSERT INTO publisher_keys(publisher_id,name,prefix,key_hash,environment,scopes,rate_per_min) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name, prefix, environment, scopes, rate_per_min, created_at',
      [p.id, b.name, k.prefix, k.hash, b.environment, [...new Set(b.scopes)], rate])).rows[0];
    res.status(201).json({ ...row, key: k.key });
  });

  r.delete('/publishers/me/keys/:id', async (req, res) => {
    const { p } = await mine(req);
    const id = parse(z.string().uuid(), req.params.id);
    const out = await db.query('UPDATE publisher_keys SET revoked_at=now() WHERE id=$1 AND publisher_id=$2 AND revoked_at IS NULL', [id, p.id]);
    if (!out.rowCount) throw notFound('Key');
    res.json({ ok: true });
  });

  r.put('/publishers/me/domains', async (req, res) => {
    const { p } = await mine(req);
    const b = parse(z.object({ origins: z.array(z.string().max(200)).max(PARTNER_LIMITS.domains) }), req.body);
    const origins: string[] = [];
    for (const o of b.origins) {
      const n = normaliseOrigin(o);
      if (!n) throw new ApiError(400, 'bad_origin', `"${o.slice(0, 80)}" is not a site address. Use https://example.com (no path), or http://localhost:port for testing.`);
      if (!origins.includes(n)) origins.push(n);
    }
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM publisher_domains WHERE publisher_id=$1', [p.id]);
      for (const o of origins) await tx.query('INSERT INTO publisher_domains(publisher_id,origin) VALUES ($1,$2)', [p.id, o]);
    });
    res.json({ origins });
  });

  /** Games a publisher can pick (rights allow distribution). */
  r.get('/publishers/catalogue', async (req, res) => {
    await mine(req);
    const out = await db.query(`SELECT g.slug, g.title, g.short_description, g.thumbnail_path, l.territories FROM games g JOIN licences l ON l.id=g.licence_id WHERE ${DISTRIBUTABLE} ORDER BY g.title`);
    res.json({ items: out.rows });
  });

  r.put('/publishers/me/games/:slug', async (req, res) => {
    const { p } = await mine(req);
    const slug = parse(GAME, req.params.slug);
    if (p.status === 'suspended') throw forbidden('This publisher account is suspended');
    const g = (await db.query<{ id: string }>(`SELECT g.id FROM games g JOIN licences l ON l.id=g.licence_id WHERE g.slug=$1 AND ${DISTRIBUTABLE}`, [slug])).rows[0];
    if (!g) throw new ApiError(409, 'not_distributable', 'This game is not available to partners (its rights do not allow it, or it is not public).');
    const n = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM publisher_games WHERE publisher_id=$1', [p.id])).rows[0]!.n;
    const cap = p.status === 'verified' ? PARTNER_LIMITS.games : PARTNER_LIMITS.sandboxGames;
    const has = (await db.query('SELECT 1 FROM publisher_games WHERE publisher_id=$1 AND game_id=$2', [p.id, g.id])).rowCount;
    if (!has && n >= cap) throw new ApiError(409, 'too_many', p.status === 'verified' ? `At most ${cap} games` : `Until we verify your account you can try up to ${cap} games`);
    await db.query('INSERT INTO publisher_games(publisher_id,game_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.id, g.id]);
    res.json({ ok: true });
  });
  r.delete('/publishers/me/games/:slug', async (req, res) => {
    const { p } = await mine(req);
    await db.query('DELETE FROM publisher_games WHERE publisher_id=$1 AND game_id=(SELECT id FROM games WHERE slug=$2)', [p.id, parse(GAME, req.params.slug)]);
    res.json({ ok: true });
  });

  // Webhooks: the signing secret is returned once.
  r.post('/publishers/me/webhooks', async (req, res) => {
    const { p } = await mine(req);
    const b = parse(z.object({ url: z.string().max(300), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) }), req.body);
    const t = await webhookTarget(b.url);
    if (!t.ok) throw new ApiError(400, 'bad_url', `Webhook address refused: ${t.reason}.`);
    const n = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM publisher_webhooks WHERE publisher_id=$1', [p.id])).rows[0]!.n;
    if (n >= PARTNER_LIMITS.webhooks) throw new ApiError(409, 'too_many', `At most ${PARTNER_LIMITS.webhooks} webhooks`);
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const row = (await db.query('INSERT INTO publisher_webhooks(publisher_id,url,secret,events) VALUES ($1,$2,$3,$4) RETURNING id, url, events, active, created_at', [p.id, t.url.toString(), secret, [...new Set(b.events)]])).rows[0];
    res.status(201).json({ ...row, secret });
  });
  r.delete('/publishers/me/webhooks/:id', async (req, res) => {
    const { p } = await mine(req);
    const out = await db.query('DELETE FROM publisher_webhooks WHERE id=$1 AND publisher_id=$2', [parse(z.string().uuid(), req.params.id), p.id]);
    if (!out.rowCount) throw notFound('Webhook');
    res.json({ ok: true });
  });
  /** Sandbox: send a test event now (MKT-009). */
  r.post('/publishers/me/webhooks/:id/test', rateLimit('pub-hook-test', 10, 60_000), async (req, res) => {
    const { p } = await mine(req);
    const w = (await db.query<{ id: string }>('SELECT id FROM publisher_webhooks WHERE id=$1 AND publisher_id=$2', [parse(z.string().uuid(), req.params.id), p.id])).rows[0];
    if (!w) throw notFound('Webhook');
    await db.query("UPDATE publisher_webhooks SET active=true, failures=0 WHERE id=$1", [w.id]);
    const d = (await db.query("INSERT INTO webhook_deliveries(webhook_id,event,payload) VALUES ($1,'test',$2) RETURNING id", [w.id, { event: 'test', at: new Date().toISOString() }])).rows[0];
    res.status(202).json({ deliveryId: d.id });
  });
  r.get('/publishers/me/webhooks/:id/deliveries', async (req, res) => {
    const { p } = await mine(req);
    const out = await db.query(`SELECT d.id, d.event, d.status, d.attempts, d.last_status, d.last_error, d.created_at, d.delivered_at FROM webhook_deliveries d
      JOIN publisher_webhooks w ON w.id=d.webhook_id WHERE w.id=$1 AND w.publisher_id=$2 ORDER BY d.created_at DESC LIMIT 50`, [parse(z.string().uuid(), req.params.id), p.id]);
    res.json({ items: out.rows });
  });

  /** Partner analytics in the portal: daily counts of embed loads, play starts and QR launches per game. */
  r.get('/publishers/me/analytics', async (req, res) => {
    const { p } = await mine(req);
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    const out = await db.query(`SELECT g.slug, s.kind, sum(s.n)::int AS n FROM partner_stats s JOIN games g ON g.id=s.game_id
      WHERE s.publisher_id=$1 AND s.day > CURRENT_DATE - $2::int GROUP BY g.slug, s.kind ORDER BY g.slug, s.kind`, [p.id, q.days]);
    res.json({ days: q.days, rows: out.rows, note: 'Counts come from embedding pages and are not verified.' });
  });

  // ---- Admin ----
  r.get('/admin/publishers', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    const out = await db.query(`SELECT p.id, p.slug, p.name, p.website, p.description, p.status, p.status_reason, p.created_at, u.username,
        (SELECT count(*)::int FROM publisher_keys k WHERE k.publisher_id=p.id AND k.revoked_at IS NULL) AS keys,
        (SELECT count(*)::int FROM publisher_games g WHERE g.publisher_id=p.id) AS games
      FROM publishers p JOIN users u ON u.id=p.owner_id ORDER BY (p.status='pending') DESC, p.created_at DESC LIMIT 200`);
    res.json({ items: out.rows });
  });
  r.post('/admin/publishers/:id/:action', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const action = parse(z.enum(['verify', 'suspend', 'reinstate']), req.params.action);
    const { reason } = parse(z.object({ reason: REASON }), req.body);
    const id = parse(z.string().uuid(), req.params.id);
    const to = action === 'suspend' ? 'suspended' : 'verified';
    const p = await withTx(db, async (tx) => {
      const before = (await tx.query<Publisher>('SELECT * FROM publishers WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!before) throw notFound('Publisher');
      if (action === 'reinstate' && before.status !== 'suspended') throw conflict('Only a suspended publisher can be reinstated');
      await tx.query('UPDATE publishers SET status=$2, status_reason=$3, reviewed_by=$4 WHERE id=$1', [id, to, reason, actor.id]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)", [actor.id, `publisher.${action}`, `publisher:${before.slug}`, { from: before.status, to, reason }]);
      await notify(tx, before.owner_id, { kind: 'publisher', title: to === 'verified' ? 'Your publisher account is verified' : 'Your publisher account is suspended', body: to === 'verified' ? 'You can now create live API keys.' : reason, link: '/publishers' });
      return before;
    });
    res.json({ slug: p.slug, status: to });
  });

  // ---- Partner API (MKT-008): server-to-server with a secret key; never from a browser. ----
  const partnerAuth = (scope: (typeof PARTNER_SCOPES)[number]) => async (req: PartnerReq, res: Response, next: NextFunction) => {
    try {
      if (!(await portalOn())) throw closed();
      const raw = req.header('x-api-key') ?? req.header('authorization')?.replace(/^Bearer\s+/i, '');
      const k = splitKey(raw);
      if (!k) throw new ApiError(401, 'invalid_key', 'Send your secret key in the X-Api-Key header');
      const row = (await db.query<{ id: string; key_hash: string; environment: 'live' | 'sandbox'; scopes: string[]; rate_per_min: number; revoked_at: string | null } & { p: Publisher }>(
        `SELECT k.id, k.key_hash, k.environment, k.scopes, k.rate_per_min, k.revoked_at, row_to_json(p.*) AS p FROM publisher_keys k JOIN publishers p ON p.id=k.publisher_id WHERE k.prefix=$1`, [k.prefix])).rows[0];
      if (!row || row.revoked_at || row.environment !== k.env || !sameHash(row.key_hash, hashKey(k.secret))) throw new ApiError(401, 'invalid_key', 'This key is not valid or was revoked');
      if (row.p.status === 'suspended') throw new ApiError(403, 'suspended', 'This publisher account is suspended');
      if (row.environment === 'live' && row.p.status !== 'verified') throw new ApiError(403, 'not_verified', 'Live keys work once the account is verified');
      if (!row.scopes.includes(scope)) throw new ApiError(403, 'scope', `This key does not have the ${scope} scope`);
      const hit = await hitQuota(`partner:${row.id}`, 60_000);
      res.setHeader('RateLimit-Limit', String(row.rate_per_min));
      res.setHeader('RateLimit-Remaining', String(Math.max(0, row.rate_per_min - hit.n)));
      if (hit.n > row.rate_per_min) { res.setHeader('Retry-After', String(Math.ceil(hit.resetMs / 1000))); throw new ApiError(429, 'rate_limited', 'Too many requests for this key'); }
      if (hit.n === 1) void db.query('UPDATE publisher_keys SET last_used_at=now() WHERE id=$1', [row.id]).catch(() => undefined);
      req.partner = { publisher: row.p, keyId: row.id, env: row.environment, scopes: row.scopes };
      res.setHeader('Cache-Control', 'private, no-store');
      next();
    } catch (e) { next(e); }
  };

  r.get('/partner/v1/games', partnerAuth('catalogue:read'), async (req: PartnerReq, res) => {
    const pub = req.partner!.publisher;
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10_000).default(0),
      language: z.string().regex(/^[a-z]{2}$/).optional(), updatedSince: z.string().datetime({ offset: true }).optional() }), req.query);
    const out = await db.query(`SELECT ${PARTNER_GAME_COLUMNS}, count(*) OVER()::int AS total FROM publisher_games pg JOIN games g ON g.id=pg.game_id JOIN licences l ON l.id=g.licence_id
      WHERE pg.publisher_id=$1 AND ${DISTRIBUTABLE} AND ($2::text IS NULL OR $2 = ANY(g.languages)) AND ($3::timestamptz IS NULL OR g.updated_at >= $3)
      ORDER BY g.title LIMIT $4 OFFSET $5`, [pub.id, q.language ?? null, q.updatedSince ?? null, q.limit, q.offset]);
    res.json({ items: out.rows.map((g) => partnerGame(g, pub.slug)), total: out.rows[0]?.total ?? 0, limit: q.limit, offset: q.offset, environment: req.partner!.env });
  });
  /** INN-008: a player's public profile summary, read with the code the player gave this partner. */
  r.get('/partner/v1/profiles/:code', partnerAuth('catalogue:read'), async (req: PartnerReq, res) => {
    const code = parse(z.string().regex(/^jp_[A-Za-z0-9_-]{24}$/), req.params.code);
    const profile = await sharedProfile(db, code);
    if (!profile) throw notFound('Profile');
    res.json(profile);
  });
  r.get('/partner/v1/games/:slug', partnerAuth('catalogue:read'), async (req: PartnerReq, res) => {
    const pub = req.partner!.publisher;
    const g = (await db.query(`SELECT ${PARTNER_GAME_COLUMNS}, g.description, g.how_to_play, g.controls FROM publisher_games pg JOIN games g ON g.id=pg.game_id JOIN licences l ON l.id=g.licence_id
      WHERE pg.publisher_id=$1 AND g.slug=$2 AND ${DISTRIBUTABLE}`, [pub.id, parse(GAME, req.params.slug)])).rows[0];
    if (!g) throw notFound('Game');
    res.json({ ...partnerGame(g, pub.slug), description: g.description, howToPlay: g.how_to_play, controls: g.controls });
  });
  r.get('/partner/v1/analytics', partnerAuth('analytics:read'), async (req: PartnerReq, res) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    const out = await db.query(`SELECT s.day, g.slug, s.kind, s.n FROM partner_stats s JOIN games g ON g.id=s.game_id WHERE s.publisher_id=$1 AND s.day > CURRENT_DATE - $2::int ORDER BY s.day, g.slug, s.kind`, [req.partner!.publisher.id, q.days]);
    res.json({ items: out.rows, note: 'Counts come from embedding pages and are not verified.' });
  });

  // ---- Embeds and QR launch (MKT-007, MKT-010): public, no secret. ----
  async function embeddable(publisherSlug: string) {
    if (!(await portalOn())) return null;
    const p = (await db.query<Publisher>("SELECT * FROM publishers WHERE slug=$1 AND status<>'suspended'", [publisherSlug])).rows[0];
    if (!p) return null;
    const origins = (await db.query<{ origin: string }>('SELECT origin FROM publisher_domains WHERE publisher_id=$1', [p.id])).rows.map((d) => d.origin);
    // Until verified, a publisher can only embed on its own computer (sandbox).
    return { p, origins: p.status === 'verified' ? origins : origins.filter(isLocalOrigin) };
  }
  r.get('/embed/:publisher', async (req, res) => {
    const e = await embeddable(parse(SLUG, req.params.publisher));
    if (!e) throw notFound('Embed');
    const games = await db.query(`SELECT ${PARTNER_GAME_COLUMNS} FROM publisher_games pg JOIN games g ON g.id=pg.game_id JOIN licences l ON l.id=g.licence_id WHERE pg.publisher_id=$1 AND ${DISTRIBUTABLE} ORDER BY g.title`, [e.p.id]);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ publisher: { slug: e.p.slug, name: e.p.name, sandbox: e.p.status !== 'verified' }, allowedOrigins: e.origins, games: games.rows.map((g) => partnerGame(g, e.p.slug)) });
  });
  r.post('/embed/:publisher/events', rateLimit('embed-events', 120, 60_000), async (req, res) => {
    const e = await embeddable(parse(SLUG, req.params.publisher));
    if (!e) throw notFound('Embed');
    const b = parse(z.object({ game: GAME, kind: z.enum(['embed_load', 'play_start', 'launch']) }), req.body);
    const g = (await db.query<{ id: string }>('SELECT g.id FROM publisher_games pg JOIN games g ON g.id=pg.game_id WHERE pg.publisher_id=$1 AND g.slug=$2', [e.p.id, b.game])).rows[0];
    if (!g) throw notFound('Game');
    await countPartner(db, e.p.id, g.id, b.kind);
    res.status(202).json({ ok: true });
  });

  return r;
}

/** Hook for game changes elsewhere (admin edits, releases): tells partners through webhooks. */
export { emitPartnerEvent };
