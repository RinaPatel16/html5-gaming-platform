import { scopeSql } from '../services/rights';
import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requireUser } from '../auth';
import { notifyFollowers } from './groups';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { recommendationsFor } from '../services/recommendations';
import { GAME_COLUMNS, ratingSummary, toCard } from './games';

const slug = z.string().regex(/^[a-z0-9-]{2,60}$/);
const device = z.enum(['desktop', 'mobile', 'tablet']).optional();
const reason = z.string().trim().min(3).max(300);
const localLink = z.string().regex(/^\/(?!\/)[A-Za-z0-9/_?=&.-]*$/, 'Links must be site paths like /games/puzzle').max(200); // no protocol-relative //host

/** DIS-027: a game may sit in a licensed collection only under a current third-party licence that allows commercial use. */
const LICENSED = `EXISTS (SELECT 1 FROM licences l WHERE l.id=g.licence_id AND l.source <> 'original' AND l.commercial_use AND (l.expires_at IS NULL OR l.expires_at >= CURRENT_DATE))`;

async function collectionView(db: pg.Pool, s: string, includeHidden = false, scope = 'TRUE') {
  const c = await db.query('SELECT id, slug, title, description, kind, visible, sort, licensed_only FROM collections WHERE slug=$1 AND deleted_at IS NULL', [s]);
  const row = c.rows[0];
  if (!row || (!row.visible && !includeHidden)) throw notFound('Collection');
  const games = await db.query(`SELECT ${GAME_COLUMNS}, cg.note, (SELECT json_build_object('owner', l.owner, 'provenance', l.provenance) FROM licences l WHERE l.id=g.licence_id) AS licence
    FROM collection_games cg JOIN games g ON g.id=cg.game_id
    WHERE cg.collection_id=$1 AND g.status='published' AND ${scope} ${row.licensed_only ? `AND ${LICENSED}` : ''} ORDER BY cg.sort, g.title`, [row.id]);
  return { slug: row.slug, title: row.title, description: row.description, kind: row.kind, visible: row.visible, sort: row.sort, licensedOnly: row.licensed_only,
    games: games.rows.map((g) => ({ ...toCard(g), note: g.note, ...(row.licensed_only ? { licensedFrom: g.licence?.owner ?? null } : {}) })) };
}

/** Discovery (Phase 3 batch B): collections, series, banners, ratings, recommendations and their admin. */
export function discoveryRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  r.get('/collections', async (req, res) => {
    const { licensed } = parse(z.object({ licensed: z.enum(['0', '1']).optional() }), req.query);
    const out = await db.query(`SELECT c.slug, c.title, c.description, c.kind, c.licensed_only AS "licensedOnly", count(g.id)::int AS games FROM collections c
      LEFT JOIN collection_games cg ON cg.collection_id=c.id LEFT JOIN games g ON g.id=cg.game_id AND g.status='published' AND ${await scopeSql(db, req)} AND (NOT c.licensed_only OR ${LICENSED})
      WHERE c.visible AND c.deleted_at IS NULL ${licensed === '1' ? 'AND c.licensed_only' : licensed === '0' ? 'AND NOT c.licensed_only' : ''} GROUP BY c.id ORDER BY c.sort, c.title`);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ items: out.rows });
  });

  r.get('/collections/:slug', async (req, res) => {
    res.json(await collectionView(db, parse(slug, req.params.slug), false, await scopeSql(db, req)));
  });

  /** Series pages (DIS-038). */
  r.get('/series/:slug', async (req, res) => {
    const s = await db.query('SELECT slug, title, description FROM series WHERE slug=$1', [parse(slug, req.params.slug)]);
    if (!s.rows[0]) throw notFound('Series');
    const games = await db.query(`SELECT ${GAME_COLUMNS} FROM games g WHERE g.series=$1 AND g.status='published' ORDER BY g.release_date, g.title`, [s.rows[0].slug]);
    res.json({ ...s.rows[0], games: games.rows.map(toCard) });
  });

  /** Active promotional banners (DIS-011). Internal promotions only; never ads. */
  r.get('/banners', async (_req, res) => {
    const out = await db.query('SELECT id, title, body, link FROM banners WHERE deleted_at IS NULL AND visible AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) ORDER BY sort, created_at DESC LIMIT 3');
    res.json({ items: out.rows });
  });

  /** Like or dislike (GD-016). Only players who have finished the game can rate it, so ratings are "verified". */
  r.put('/games/:slug/rating', rateLimit('rating', 30, 60_000), async (req, res) => {
    const user = requireUser(req);
    const { value } = parse(z.object({ value: z.union([z.literal(1), z.literal(-1), z.literal(0)]) }), req.body);
    const g = await db.query<{ id: string }>("SELECT id FROM games WHERE slug=$1 AND status='published'", [parse(slug, req.params.slug)]);
    const game = g.rows[0];
    if (!game) throw notFound('Game');
    const played = await db.query("SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' LIMIT 1", [user.id, game.id]);
    if (!played.rowCount) throw new ApiError(403, 'play_first', 'Finish a game first, then tell us what you think.');
    if (value === 0) await db.query('DELETE FROM game_ratings WHERE user_id=$1 AND game_id=$2', [user.id, game.id]);
    else await db.query('INSERT INTO game_ratings(user_id,game_id,value) VALUES ($1,$2,$3) ON CONFLICT (user_id,game_id) DO UPDATE SET value=$3, updated_at=now()', [user.id, game.id, value]);
    const sum = await db.query<{ likes: number; dislikes: number }>('SELECT count(*) FILTER (WHERE value=1)::int AS likes, count(*) FILTER (WHERE value=-1)::int AS dislikes FROM game_ratings WHERE game_id=$1', [game.id]);
    res.json({ myRating: value, rating: ratingSummary(sum.rows[0]!.likes, sum.rows[0]!.dislikes) });
  });

  /** Personal recommendations (REC-001 / DIS-015). */
  r.get('/recommendations', rateLimit('recs', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ device, limit: z.coerce.number().int().min(1).max(24).default(12) }), req.query);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await recommendationsFor(db, req.user?.id, q.device, q.limit, await scopeSql(db, req)));
  });

  /** Personalisation controls (REC-002): turn off, or reset so earlier play is ignored. */
  r.get('/me/personalisation', async (req, res) => {
    const u = requireUser(req);
    const row = (await db.query('SELECT personalised, personalisation_reset_at FROM users WHERE id=$1', [u.id])).rows[0];
    res.json({ personalised: row.personalised, resetAt: row.personalisation_reset_at });
  });
  r.put('/me/personalisation', async (req, res) => {
    const u = requireUser(req);
    const { personalised } = parse(z.object({ personalised: z.boolean() }), req.body);
    await db.query('UPDATE users SET personalised=$2 WHERE id=$1', [u.id, personalised]);
    res.json({ personalised });
  });
  r.post('/me/personalisation/reset', async (req, res) => {
    const u = requireUser(req);
    await db.query('UPDATE users SET personalisation_reset_at=now() WHERE id=$1', [u.id]);
    res.status(204).end();
  });

  /** Responsible disclosure (SEC-014): anyone can report a security problem; only admins can read reports. */
  r.post('/security-reports', rateLimit('security-report', 5, 60 * 60_000), async (req, res) => {
    const body = parse(z.object({ summary: z.string().trim().min(5).max(200), details: z.string().trim().min(20).max(10_000), contact: z.string().trim().max(200).optional() }), req.body);
    const out = await db.query<{ id: string }>('INSERT INTO security_reports(summary,details,contact) VALUES ($1,$2,$3) RETURNING id', [body.summary, body.details, body.contact || null]);
    res.status(201).json({ id: out.rows[0]!.id, message: 'Thank you. We read every report and will reply if you left a way to contact you.' });
  });
  r.get('/admin/security-reports', async (req, res) => {
    requireRole(req, 'admin');
    res.json({ items: (await db.query('SELECT * FROM security_reports ORDER BY id DESC LIMIT 100')).rows });
  });

  /* ---------- Admin: collections, banners, update notes, media (audited, reason required) ---------- */
  r.get('/admin/collections', async (req, res) => {
    staff(req);
    const out = await db.query('SELECT slug FROM collections WHERE deleted_at IS NULL ORDER BY sort, title');
    res.json({ items: await Promise.all(out.rows.map((c) => collectionView(db, c.slug, true))) });
  });

  const collectionFields = { title: z.string().trim().min(2).max(80), description: z.string().trim().max(300), kind: z.enum(['editor-picks', 'playlist']), visible: z.boolean(), sort: z.number().int().min(0).max(10000), licensedOnly: z.boolean() };
  const collectionBody = z.object({ ...collectionFields, description: collectionFields.description.default(''), kind: collectionFields.kind.default('playlist'), visible: collectionFields.visible.default(true), sort: collectionFields.sort.default(100), licensedOnly: collectionFields.licensedOnly.default(false) });
  // PATCH changes only the fields sent (no defaults, so an edit never resets visibility or order).
  const collectionPatch = z.object(collectionFields).partial();
  r.post('/admin/collections', async (req, res) => {
    const actor = staff(req);
    const body = parse(collectionBody.extend({ slug, reason }), req.body);
    await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO collections(slug,title,description,kind,visible,sort,licensed_only) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (slug) DO NOTHING', [body.slug, body.title, body.description, body.kind, body.visible, body.sort, body.licensedOnly]);
      if (!ins.rowCount) throw new ApiError(409, 'exists', 'A collection with that address already exists (check the trash if it was deleted)');
      await audit(tx, actor.id, 'collection.create', `collection:${body.slug}`, { reason: body.reason, title: body.title });
    });
    res.status(201).json(await collectionView(db, body.slug, true));
  });

  r.patch('/admin/collections/:slug', async (req, res) => {
    const actor = staff(req);
    const s = parse(slug, req.params.slug);
    const body = parse(collectionPatch.extend({ reason, games: z.array(z.object({ slug, note: z.string().trim().max(200).default('') })).max(48).optional() }), req.body);
    await withTx(db, async (tx) => {
      const c = await tx.query<{ id: string }>('SELECT id FROM collections WHERE slug=$1 AND deleted_at IS NULL FOR UPDATE', [s]);
      const id = c.rows[0]?.id;
      if (!id) throw notFound('Collection');
      const { reason: why, games, ...fields } = body;
      const COLS: Record<string, string> = { title: 'title', description: 'description', kind: 'kind', visible: 'visible', sort: 'sort', licensedOnly: 'licensed_only' };
      for (const [k, v] of Object.entries(fields)) if (v !== undefined && COLS[k]) await tx.query(`UPDATE collections SET ${COLS[k]}=$2, updated_at=now() WHERE id=$1`, [id, v]);
      const licensedOnly = (await tx.query<{ l: boolean }>('SELECT licensed_only AS l FROM collections WHERE id=$1', [id])).rows[0]!.l;
      if (licensedOnly) {
        const slugs = games ? games.map((g) => g.slug) : (await tx.query<{ slug: string }>('SELECT g.slug FROM collection_games cg JOIN games g ON g.id=cg.game_id WHERE cg.collection_id=$1', [id])).rows.map((x) => x.slug);
        const bad = (await tx.query<{ slug: string }>(`SELECT g.slug FROM games g WHERE g.slug = ANY($1) AND NOT ${LICENSED}`, [slugs])).rows.map((x) => x.slug);
        if (bad.length) throw new ApiError(400, 'not_licensed', `These games have no current third-party licence for commercial use: ${bad.join(', ')}`);
      }
      if (games) {
        const found = await tx.query<{ id: string; slug: string }>("SELECT id, slug FROM games WHERE slug = ANY($1) AND status='published'", [games.map((g) => g.slug)]);
        const ids = new Map(found.rows.map((g) => [g.slug, g.id]));
        const missing = games.filter((g) => !ids.has(g.slug)).map((g) => g.slug);
        if (missing.length) throw badRequest(`Unknown or unpublished games: ${missing.join(', ')}`);
        await tx.query('DELETE FROM collection_games WHERE collection_id=$1', [id]);
        for (const [i, g] of games.entries()) await tx.query('INSERT INTO collection_games(collection_id,game_id,sort,note) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, ids.get(g.slug), i, g.note]);
      }
      await audit(tx, actor.id, 'collection.update', `collection:${s}`, { reason: why, fields, games: games?.map((g) => g.slug) });
    });
    res.json(await collectionView(db, s, true));
  });

  r.delete('/admin/collections/:slug', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const s = parse(slug, req.params.slug);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const del = await tx.query('UPDATE collections SET deleted_at=now(), deleted_by=$2 WHERE slug=$1 AND deleted_at IS NULL RETURNING title', [s, actor.id]);
      if (!del.rowCount) throw notFound('Collection');
      await audit(tx, actor.id, 'collection.delete', `collection:${s}`, { reason: body.reason, title: del.rows[0].title });
    });
    res.status(204).end();
  });

  const bannerBody = z.object({ title: z.string().trim().min(2).max(80), body: z.string().trim().max(200).default(''), link: localLink.nullable().default(null), startsAt: z.iso.datetime().optional(), endsAt: z.iso.datetime().nullable().optional(), visible: z.boolean().default(true), sort: z.number().int().min(0).max(10000).default(100) });
  r.get('/admin/banners', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query('SELECT *, (visible AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())) AS live FROM banners WHERE deleted_at IS NULL ORDER BY sort, created_at DESC')).rows });
  });
  r.post('/admin/banners', async (req, res) => {
    const actor = staff(req);
    const b = parse(bannerBody.extend({ reason }), req.body);
    if (b.endsAt && b.startsAt && b.endsAt <= b.startsAt) throw badRequest('The end must be after the start');
    const out = await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO banners(title,body,link,starts_at,ends_at,visible,sort) VALUES ($1,$2,$3,COALESCE($4::timestamptz, now()),$5,$6,$7) RETURNING *', [b.title, b.body, b.link, b.startsAt ?? null, b.endsAt ?? null, b.visible, b.sort]);
      await audit(tx, actor.id, 'banner.create', `banner:${ins.rows[0].id}`, { reason: b.reason, title: b.title });
      return ins.rows[0];
    });
    res.status(201).json(out);
  });
  r.patch('/admin/banners/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(bannerBody.partial().extend({ reason }), req.body);
    const map: Record<string, string> = { title: 'title', body: 'body', link: 'link', startsAt: 'starts_at', endsAt: 'ends_at', visible: 'visible', sort: 'sort' };
    const out = await withTx(db, async (tx) => {
      const cur = await tx.query('SELECT * FROM banners WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!cur.rows[0]) throw notFound('Banner');
      const { reason: why, ...fields } = b;
      for (const [k, v] of Object.entries(fields)) if (v !== undefined && map[k]) await tx.query(`UPDATE banners SET ${map[k]}=$2 WHERE id=$1`, [id, v]);
      await audit(tx, actor.id, 'banner.update', `banner:${id}`, { reason: why, fields });
      return (await tx.query('SELECT * FROM banners WHERE id=$1', [id])).rows[0];
    });
    res.json(out);
  });
  r.delete('/admin/banners/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const del = await tx.query('UPDATE banners SET deleted_at=now(), deleted_by=$2 WHERE id=$1 AND deleted_at IS NULL RETURNING title', [id, actor.id]);
      if (!del.rowCount) throw notFound('Banner');
      await audit(tx, actor.id, 'banner.delete', `banner:${id}`, { reason: body.reason, title: del.rows[0].title });
    });
    res.status(204).end();
  });

  /** Publish update notes for a game (GD-017). */
  r.post('/admin/games/:slug/updates', async (req, res) => {
    const actor = staff(req);
    const s = parse(slug, req.params.slug);
    const body = parse(z.object({ version: z.string().trim().regex(/^[0-9A-Za-z.\-]{1,20}$/), notes: z.string().trim().min(3).max(1000), reason }), req.body);
    const out = await withTx(db, async (tx) => {
      const g = await tx.query<{ id: string }>('SELECT id FROM games WHERE slug=$1', [s]);
      if (!g.rows[0]) throw notFound('Game');
      const ins = await tx.query('INSERT INTO game_updates(game_id,version,notes) VALUES ($1,$2,$3) ON CONFLICT (game_id,version) DO NOTHING RETURNING version, notes, published_at', [g.rows[0].id, body.version, body.notes]);
      if (!ins.rowCount) throw new ApiError(409, 'exists', 'That version already has notes');
      await tx.query('UPDATE games SET updated_at=now() WHERE id=$1', [g.rows[0].id]); // a real update, so the "updated" badge is earned
      await audit(tx, actor.id, 'game.update_notes', `game:${s}`, { reason: body.reason, version: body.version });
      await notifyFollowers(tx, g.rows[0].id, 'update', `Version ${body.version}: ${body.notes.slice(0, 200)}`); // GD-018
      return ins.rows[0];
    });
    res.status(201).json(out);
  });

  /** Add a trailer (GD-003). Trailers are self-hosted on the games origin (the portal CSP only allows media from there). */
  r.put('/admin/games/:slug/trailer', async (req, res) => {
    const actor = staff(req);
    const s = parse(slug, req.params.slug);
    const body = parse(z.object({ url: z.string().regex(/^\/[a-z0-9-]+\/media\/[a-z0-9-]+\.(mp4|webm)$/, 'Use a games-origin media path like /glowworm/media/trailer.webm').nullable(), alt: z.string().trim().min(3).max(200).default('Gameplay trailer'), reason }), req.body);
    await withTx(db, async (tx) => {
      const g = await tx.query<{ id: string }>('SELECT id FROM games WHERE slug=$1', [s]);
      if (!g.rows[0]) throw notFound('Game');
      await tx.query("DELETE FROM game_media WHERE game_id=$1 AND kind='trailer'", [g.rows[0].id]);
      if (body.url) await tx.query("INSERT INTO game_media(game_id,kind,path,alt) VALUES ($1,'trailer',$2,$3)", [g.rows[0].id, body.url, body.alt]);
      await audit(tx, actor.id, 'game.trailer', `game:${s}`, { reason: body.reason, url: body.url });
    });
    res.status(204).end();
  });

  return r;
}
