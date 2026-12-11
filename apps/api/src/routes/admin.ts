import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth';
import { withTx } from '../db';
import { notFound, pagination, parse } from '../http';

/** Admin API (charter §26). Every write is audited; nothing is simulated. */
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
      `SELECT id, slug, title, status, source, featured, verification, updated_at, count(*) OVER()::int AS total FROM games
       WHERE ($1::text IS NULL OR status=$1) AND ($2::text IS NULL OR title ILIKE '%'||$2||'%') ORDER BY title LIMIT $3 OFFSET $4`,
      [q.status ?? null, q.q ?? null, q.limit, q.offset]);
    res.json({ items: out.rows, total: out.rows[0]?.total ?? 0 });
  });

  r.patch('/admin/games/:slug', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ status: z.enum(['draft', 'published', 'hidden', 'quarantined']).optional(), featured: z.boolean().optional(), reason: z.string().trim().min(3).max(300) }), req.body);
    const out = await withTx(db, async (tx) => {
      const before = await tx.query('SELECT slug, status, featured FROM games WHERE slug=$1 FOR UPDATE', [req.params.slug]);
      if (!before.rowCount) throw notFound('Game');
      const after = await tx.query('UPDATE games SET status=COALESCE($2,status), featured=COALESCE($3,featured), updated_at=now() WHERE slug=$1 RETURNING slug, status, featured', [req.params.slug, body.status ?? null, body.featured ?? null]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'game.update',$2,$3)", [actor.id, `game:${req.params.slug}`, { before: before.rows[0], after: after.rows[0], reason: body.reason }]);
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
