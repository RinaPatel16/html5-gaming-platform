import { Router, type Request, type Response } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse } from '../http';
import { badgeRulesSchema, loadSettings, rewardRulesSchema } from '../services/settings';

const reason = z.string().trim().min(3).max(300);
const SETTINGS: Record<string, z.ZodType> = { badges: badgeRulesSchema, rewards: rewardRulesSchema };
type Tx = pg.PoolClient;
const audit = (tx: Tx | pg.Pool, actor: string, action: string, target: string, details: object) =>
  tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

/** Save a setting and record the version in its history (ADM-009). Callers validate the value first. */
export async function saveSetting(tx: Tx, key: string, value: unknown, actorId: string, why: string, rolledBackFrom: number | null = null) {
  const before = await tx.query("SELECT value FROM settings WHERE key=$1 FOR UPDATE", [key]);
  await tx.query('INSERT INTO settings(key,value,updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', [key, value]);
  const h = await tx.query<{ id: string }>('INSERT INTO settings_history(key,value,actor_id,reason,rolled_back_from) VALUES ($1,$2,$3,$4,$5) RETURNING id', [key, value, actorId, why, rolledBackFrom]);
  await audit(tx, actorId, rolledBackFrom ? 'settings.rollback' : 'settings.update', `settings:${key}`, { before: before.rows[0]?.value ?? null, after: value, reason: why, version: Number(h.rows[0]!.id), rolledBackFrom });
}

/** CSV with a UTF-8 BOM so Excel opens it correctly; cells that start like a formula are neutralised (CSV injection). */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** Datasets staff can export. Personal data stays out unless the dataset needs it; exports are audited. */
const EXPORTS: Record<string, { admin: boolean; columns: string[]; sql: string }> = {
  games: { admin: false, columns: ['slug', 'title', 'status', 'source', 'featured', 'verification', 'variants', 'plays_7d', 'updated_at'],
    sql: `SELECT g.slug, g.title, g.status, g.source, g.featured, g.verification, array_to_string(g.variants, ' ') AS variants,
            (SELECT count(*) FROM game_sessions s WHERE s.game_id=g.id AND s.started_at > now() - interval '7 days')::int AS plays_7d, g.updated_at
          FROM games g ORDER BY g.title` },
  reports: { admin: false, columns: ['id', 'game', 'kind', 'status', 'message', 'created_at'],
    sql: 'SELECT r.id, g.slug AS game, r.kind, r.status, r.message, r.created_at FROM reports r JOIN games g ON g.id=r.game_id ORDER BY r.created_at DESC LIMIT 10000' },
  support: { admin: false, columns: ['id', 'category', 'subject', 'game', 'status', 'priority', 'messages', 'created_at', 'updated_at'],
    sql: `SELECT t.id, t.category, t.subject, g.slug AS game, t.status, t.priority, (SELECT count(*) FROM support_messages m WHERE m.ticket_id=t.id)::int AS messages, t.created_at, t.updated_at
          FROM support_tickets t LEFT JOIN games g ON g.id=t.game_id ORDER BY t.created_at DESC LIMIT 10000` },
  audit: { admin: true, columns: ['id', 'created_at', 'actor', 'action', 'target', 'details'],
    sql: 'SELECT a.id, a.created_at, u.username AS actor, a.action, a.target, a.details FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 50000' },
  ledger: { admin: true, columns: ['id', 'created_at', 'user_id', 'reason', 'amount'],
    sql: 'SELECT id, created_at, user_id, reason, amount FROM reward_ledger ORDER BY id DESC LIMIT 50000' },
};

/**
 * Admin tools (ADM-009): bulk operations, CSV exports, a trash for soft-deleted content, and config history with
 * rollback. Every write runs in one transaction and is audited with a reason.
 */
export function adminToolRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const admin = (req: Request) => requireRole(req, 'admin');

  // ---- Bulk operations: all or nothing ----
  r.post('/admin/games/bulk', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ slugs: z.array(z.string().regex(/^[a-z0-9-]{2,60}$/)).min(1).max(200), status: z.enum(['draft', 'published', 'hidden', 'quarantined']).optional(), featured: z.boolean().optional(), reason }), req.body);
    if (body.status === undefined && body.featured === undefined) throw badRequest('Choose a status or featured change');
    const slugs = [...new Set(body.slugs)];
    const out = await withTx(db, async (tx) => {
      const rows = await tx.query('SELECT slug, status, featured, source, licence_id, provider_id FROM games WHERE slug = ANY($1) ORDER BY slug FOR UPDATE', [slugs]);
      const missing = slugs.filter((s) => !rows.rows.some((g) => g.slug === s));
      if (missing.length) throw new ApiError(404, 'not_found', `Unknown games: ${missing.join(', ')}`);
      if (body.status === 'published') {
        const blocked = rows.rows.filter((g) => g.source !== 'original' && (g.provider_id === 'dev-fixture' || !g.licence_id)).map((g) => g.slug);
        if (blocked.length) throw new ApiError(409, 'licence_required', `Nothing was changed. These games cannot be published: ${blocked.join(', ')}`);
      }
      const batch = crypto.randomUUID();
      for (const g of rows.rows) {
        const after = await tx.query('UPDATE games SET status=COALESCE($2,status), featured=COALESCE($3,featured), updated_at=now() WHERE slug=$1 RETURNING slug, status, featured', [g.slug, body.status ?? null, body.featured ?? null]);
        await audit(tx, actor.id, 'game.update', `game:${g.slug}`, { before: { status: g.status, featured: g.featured }, after: after.rows[0], reason: body.reason, bulk: batch });
      }
      return { updated: rows.rowCount, batch };
    });
    res.json(out);
  });

  r.post('/admin/reports/bulk', async (req, res) => {
    const actor = staff(req);
    const body = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(500), status: z.enum(['open', 'triaged', 'resolved', 'dismissed']), reason }), req.body);
    const out = await withTx(db, async (tx) => {
      const u = await tx.query<{ id: string; before: string }>(
        `WITH old AS (SELECT id, status FROM reports WHERE id = ANY($1) FOR UPDATE) UPDATE reports r SET status=$2 FROM old WHERE r.id=old.id RETURNING r.id, old.status AS before`, [body.ids, body.status]);
      if (u.rowCount !== new Set(body.ids).size) throw notFound('One or more reports');
      await audit(tx, actor.id, 'report.bulk_update', `reports:${u.rowCount}`, { ids: body.ids, after: body.status, before: Object.fromEntries(u.rows.map((x) => [x.id, x.before])), reason: body.reason });
      return { updated: u.rowCount };
    });
    res.json(out);
  });

  // ---- CSV exports (open in Excel or any spreadsheet) ----
  r.get('/admin/export/:dataset', async (req: Request, res: Response) => {
    const name = parse(z.string().regex(/^[a-z]+\.csv$/), req.params.dataset).replace(/\.csv$/, '');
    const def = EXPORTS[name];
    if (!def) throw notFound('Export');
    const actor = def.admin ? admin(req) : staff(req);
    const rows = await db.query(def.sql);
    await audit(db, actor.id, 'export', `export:${name}`, { rows: rows.rowCount, reason: 'staff export' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="joyloop-${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(toCsv(def.columns, rows.rows));
  });

  // ---- Trash: soft-deleted collections and banners can be restored or purged ----
  r.get('/admin/trash', async (req, res) => {
    staff(req);
    const out = await db.query(`
      SELECT 'collection' AS kind, c.slug AS id, c.title, c.deleted_at, u.username AS deleted_by FROM collections c LEFT JOIN users u ON u.id=c.deleted_by WHERE c.deleted_at IS NOT NULL
      UNION ALL
      SELECT 'banner', b.id::text, b.title, b.deleted_at, u.username FROM banners b LEFT JOIN users u ON u.id=b.deleted_by WHERE b.deleted_at IS NOT NULL
      ORDER BY deleted_at DESC LIMIT 200`);
    res.json({ items: out.rows.map((x) => ({ kind: x.kind, id: x.id, title: x.title, deletedAt: x.deleted_at, deletedBy: x.deleted_by })) });
  });

  const TRASH = { collection: { table: 'collections', key: 'slug', id: z.string().regex(/^[a-z0-9-]{2,60}$/) }, banner: { table: 'banners', key: 'id', id: z.string().uuid() } } as const;
  r.post('/admin/trash/:kind/:id/restore', async (req, res) => {
    const actor = staff(req);
    const t = TRASH[parse(z.enum(['collection', 'banner']), req.params.kind)];
    const id = parse(t.id, req.params.id);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const u = await tx.query(`UPDATE ${t.table} SET deleted_at=NULL, deleted_by=NULL WHERE ${t.key}=$1 AND deleted_at IS NOT NULL RETURNING title`, [id]);
      if (!u.rowCount) throw notFound('Item in the trash');
      await audit(tx, actor.id, `${req.params.kind}.restore`, `${req.params.kind}:${id}`, { reason: body.reason, title: u.rows[0].title });
    });
    res.json({ restored: true });
  });

  r.delete('/admin/trash/:kind/:id', async (req, res) => {
    const actor = admin(req);
    const t = TRASH[parse(z.enum(['collection', 'banner']), req.params.kind)];
    const id = parse(t.id, req.params.id);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const d = await tx.query(`DELETE FROM ${t.table} WHERE ${t.key}=$1 AND deleted_at IS NOT NULL RETURNING title`, [id]);
      if (!d.rowCount) throw notFound('Item in the trash');
      await audit(tx, actor.id, `${req.params.kind}.purge`, `${req.params.kind}:${id}`, { reason: body.reason, title: d.rows[0].title });
    });
    res.status(204).end();
  });

  // ---- Config history and rollback ----
  r.get('/admin/settings/:key/history', async (req, res) => {
    staff(req);
    const key = parse(z.enum(Object.keys(SETTINGS) as [string, ...string[]]), req.params.key);
    const out = await db.query(`SELECT h.id, h.value, h.reason, h.rolled_back_from, h.created_at, u.username AS actor FROM settings_history h LEFT JOIN users u ON u.id=h.actor_id WHERE h.key=$1 ORDER BY h.id DESC LIMIT 50`, [key]);
    res.json({ items: out.rows.map((h, i) => ({ version: Number(h.id), value: h.value, reason: h.reason, actor: h.actor, rolledBackFrom: h.rolled_back_from ? Number(h.rolled_back_from) : null, at: h.created_at, current: i === 0 })) });
  });

  r.post('/admin/settings/:key/rollback', async (req, res) => {
    const actor = admin(req);
    const key = parse(z.enum(Object.keys(SETTINGS) as [string, ...string[]]), req.params.key);
    const body = parse(z.object({ version: z.number().int().positive(), reason }), req.body);
    await withTx(db, async (tx) => {
      const h = await tx.query('SELECT value FROM settings_history WHERE id=$1 AND key=$2', [body.version, key]);
      if (!h.rows[0]) throw notFound('Version');
      // Re-validate against today's schema so an old version can never put invalid config live.
      const value = parse(SETTINGS[key]!, h.rows[0].value);
      await saveSetting(tx, key, value, actor.id, body.reason, body.version);
    });
    await loadSettings(db);
    res.json({ key, restoredVersion: body.version });
  });

  return r;
}
