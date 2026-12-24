import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, notFound, pagination, parse } from '../http';
import { saveSetting } from './adminTools';
import { markReleased } from './groups';
import { badgeRules, badgeRulesSchema, loadSettings, rewardRules, rewardRulesSchema } from '../services/settings';
import { emitPartnerEvent } from '../services/partners';

/** Admin API (charter §26). Every write is audited; nothing is simulated. */
/** Languages a game can declare (GD-005): the site's languages plus other common ones. */
export const GAME_LANGUAGES = ['en', 'hi', 'gu', 'ar', 'es', 'fr', 'pt', 'de', 'it', 'ja', 'ko', 'zh', 'bn', 'ta', 'te', 'mr', 'ur', 'id', 'tr', 'ru'] as const;

export function adminRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const admin = (req: Request) => requireRole(req, 'admin');

  r.get('/admin/overview', async (req, res) => {
    staff(req);
    const out = await db.query(`SELECT
      (SELECT count(*) FROM users WHERE deleted_at IS NULL AND kind='player')::int AS players,
      (SELECT count(*) FROM users WHERE deleted_at IS NULL AND kind='guest')::int AS guests,
      (SELECT count(*) FROM games WHERE status='published')::int AS published_games,
      (SELECT count(*) FROM game_sessions WHERE started_at > now() - interval '1 day')::int AS sessions_24h,
      (SELECT count(*) FROM game_sessions WHERE status='finished' AND finished_at > now() - interval '1 day')::int AS finished_24h,
      (SELECT count(*) FROM game_sessions WHERE status='rejected' AND finished_at > now() - interval '1 day')::int AS rejected_24h,
      (SELECT count(*) FROM reports WHERE status='open')::int AS open_reports`);
    res.json(out.rows[0]);
  });

  r.get('/admin/games', async (req, res) => {
    staff(req);
    const q = parse(pagination.extend({ status: z.enum(['draft', 'published', 'hidden', 'quarantined']).optional(), q: z.string().max(80).optional() }), req.query);
    const out = await db.query(
      `SELECT id, slug, title, status, source, featured, verification, variants, hint_policy, languages, updated_at, count(*) OVER()::int AS total FROM games
       WHERE ($1::text IS NULL OR status=$1) AND ($2::text IS NULL OR title ILIKE '%'||$2||'%') AND slug<>'mini-maker' ORDER BY title LIMIT $3 OFFSET $4`,
      [q.status ?? null, q.q ?? null, q.limit, q.offset]);
    res.json({ items: out.rows, total: out.rows[0]?.total ?? 0 });
  });

  r.patch('/admin/games/:slug', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ status: z.enum(['draft', 'published', 'hidden', 'quarantined']).optional(), featured: z.boolean().optional(), languages: z.array(z.enum(GAME_LANGUAGES)).min(1).max(GAME_LANGUAGES.length).optional(), reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const before = await tx.query('SELECT slug, status, featured, languages, source, licence_id, provider_id FROM games WHERE slug=$1 FOR UPDATE', [req.params.slug]);
      if (!before.rowCount || req.params.slug === 'mini-maker') throw notFound('Game'); // the mini game player is never listed (STU-013)
      const g = before.rows[0];
      // Licence gate (LIC-002 foundation): third-party games cannot go live without a recorded licence; fixtures never.
      if (body.status === 'published' && g.source !== 'original') {
        if (g.provider_id === 'dev-fixture') throw new ApiError(409, 'fixture', 'Test fixture games can never be published');
        if (!g.licence_id) throw new ApiError(409, 'licence_required', 'Record a licence for this game before publishing it');
      }
      // PRV-005/LIC-002: a licence that has ended (or not started) can't be published, whatever the source.
      if (body.status === 'published' && g.licence_id) {
        const l = await tx.query("SELECT (expires_at IS NOT NULL AND expires_at < CURRENT_DATE) AS ended, (starts_at IS NOT NULL AND starts_at > CURRENT_DATE) AS early FROM licences WHERE id=$1", [g.licence_id]);
        if (l.rows[0]?.ended) throw new ApiError(409, 'licence_expired', 'This game\'s licence has ended. Renew it before publishing.');
        if (l.rows[0]?.early) throw new ApiError(409, 'licence_not_started', 'This game\'s licence has not started yet.');
      }
      const after = await tx.query(`UPDATE games SET status=COALESCE($2,status), featured=COALESCE($3,featured), languages=COALESCE($4::text[],languages), updated_at=now(),
        quarantine_reason=CASE WHEN COALESCE($2,status) = 'quarantined' THEN quarantine_reason END, quarantined_at=CASE WHEN COALESCE($2,status) = 'quarantined' THEN quarantined_at END
        WHERE slug=$1 RETURNING slug, status, featured, languages`, [req.params.slug, body.status ?? null, body.featured ?? null, body.languages ? [...new Set(body.languages)] : null]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'game.update',$2,$3)", [actor.id, `game:${req.params.slug}`, { before: before.rows[0], after: after.rows[0], reason: body.reason }]);
      // MKT-009: partners offering the game hear about it.
      const gid = (await tx.query<{ id: string }>('SELECT id FROM games WHERE slug=$1', [req.params.slug])).rows[0]!.id;
      if (before.rows[0].status === 'published' && after.rows[0].status !== 'published') await emitPartnerEvent(tx, 'game.removed', gid);
      else if (after.rows[0].status === 'published' && before.rows[0].status === 'published' && body.languages) await emitPartnerEvent(tx, 'game.updated', gid);
      if (before.rows[0].status === 'draft' && after.rows[0].status === 'published') {
        await markReleased(tx, (await tx.query<{ id: string }>('SELECT id FROM games WHERE slug=$1', [req.params.slug])).rows[0]!.id);
      }
      return after.rows[0];
    });
    res.json(out);
  });

  r.get('/admin/reports', async (req, res) => {
    staff(req);
    const q = parse(pagination.extend({ status: z.enum(['open', 'triaged', 'resolved', 'dismissed']).default('open') }), req.query);
    const out = await db.query(`SELECT r.id, g.slug, r.kind, r.message, r.status, r.created_at FROM reports r JOIN games g ON g.id=r.game_id WHERE r.status=$1 ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`, [q.status, q.limit, q.offset]);
    res.json({ items: out.rows });
  });

  r.patch('/admin/reports/:id', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ status: z.enum(['triaged', 'resolved', 'dismissed']) }), req.body);
    const id = parse(z.string().uuid(), req.params.id);
    const out = await withTx(db, async (tx) => {
      const u = await tx.query('UPDATE reports SET status=$2 WHERE id=$1 RETURNING id, status', [id, body.status]);
      if (!u.rowCount) throw notFound('Report');
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'report.update',$2,$3)", [actor.id, `report:${id}`, body]);
      return u.rows[0];
    });
    res.json(out);
  });

  r.get('/admin/flags', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query('SELECT key, enabled, description, updated_at FROM feature_flags ORDER BY key')).rows });
  });

  r.patch('/admin/flags/:key', async (req, res) => {
    const actor = admin(req);
    const body = parse(z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const u = await tx.query('UPDATE feature_flags SET enabled=$2, updated_at=now() WHERE key=$1 RETURNING key, enabled', [req.params.key, body.enabled]);
      if (!u.rowCount) throw notFound('Flag');
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'flag.update',$2,$3)", [actor.id, `flag:${req.params.key}`, body]);
      return u.rows[0];
    });
    res.json(out);
  });

  /** Homepage sections (DIS-009): order, title and visibility without a deploy. */
  r.get('/admin/homepage', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query('SELECT key, title, kind, config, sort, visible FROM homepage_sections ORDER BY sort, key')).rows });
  });

  r.patch('/admin/homepage/:key', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ title: z.string().trim().min(2).max(60).optional(), sort: z.number().int().min(0).max(10_000).optional(), visible: z.boolean().optional(), reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const before = await tx.query('SELECT key, title, sort, visible FROM homepage_sections WHERE key=$1 FOR UPDATE', [req.params.key]);
      if (!before.rowCount) throw notFound('Section');
      const after = await tx.query('UPDATE homepage_sections SET title=COALESCE($2,title), sort=COALESCE($3,sort), visible=COALESCE($4,visible) WHERE key=$1 RETURNING key, title, sort, visible',
        [req.params.key, body.title ?? null, body.sort ?? null, body.visible ?? null]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'homepage.update',$2,$3)", [actor.id, `section:${req.params.key}`, { before: before.rows[0], after: after.rows[0], reason: body.reason }]);
      return after.rows[0];
    });
    res.json(out);
  });

  /** Categories (SRC-002): create, rename, reorder; delete only when no game uses the category. */
  const categoryBody = z.object({ name: z.string().trim().min(2).max(40), description: z.string().trim().max(200).default(''), sort: z.number().int().min(0).max(10_000).default(100) });
  r.get('/admin/categories', async (req, res) => {
    staff(req);
    res.json({ items: (await db.query('SELECT c.slug, c.name, c.description, c.sort, (SELECT count(*)::int FROM game_categories gc WHERE gc.category_slug=c.slug) AS games FROM categories c ORDER BY c.sort, c.slug')).rows });
  });

  r.post('/admin/categories', async (req, res) => {
    const actor = staff(req);
    const body = parse(categoryBody.extend({ slug: z.string().regex(/^[a-z0-9-]{2,40}$/), reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const ins = await tx.query('INSERT INTO categories(slug,name,description,sort) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING slug, name, description, sort', [body.slug, body.name, body.description, body.sort]);
      if (!ins.rowCount) throw new ApiError(409, 'exists', 'A category with that slug already exists');
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'category.create',$2,$3)", [actor.id, `category:${body.slug}`, body]);
      return ins.rows[0];
    });
    res.status(201).json(out);
  });

  r.patch('/admin/categories/:slug', async (req, res) => {
    const actor = staff(req);
    const body = parse(categoryBody.partial().extend({ reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const before = await tx.query('SELECT slug, name, description, sort FROM categories WHERE slug=$1 FOR UPDATE', [req.params.slug]);
      if (!before.rowCount) throw notFound('Category');
      const after = await tx.query('UPDATE categories SET name=COALESCE($2,name), description=COALESCE($3,description), sort=COALESCE($4,sort) WHERE slug=$1 RETURNING slug, name, description, sort',
        [req.params.slug, body.name ?? null, body.description ?? null, body.sort ?? null]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'category.update',$2,$3)", [actor.id, `category:${req.params.slug}`, { before: before.rows[0], after: after.rows[0], reason: body.reason }]);
      return after.rows[0];
    });
    res.json(out);
  });

  r.delete('/admin/categories/:slug', async (req, res) => {
    const actor = admin(req);
    const body = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    await withTx(db, async (tx) => {
      const used = await tx.query('SELECT count(*)::int AS n FROM game_categories WHERE category_slug=$1', [req.params.slug]);
      if (used.rows[0].n > 0) throw new ApiError(409, 'in_use', `${used.rows[0].n} game(s) still use this category. Move them first.`);
      const del = await tx.query('DELETE FROM categories WHERE slug=$1 RETURNING slug, name', [req.params.slug]);
      if (!del.rowCount) throw notFound('Category');
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'category.delete',$2,$3)", [actor.id, `category:${req.params.slug}`, { deleted: del.rows[0], reason: body.reason }]);
    });
    res.status(204).end();
  });

  /** Badge rules (DIS-034): how long "new"/"updated" last and when a game counts as trending. */
  r.get('/admin/settings/badges', async (req, res) => {
    staff(req);
    res.json(badgeRules);
  });

  r.put('/admin/settings/badges', async (req, res) => {
    const actor = admin(req);
    const body = parse(badgeRulesSchema.extend({ reason: z.string().trim().min(3).max(300) }), req.body);
    const { reason, ...rules } = body;
    await withTx(db, (tx) => saveSetting(tx, 'badges', rules, actor.id, reason));
    await loadSettings(db);
    res.json(badgeRules);
  });

  /** Reward rules (GAM-013): XP amounts and anti-abuse caps. XP only; there is no cash value anywhere. */
  r.get('/admin/settings/rewards', async (req, res) => {
    staff(req);
    res.json(rewardRules);
  });

  r.put('/admin/settings/rewards', async (req, res) => {
    const actor = admin(req);
    const body = parse(rewardRulesSchema.extend({ reason: z.string().trim().min(3).max(300) }), req.body);
    const { reason, ...rules } = body;
    await withTx(db, (tx) => saveSetting(tx, 'rewards', rules, actor.id, reason));
    await loadSettings(db);
    res.json(rewardRules);
  });

  /** Reward ledger (GAM-013): every XP grant with its reason; filter by player or reason. Read-only. */
  r.get('/admin/ledger', async (req, res) => {
    admin(req);
    const q = parse(pagination.extend({ user: z.string().trim().max(60).optional(), reason: z.string().regex(/^[a-z_-]{2,30}$/).optional() }), req.query);
    const out = await db.query(`SELECT l.id, l.amount, l.reason, l.idempotency_key, l.created_at, u.username, u.kind, u.id AS user_id, count(*) OVER()::int AS total
      FROM reward_ledger l JOIN users u ON u.id=l.user_id
      WHERE ($3::text IS NULL OR u.username ILIKE $3 OR u.id::text = $3) AND ($4::text IS NULL OR l.reason = $4)
      ORDER BY l.id DESC LIMIT $1 OFFSET $2`, [q.limit, q.offset, q.user ?? null, q.reason ?? null]);
    const totals = await db.query("SELECT reason, sum(amount)::int AS xp, count(*)::int AS grants FROM reward_ledger WHERE created_at > now() - interval '7 days' GROUP BY reason ORDER BY xp DESC");
    res.json({ items: out.rows.map(({ total: _t, ...r }) => r), total: out.rows[0]?.total ?? 0, last7Days: totals.rows });
  });

  /** Email outbox: lets the owner see emails while running locally without an SMTP provider. Bodies are admin-only. */
  r.get('/admin/outbox', async (req, res) => {
    admin(req);
    const q = parse(pagination, req.query);
    const out = await db.query('SELECT id, to_addr, template, subject, body, transport, status, error, created_at, sent_at, count(*) OVER()::int AS total FROM email_outbox ORDER BY id DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]);
    res.json({ items: out.rows, total: out.rows[0]?.total ?? 0 });
  });

  r.get('/admin/audit', async (req, res) => {
    admin(req);
    const q = parse(pagination, req.query);
    const out = await db.query('SELECT a.id, a.action, a.target, a.details, a.created_at, u.username AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT $1 OFFSET $2', [q.limit, q.offset]);
    res.json({ items: out.rows });
  });

  /** Public feature flags (read-only) so clients can hide disabled features. */
  r.get('/flags', async (_req, res) => {
    res.json(Object.fromEntries((await db.query('SELECT key, enabled FROM feature_flags')).rows.map((f) => [f.key, f.enabled])));
  });

  return r;
}
