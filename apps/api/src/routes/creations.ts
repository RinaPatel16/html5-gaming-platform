import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { creations as cr } from '@h5/games-core';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { isUnder16, screenText } from '../services/moderation';

/** Which game plays each kind of creation. */
export const CREATION_GAMES = { level: 'prism-breaker', mini: 'mini-maker' } as const;
export const CREATION_LIMITS = { perAuthor: 30, sharesPerDay: 5, reportsToHide: 3 } as const;
const REPORT_REASONS = ['spam', 'harassment', 'hate', 'personal-info', 'child-safety', 'cheating', 'other'] as const;

/** Checks a creation's settings with the same rules the game uses when it loads them. */
export function checkCreation(kind: 'level' | 'mini', config: unknown) {
  const v = kind === 'level' ? cr.checkLevel(config) : cr.checkMini(config);
  if (!v.ok) throw badRequest(v.error);
  return v.value;
}

/** Loads a creation that this viewer may play: approved ones for anyone, any of their own, and anything for staff. */
export async function playableCreation(db: pg.Pool | pg.PoolClient, id: string, viewer: { id: string; role?: string }) {
  const c = (await db.query(`SELECT c.id, c.kind, c.title, c.config, c.status, c.author_id, g.slug AS game,
      COALESCE(u.display_name, u.username, 'A player') AS author FROM creations c JOIN games g ON g.id=c.game_id JOIN users u ON u.id=c.author_id WHERE c.id=$1`, [id])).rows[0];
  if (!c) return null;
  const staff = viewer.role === 'admin' || viewer.role === 'editor';
  if (c.status !== 'approved' && c.author_id !== viewer.id && !staff) return null;
  return c as { id: string; kind: 'level' | 'mini'; title: string; config: unknown; status: string; author_id: string; game: string; author: string };
}

/**
 * Player creations (Phase 6 E): Prism Breaker levels from the level editor (STU-011) and mini games from templates
 * (STU-013). A creation is settings, never code. Creations start private; sharing sends them to moderators, and only
 * approved ones are public. Under-16 players can make and play their own but not share them.
 */
export function creationRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const Body = z.object({
    kind: z.enum(['level', 'mini']),
    title: z.string().trim().min(3).max(60),
    config: z.unknown(),
    share: z.boolean().default(false),
  });
  const own = async (req: Request) => {
    const u = requirePlayer(req);
    const id = parse(z.string().uuid(), req.params.id);
    const c = (await db.query('SELECT * FROM creations WHERE id=$1', [id])).rows[0];
    if (!c || c.author_id !== u.id) throw notFound('Creation');
    return { u, c };
  };
  /** Sharing: screened text, a daily limit and no sharing for under-16s. Returns the status to store. */
  const shareStatus = async (u: { id: string }, title: string, kind: 'level' | 'mini', config: cr.LevelConfig | cr.MiniConfig) => {
    if (await isUnder16(db, u.id)) throw forbidden('Players under 16 can make and play their own creations, but not share them');
    const today = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM creations WHERE author_id=$1 AND submitted_at > now() - interval '1 day'", [u.id])).rows[0]!.n;
    if (today >= CREATION_LIMITS.sharesPerDay) throw conflict(`You can share up to ${CREATION_LIMITS.sharesPerDay} creations a day`);
    return screenText(`${title}\n${cr.creationText(kind, config)}`, { under16: false }).reasons;
  };

  r.get('/creations/templates', (_req, res) => {
    res.json({
      level: { game: CREATION_GAMES.level, cols: cr.PB_EDIT_COLS, maxRows: cr.PB_EDIT_MAX_ROWS, cells: cr.PB_CELLS },
      mini: { templates: cr.MINI_TEMPLATES, shapes: cr.MINI_SHAPES, themes: cr.MINI_THEMES },
      limits: CREATION_LIMITS,
    });
  });

  r.post('/creations', rateLimit('creation-save', 30, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(Body, req.body);
    const config = checkCreation(b.kind, b.config);
    const count = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM creations WHERE author_id=$1', [u.id])).rows[0]!.n;
    if (count >= CREATION_LIMITS.perAuthor) throw conflict(`You can keep up to ${CREATION_LIMITS.perAuthor} creations; delete one first`);
    const holds = b.share ? await shareStatus(u, b.title, b.kind, config) : [];
    const game = (await db.query<{ id: string }>('SELECT id FROM games WHERE slug=$1', [CREATION_GAMES[b.kind]])).rows[0];
    if (!game) throw notFound('Game');
    const row = (await db.query(`INSERT INTO creations(kind,game_id,author_id,title,config,status,hold_reasons,submitted_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, status`, [b.kind, game.id, u.id, b.title, config, b.share ? 'pending' : 'private', holds, b.share ? new Date() : null])).rows[0];
    res.status(201).json(row);
  });

  r.put('/creations/:id', rateLimit('creation-save', 30, 60 * 60_000), async (req, res) => {
    const { u, c } = await own(req);
    const b = parse(Body.omit({ kind: true }), req.body);
    const config = checkCreation(c.kind, b.config);
    // Any change to a shared creation goes back to the moderators; a hidden one stays hidden.
    if (c.status === 'hidden') throw forbidden('A moderator hid this creation, so it cannot be changed');
    const share = b.share || c.status === 'pending' || c.status === 'approved';
    const holds = share ? await shareStatus(u, b.title, c.kind, config) : [];
    const row = (await db.query(`UPDATE creations SET title=$2, config=$3, status=$4, hold_reasons=$5, submitted_at=CASE WHEN $6 THEN now() ELSE submitted_at END,
      decision_reason=NULL, updated_at=now() WHERE id=$1 RETURNING id, status`, [c.id, b.title, config, share ? 'pending' : 'private', holds, share])).rows[0];
    res.json(row);
  });

  r.delete('/creations/:id', async (req, res) => {
    const { c } = await own(req);
    await db.query('DELETE FROM creations WHERE id=$1', [c.id]);
    res.json({ ok: true });
  });

  r.get('/me/creations', async (req, res) => {
    const u = requirePlayer(req);
    res.json({ items: (await db.query(`SELECT id, kind, title, config, status, decision_reason, plays, created_at, updated_at FROM creations WHERE author_id=$1 ORDER BY updated_at DESC`, [u.id])).rows });
  });

  r.get('/creations', async (req, res) => {
    const q = parse(z.object({ kind: z.enum(['level', 'mini']).optional(), sort: z.enum(['new', 'popular']).default('new') }), req.query);
    const rows = (await db.query(`SELECT c.id, c.kind, c.title, c.plays, c.created_at, g.slug AS game, COALESCE(u.display_name, u.username, 'A player') AS author,
        CASE WHEN c.kind='mini' THEN c.config->>'template' END AS template
      FROM creations c JOIN games g ON g.id=c.game_id JOIN users u ON u.id=c.author_id
      WHERE c.status='approved' AND ($1::text IS NULL OR c.kind=$1) AND (u.suspended_until IS NULL OR u.suspended_until < now())
      ORDER BY ${q.sort === 'popular' ? 'c.plays DESC, ' : ''}c.created_at DESC LIMIT 60`, [q.kind ?? null])).rows;
    res.json({ items: rows });
  });

  r.get('/creations/:id', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const c = await playableCreation(db, id, req.user ?? { id: '' });
    if (!c) throw notFound('Creation');
    res.json({ id: c.id, kind: c.kind, title: c.title, author: c.author, game: c.game, status: c.status, mine: c.author_id === req.user?.id,
      plays: (await db.query<{ plays: number }>('SELECT plays FROM creations WHERE id=$1', [id])).rows[0]!.plays, config: c.config });
  });

  r.post('/creations/:id/report', rateLimit('report', 20, 60 * 60_000), async (req, res) => {
    const u = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ reason: z.enum(REPORT_REASONS), note: z.string().max(500).default('') }), req.body);
    await withTx(db, async (tx) => {
      const c = (await tx.query("SELECT id, author_id FROM creations WHERE id=$1 AND status='approved' FOR UPDATE", [id])).rows[0];
      if (!c) throw notFound('Creation');
      await tx.query("INSERT INTO content_reports(kind,target_id,reporter_id,reason,note) VALUES ('creation',$1,$2,$3,$4) ON CONFLICT (kind, target_id, reporter_id) WHERE status = 'open' DO NOTHING", [id, u.id, b.reason, b.note]);
      const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM content_reports WHERE kind='creation' AND target_id=$1 AND status='open'", [id])).rows[0]!.n;
      // Enough separate reports take it out of public view until a moderator looks again.
      if (n >= CREATION_LIMITS.reportsToHide) await tx.query("UPDATE creations SET status='pending', hold_reasons=array_append(hold_reasons,'reported') WHERE id=$1", [id]);
    });
    res.status(201).json({ ok: true });
  });

  // Moderation queue: shared creations waiting for a decision, and approved ones with open reports.
  r.get('/admin/creations', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    res.json({ items: (await db.query(`SELECT c.id, c.kind, c.title, c.config, c.status, c.hold_reasons, c.submitted_at, COALESCE(u.display_name, u.username) AS author, u.username,
        (SELECT count(*)::int FROM content_reports r WHERE r.kind='creation' AND r.target_id=c.id AND r.status='open') AS reports
      FROM creations c JOIN users u ON u.id=c.author_id
      WHERE c.status='pending' OR (c.status='approved' AND EXISTS (SELECT 1 FROM content_reports r WHERE r.kind='creation' AND r.target_id=c.id AND r.status='open'))
      ORDER BY c.submitted_at NULLS LAST LIMIT 100`)).rows });
  });

  r.post('/admin/creations/:id/:action', async (req, res) => {
    const actor = requireRole(req, 'admin', 'editor');
    const id = parse(z.string().uuid(), req.params.id);
    const action = parse(z.enum(['approve', 'reject', 'hide']), req.params.action);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const status = { approve: 'approved', reject: 'rejected', hide: 'hidden' }[action];
    const c = await withTx(db, async (tx) => {
      const row = (await tx.query("UPDATE creations SET status=$2, decision_reason=$3, reviewed_by=$4, reviewed_at=now(), hold_reasons='{}' WHERE id=$1 AND status<>'private' RETURNING id, title, author_id", [id, status, reason, actor.id])).rows[0];
      if (!row) throw notFound('Creation');
      await tx.query("UPDATE content_reports SET status='resolved' WHERE kind='creation' AND target_id=$1 AND status='open'", [id]);
      await audit(tx, actor.id, `creation.${action}`, id, { reason });
      return row;
    });
    await notify(db, c.author_id, {
      kind: 'creation', link: `/creations/${c.id}`,
      title: action === 'approve' ? `"${c.title}" is now public` : `"${c.title}" was not published`,
      body: action === 'approve' ? 'Players can now find and play it.' : `A moderator said: ${reason}`,
    });
    res.json({ ok: true, status });
  });

  return r;
}
