import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requireRole, requirePlayer } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { boardIntegrity, boardTop } from './play';

const slug = z.string().regex(/^[a-z0-9-]{2,60}$/);
const variant = z.string().regex(/^[a-z0-9-]{1,32}$/);
const reason = z.string().trim().min(3).max(300);

/**
 * Score integrity tools (Phase 3 batch D): hint policy (PLY-020), board resets and snapshots, score review,
 * and player appeals (SCR-009). Every staff write is audited with a reason.
 */
export function integrityRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const admin = (req: Request) => requireRole(req, 'admin');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  /** Hint policy per game: 'unranked' (hinted runs are assisted) or 'penalty' (ranked, minus points per hint). */
  r.put('/admin/games/:slug/hint-policy', async (req, res) => {
    const actor = admin(req);
    const body = parse(z.object({ mode: z.enum(['unranked', 'penalty']), penalty: z.number().int().min(0).max(10_000).default(0), reason }), req.body);
    if (body.mode === 'penalty' && body.penalty < 1) throw badRequest('Set a penalty of at least 1 point per hint');
    const out = await withTx(db, async (tx) => {
      const before = await tx.query('SELECT hint_policy, capabilities FROM games WHERE slug=$1 FOR UPDATE', [parse(slug, req.params.slug)]);
      if (!before.rows[0]) throw notFound('Game');
      if (!before.rows[0].capabilities.includes('hints')) throw badRequest('This game has no hints');
      const policy = { mode: body.mode, penalty: body.mode === 'penalty' ? body.penalty : 0 };
      await tx.query('UPDATE games SET hint_policy=$2 WHERE slug=$1', [req.params.slug, policy]);
      await audit(tx, actor.id, 'game.hint_policy', `game:${req.params.slug}`, { before: before.rows[0].hint_policy, after: policy, reason: body.reason });
      return policy;
    });
    res.json({ hintPolicy: out });
  });

  /** Reset a board. Its final standings are kept as a snapshot first, so history is never lost. */
  r.post('/admin/leaderboards/:slug/reset', async (req, res) => {
    const actor = admin(req);
    const body = parse(z.object({ variant: variant.optional(), reason }), req.body);
    const out = await withTx(db, async (tx) => {
      const g = await tx.query('SELECT id, verification, variants, default_variant FROM games WHERE slug=$1', [parse(slug, req.params.slug)]);
      const game = g.rows[0];
      if (!game) throw notFound('Game');
      const v = body.variant ?? game.default_variant;
      if (!(game.variants as string[]).includes(v)) throw badRequest('Unknown variant');
      const now = (await tx.query<{ now: Date }>('SELECT now()')).rows[0]!.now;
      const entries = await boardTop(tx, game.id, v, boardIntegrity(game.verification), '-infinity', now.toISOString(), 20);
      const key = `reset-${now.toISOString()}`;
      await tx.query('INSERT INTO board_snapshots(game_id,variant,period_key,entries) VALUES ($1,$2,$3,$4)', [game.id, v, key, JSON.stringify(entries)]);
      await tx.query('INSERT INTO board_resets(game_id,variant,reset_at) VALUES ($1,$2,$3) ON CONFLICT (game_id,variant) DO UPDATE SET reset_at=$3', [game.id, v, now]);
      await audit(tx, actor.id, 'leaderboard.reset', `game:${req.params.slug}:${v}`, { reason: body.reason, snapshot: key, entries: entries.length });
      return { variant: v, resetAt: now, snapshot: key };
    });
    res.json(out);
  });

  /** Score review queue: the top finished runs and the runs that did not count, newest first. */
  r.get('/admin/scores', async (req, res) => {
    staff(req);
    const q = parse(z.object({ slug: slug.optional(), status: z.enum(['finished', 'rejected', 'removed']).default('finished'), limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
    const out = await db.query(`SELECT s.id, s.score, s.raw_score, s.status, s.mode, s.variant, s.integrity, s.assisted, s.hints, s.game_version, s.duration_ms, s.finished_at,
        s.rejection_reason, s.review_note, g.slug, u.username, u.display_name, u.kind, a.status AS appeal_status
      FROM game_sessions s JOIN games g ON g.id=s.game_id JOIN users u ON u.id=s.user_id LEFT JOIN score_appeals a ON a.session_id=s.id
      WHERE s.status=$1 AND ($2::text IS NULL OR g.slug=$2)
      ORDER BY ${q.status === 'finished' ? 's.score DESC' : 's.finished_at DESC'} LIMIT $3`, [q.status, q.slug ?? null, q.limit]);
    res.json({ scores: out.rows.map((s) => ({ id: s.id, game: s.slug, player: s.display_name ?? s.username ?? `Guest ${String(s.id).slice(0, 4)}`, score: s.score, rawScore: s.raw_score, status: s.status, mode: s.mode, variant: s.variant, integrity: s.integrity, assisted: s.assisted, hints: s.hints, gameVersion: s.game_version, durationMs: s.duration_ms, finishedAt: s.finished_at, reason: s.rejection_reason, reviewNote: s.review_note, appeal: s.appeal_status })) });
  });

  /** Remove a counted score from every board. The player is told and can appeal. */
  r.post('/admin/scores/:id/remove', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      const s = await tx.query("SELECT s.user_id, s.status, s.score, g.title FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.id=$1 FOR UPDATE OF s", [id]);
      const row = s.rows[0];
      if (!row) throw notFound('Score');
      if (row.status !== 'finished') throw badRequest('Only counted scores can be removed');
      await tx.query("UPDATE game_sessions SET status='removed', review_note=$2 WHERE id=$1", [id, body.reason]);
      await audit(tx, actor.id, 'score.remove', `session:${id}`, { reason: body.reason, score: row.score });
      await notify(tx, row.user_id, { kind: 'system', title: `A ${row.title} score was removed from leaderboards`, body: `Your score of ${row.score} was reviewed and removed: ${body.reason}. If you think this is wrong, you can ask for another review from your profile.`, link: '/profile#scores', dedupeKey: `removed:${id}` });
    });
    res.json({ ok: true });
  });

  /** A player's runs that did not count, with any appeal. */
  r.get('/me/scores/uncounted', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query(`SELECT s.id, s.score, s.status, s.finished_at, s.rejection_reason, s.review_note, g.slug, g.title, a.status AS appeal_status, a.resolution
      FROM game_sessions s JOIN games g ON g.id=s.game_id LEFT JOIN score_appeals a ON a.session_id=s.id
      WHERE s.user_id=$1 AND s.status IN ('rejected','removed') AND s.finished_at > now() - interval '30 days' ORDER BY s.finished_at DESC LIMIT 20`, [u.id]);
    res.json({ scores: out.rows.map((s) => ({ id: s.id, game: { slug: s.slug, title: s.title }, score: s.score, status: s.status, finishedAt: s.finished_at, reason: s.status === 'removed' ? s.review_note : 'An automated check could not confirm this score.', appeal: s.appeal_status ? { status: s.appeal_status, resolution: s.resolution } : null, canAppeal: !s.appeal_status })) });
  });

  /** Ask for a human review of a run that did not count. One appeal per run, within 30 days. */
  r.post('/me/scores/:id/appeal', rateLimit('appeal', 5, 3600_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ message: z.string().trim().min(10).max(1000) }), req.body);
    const s = await db.query("SELECT status, finished_at > now() - interval '30 days' AS recent FROM game_sessions WHERE id=$1 AND user_id=$2", [id, u.id]);
    const row = s.rows[0];
    if (!row) throw notFound('Score');
    if (!['rejected', 'removed'].includes(row.status) || !row.recent) throw badRequest('Only scores that did not count in the last 30 days can be appealed');
    const ins = await db.query('INSERT INTO score_appeals(session_id,user_id,message) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING status', [id, u.id, body.message]);
    if (!ins.rowCount) throw new ApiError(409, 'already_appealed', 'You have already asked for a review of this score');
    res.status(201).json({ status: 'open' });
  });

  r.get('/admin/appeals', async (req, res) => {
    staff(req);
    const q = parse(z.object({ status: z.enum(['open', 'upheld', 'reinstated']).default('open') }), req.query);
    const out = await db.query(`SELECT a.session_id, a.message, a.status, a.resolution, a.created_at, s.score, s.status AS score_status, s.rejection_reason, s.review_note, s.integrity, s.variant, g.slug, u.username, u.display_name
      FROM score_appeals a JOIN game_sessions s ON s.id=a.session_id JOIN games g ON g.id=s.game_id JOIN users u ON u.id=a.user_id
      WHERE a.status=$1 ORDER BY a.created_at ASC LIMIT 100`, [q.status]);
    res.json({ appeals: out.rows.map((a) => ({ sessionId: a.session_id, game: a.slug, player: a.display_name ?? a.username, score: a.score, scoreStatus: a.score_status, why: a.score_status === 'removed' ? a.review_note : a.rejection_reason, variant: a.variant, message: a.message, status: a.status, resolution: a.resolution, createdAt: a.created_at })) });
  });

  /** Resolve an appeal: uphold the decision, or reinstate the score as 'reviewed'. */
  r.post('/admin/appeals/:id/resolve', async (req, res) => {
    const actor = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ decision: z.enum(['upheld', 'reinstated']), resolution: z.string().trim().min(3).max(500) }), req.body);
    await withTx(db, async (tx) => {
      const a = await tx.query("SELECT a.user_id, a.status, s.score, g.title, g.slug FROM score_appeals a JOIN game_sessions s ON s.id=a.session_id JOIN games g ON g.id=s.game_id WHERE a.session_id=$1 FOR UPDATE OF a", [id]);
      const row = a.rows[0];
      if (!row) throw notFound('Appeal');
      if (row.status !== 'open') throw badRequest('This appeal is already resolved');
      await tx.query('UPDATE score_appeals SET status=$2, resolution=$3, resolved_at=now() WHERE session_id=$1', [id, body.decision, body.resolution]);
      if (body.decision === 'reinstated') {
        await tx.query("UPDATE game_sessions SET status='finished', integrity='reviewed', finished_at=COALESCE(finished_at, now()) WHERE id=$1", [id]);
      }
      await audit(tx, actor.id, 'appeal.resolve', `session:${id}`, body);
      await notify(tx, row.user_id, { kind: 'system', title: body.decision === 'reinstated' ? `Your ${row.title} score is back on the boards` : `We reviewed your ${row.title} score`, body: body.resolution, link: `/game/${row.slug}`, dedupeKey: `appeal:${id}` });
    });
    res.json({ ok: true });
  });

  return r;
}
