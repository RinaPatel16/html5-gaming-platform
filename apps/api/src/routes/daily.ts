import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { GAMES_DIST } from '../gamesServer';
import { screenText, isUnder16 } from '../services/moderation';
import { GAME_COLUMNS, toCard } from './games';

const slug = z.string().regex(/^[a-z0-9-]{2,60}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'Invalid date');
const reason = z.string().trim().min(2).max(300);
export const PLAYLIST_LIMITS = { perPlayer: 20, gamesPer: 30 };
/** Load-time numbers are only shown once there are enough real loads to mean something (INN-013). */
export const PERF_MIN_LOADS = 20;
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const newCode = () => Array.from(randomBytes(10), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('').replace(/[^a-z2-9]/g, 'a');
const todayUtc = () => new Date().toISOString().slice(0, 10);
const dayIndex = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

/**
 * Game of the Day (INN-018). A staff pin wins; otherwise a fair rotation: published games in slug order,
 * one per day, so every game gets its turn and the pick is the same for everyone on that UTC day.
 */
export async function gameOfTheDay(db: pg.Pool | pg.PoolClient, d = todayUtc()) {
  const pinned = await db.query(`SELECT ${GAME_COLUMNS}, d.note FROM game_of_the_day d JOIN games g ON g.id=d.game_id WHERE d.day=$1 AND g.status='published'`, [d]);
  if (pinned.rows[0]) return { day: d, pinned: true, why: pinned.rows[0].note || 'Picked by our team for today.', game: toCard(pinned.rows[0]) };
  const all = await db.query(`SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' ORDER BY g.slug`);
  if (!all.rows.length) return null;
  const g = all.rows[((dayIndex(d) % all.rows.length) + all.rows.length) % all.rows.length]!;
  return { day: d, pinned: false, why: 'Daily rotation: every game gets its day in turn.', game: toCard(g) };
}

/** Today's approved editorial items (DIS-028): the scheduled one for each kind, else one from the evergreen pool. */
async function dailyItems(db: pg.Pool, d: string) {
  const out: Record<string, unknown> = {};
  for (const kind of ['trivia', 'fact'] as const) {
    let row = (await db.query(`SELECT id, kind, body, choices, source FROM editorial_items WHERE kind=$1 AND status='approved' AND publish_on=$2`, [kind, d])).rows[0];
    if (!row) {
      const pool = await db.query(`SELECT id, kind, body, choices, source FROM editorial_items WHERE kind=$1 AND status='approved' AND publish_on IS NULL ORDER BY created_at, id`, [kind]);
      row = pool.rows.length ? pool.rows[dayIndex(d) % pool.rows.length] : undefined;
    }
    out[kind] = row ?? null;
  }
  return out;
}

async function playlistView(db: pg.Pool, code: string, viewerId?: string) {
  const p = await db.query(`SELECT p.*, coalesce(u.display_name, u.username) AS owner_name, src.code AS remixed_from_code
    FROM playlists p JOIN users u ON u.id=p.owner_id LEFT JOIN playlists src ON src.id=p.remixed_from WHERE p.code=$1 AND u.deleted_at IS NULL`, [code]);
  const row = p.rows[0];
  const mine = !!row && row.owner_id === viewerId;
  if (!row || (!row.shared && !mine)) throw notFound('Playlist');
  const games = await db.query(`SELECT ${GAME_COLUMNS} FROM playlist_games pg JOIN games g ON g.id=pg.game_id WHERE pg.playlist_id=$1 AND g.status='published' ORDER BY pg.sort`, [row.id]);
  return { code: row.code, title: row.title, description: row.description, shared: row.shared, mine, owner: row.owner_name, remixedFrom: row.remixed_from_code, updatedAt: row.updated_at, games: games.rows.map(toCard) };
}

/** Phase 4 batch G: Game of the Day, daily trivia and facts, player playlists, Performance Lab. */
export function dailyRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);

  r.get('/game-of-the-day', async (req, res) => {
    const d = req.query.day === undefined ? todayUtc() : parse(day, req.query.day);
    const g = await gameOfTheDay(db, d);
    if (!g) throw notFound('Game of the Day');
    res.json(g);
  });

  r.put('/admin/game-of-the-day/:day', async (req, res) => {
    const u = staff(req);
    const d = parse(day, req.params.day);
    const b = parse(z.object({ game: slug, note: z.string().trim().max(200).optional(), reason }), req.body);
    await withTx(db, async (tx) => {
      const g = await tx.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [b.game]);
      if (!g.rows[0]) throw notFound('Game');
      await tx.query(`INSERT INTO game_of_the_day(day,game_id,note,set_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (day) DO UPDATE SET game_id=$2, note=$3, set_by=$4, created_at=now()`, [d, g.rows[0].id, b.note || null, u.id]);
      await audit(tx, u.id, 'gotd.pin', `day:${d}`, { game: b.game, reason: b.reason });
    });
    res.json(await gameOfTheDay(db, d));
  });

  r.delete('/admin/game-of-the-day/:day', async (req, res) => {
    const u = staff(req);
    const d = parse(day, req.params.day);
    const b = parse(z.object({ reason }), req.body);
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM game_of_the_day WHERE day=$1', [d]);
      await audit(tx, u.id, 'gotd.unpin', `day:${d}`, { reason: b.reason });
    });
    res.status(204).end();
  });

  // ---------- Daily trivia and facts (DIS-028) ----------
  r.get('/daily/content', async (_req, res) => {
    const d = todayUtc();
    const items = await dailyItems(db, d);
    res.setHeader('Cache-Control', 'public, max-age=60');
    // Reaction test: the Reflex Lab daily run is the same seed for everyone today.
    res.json({ day: d, ...items, reaction: { game: 'reflex-lab', path: '/game/reflex-lab?mode=daily' }, gameOfTheDay: await gameOfTheDay(db, d) });
  });

  r.post('/daily/trivia/:id/answer', rateLimit('trivia-answer', 30, 60_000), async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const { choice } = parse(z.object({ choice: z.number().int().min(0).max(3) }), req.body);
    const t = await db.query("SELECT choices, answer, explanation, publish_on FROM editorial_items WHERE id=$1 AND kind='trivia' AND status='approved'", [id]);
    const row = t.rows[0];
    if (!row) throw notFound('Question');
    if (choice >= row.choices.length) throw badRequest('No such choice');
    // No rewards: today's answer is public anyway, so it can't be a fair competition.
    res.json({ correct: choice === row.answer, answer: row.answer, explanation: row.explanation });
  });

  const itemBody = z.object({
    kind: z.enum(['trivia', 'fact']),
    publishOn: day.nullable().optional(),
    body: z.string().trim().min(10).max(400),
    choices: z.array(z.string().trim().min(1).max(80)).min(2).max(4).optional(),
    answer: z.number().int().min(0).max(3).optional(),
    explanation: z.string().trim().max(400).optional(),
    source: z.string().trim().min(2).max(200),
  }).superRefine((v, ctx) => {
    if (v.kind === 'trivia' && (!v.choices || v.answer === undefined || v.answer >= v.choices.length)) ctx.addIssue({ code: 'custom', message: 'Trivia needs 2 to 4 choices and the index of the right one' });
    if (v.kind === 'fact' && (v.choices || v.answer !== undefined)) ctx.addIssue({ code: 'custom', message: 'Facts have no choices' });
  });

  r.get('/admin/editorial', async (req, res) => {
    staff(req);
    const out = await db.query(`SELECT e.id, e.kind, e.publish_on, e.body, e.choices, e.answer, e.explanation, e.source, e.status, e.reviewed_at, e.seed_key IS NOT NULL AS seeded,
        a.username AS author, rv.username AS reviewer FROM editorial_items e LEFT JOIN users a ON a.id=e.author_id LEFT JOIN users rv ON rv.id=e.reviewer_id
      ORDER BY (e.status='draft') DESC, e.publish_on DESC NULLS LAST, e.created_at DESC LIMIT 200`);
    res.json({ items: out.rows });
  });

  r.post('/admin/editorial', async (req, res) => {
    const u = staff(req);
    const b = parse(itemBody, req.body);
    const id = await withTx(db, async (tx) => {
      const ins = await tx.query(`INSERT INTO editorial_items(kind,publish_on,body,choices,answer,explanation,source,author_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [b.kind, b.publishOn ?? null, b.body, b.choices ?? null, b.answer ?? null, b.explanation || null, b.source, u.id]);
      await audit(tx, u.id, 'editorial.create', `editorial:${ins.rows[0].id}`, { kind: b.kind, publishOn: b.publishOn ?? null, reason: 'draft' });
      return ins.rows[0].id as string;
    });
    res.status(201).json({ id, status: 'draft' });
  });

  /** Review: a different staff member must approve; nothing reaches players as a draft. */
  r.post('/admin/editorial/:id/review', async (req, res) => {
    const u = staff(req);
    const id = parse(z.string().uuid(), req.params.id);
    const b = parse(z.object({ decision: z.enum(['approve', 'reject']), reason }), req.body);
    await withTx(db, async (tx) => {
      const e = await tx.query('SELECT author_id, status, kind, publish_on FROM editorial_items WHERE id=$1 FOR UPDATE', [id]);
      const row = e.rows[0];
      if (!row) throw notFound('Item');
      if (row.status !== 'draft') throw conflict('This item has already been reviewed');
      if (row.author_id === u.id) throw forbidden('Someone other than the author must review this item');
      if (b.decision === 'approve' && row.publish_on) {
        const clash = await tx.query("SELECT 1 FROM editorial_items WHERE kind=$1 AND publish_on=$2 AND status='approved'", [row.kind, row.publish_on]);
        if (clash.rowCount) throw conflict(`There is already an approved ${row.kind} for that day`);
      }
      await tx.query('UPDATE editorial_items SET status=$2, reviewer_id=$3, reviewed_at=now() WHERE id=$1', [id, b.decision === 'approve' ? 'approved' : 'rejected', u.id]);
      await audit(tx, u.id, `editorial.${b.decision}`, `editorial:${id}`, { reason: b.reason });
    });
    res.status(204).end();
  });

  // ---------- Player playlists / remix collections (INN-004) ----------
  r.get('/me/playlists', async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query(`SELECT p.code, p.title, p.shared, p.updated_at, count(g.id)::int AS games FROM playlists p
      LEFT JOIN playlist_games pg ON pg.playlist_id=p.id LEFT JOIN games g ON g.id=pg.game_id AND g.status='published'
      WHERE p.owner_id=$1 GROUP BY p.id ORDER BY p.updated_at DESC`, [u.id]);
    res.json({ items: out.rows, limits: PLAYLIST_LIMITS });
  });

  const screen = async (userId: string, ...texts: (string | undefined)[]) => {
    const under16 = await isUnder16(db, userId);
    for (const t of texts) if (t && screenText(t, { under16 }).hold) throw badRequest('Please choose different words for the title or description.');
  };

  r.post('/playlists', rateLimit('playlist-create', 20, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ title: z.string().trim().min(2).max(60), description: z.string().trim().max(200).optional(), games: z.array(slug).max(PLAYLIST_LIMITS.gamesPer).default([]), remixOf: z.string().regex(/^[a-z2-9]{10}$/).optional() }), req.body);
    await screen(u.id, b.title, b.description);
    const code = await withTx(db, async (tx) => {
      const n = await tx.query('SELECT count(*)::int AS n FROM playlists WHERE owner_id=$1', [u.id]);
      if (n.rows[0].n >= PLAYLIST_LIMITS.perPlayer) throw conflict(`You can have up to ${PLAYLIST_LIMITS.perPlayer} playlists`);
      let games = b.games;
      let from: string | null = null;
      if (b.remixOf) {
        const src = await tx.query('SELECT id, owner_id, shared FROM playlists WHERE code=$1', [b.remixOf]);
        if (!src.rows[0] || (!src.rows[0].shared && src.rows[0].owner_id !== u.id)) throw notFound('Playlist');
        from = src.rows[0].id;
        if (!games.length) games = (await tx.query("SELECT g.slug FROM playlist_games pg JOIN games g ON g.id=pg.game_id WHERE pg.playlist_id=$1 AND g.status='published' ORDER BY pg.sort", [from])).rows.map((x) => x.slug);
      }
      const c = newCode();
      const p = await tx.query('INSERT INTO playlists(code,owner_id,title,description,remixed_from) VALUES ($1,$2,$3,$4,$5) RETURNING id', [c, u.id, b.title, b.description || null, from]);
      for (const [i, s] of [...new Set(games)].entries()) {
        const ok = await tx.query("INSERT INTO playlist_games(playlist_id,game_id,sort) SELECT $1, id, $3 FROM games WHERE slug=$2 AND status='published'", [p.rows[0].id, s, i]);
        if (!ok.rowCount) throw badRequest(`Unknown game: ${s}`);
      }
      return c;
    });
    res.status(201).json(await playlistView(db, code, u.id));
  });

  r.get('/playlists/:code', rateLimit('playlist-view', 240, 60_000), async (req, res) => {
    const code = parse(z.string().regex(/^[a-z2-9]{10}$/), req.params.code);
    res.json(await playlistView(db, code, req.user?.id));
  });

  r.patch('/playlists/:code', async (req, res) => {
    const u = requirePlayer(req);
    const code = parse(z.string().regex(/^[a-z2-9]{10}$/), req.params.code);
    const b = parse(z.object({ title: z.string().trim().min(2).max(60).optional(), description: z.string().trim().max(200).nullable().optional(), shared: z.boolean().optional(), games: z.array(slug).max(PLAYLIST_LIMITS.gamesPer).optional() }), req.body);
    await screen(u.id, b.title, b.description ?? undefined);
    await withTx(db, async (tx) => {
      const p = await tx.query('SELECT id FROM playlists WHERE code=$1 AND owner_id=$2 FOR UPDATE', [code, u.id]);
      if (!p.rows[0]) throw notFound('Playlist');
      const id = p.rows[0].id;
      await tx.query(`UPDATE playlists SET title=COALESCE($2,title), description=CASE WHEN $3::boolean THEN $4 ELSE description END, shared=COALESCE($5,shared), updated_at=now() WHERE id=$1`,
        [id, b.title ?? null, b.description !== undefined, b.description || null, b.shared ?? null]);
      if (b.games) {
        await tx.query('DELETE FROM playlist_games WHERE playlist_id=$1', [id]);
        for (const [i, s] of [...new Set(b.games)].entries()) {
          const ok = await tx.query("INSERT INTO playlist_games(playlist_id,game_id,sort) SELECT $1, id, $3 FROM games WHERE slug=$2 AND status='published'", [id, s, i]);
          if (!ok.rowCount) throw badRequest(`Unknown game: ${s}`);
        }
      }
    });
    res.json(await playlistView(db, code, u.id));
  });

  r.post('/playlists/:code/games', async (req, res) => {
    const u = requirePlayer(req);
    const code = parse(z.string().regex(/^[a-z2-9]{10}$/), req.params.code);
    const { game } = parse(z.object({ game: slug }), req.body);
    await withTx(db, async (tx) => {
      const p = await tx.query('SELECT id FROM playlists WHERE code=$1 AND owner_id=$2 FOR UPDATE', [code, u.id]);
      if (!p.rows[0]) throw notFound('Playlist');
      const n = await tx.query('SELECT count(*)::int AS n, COALESCE(max(sort), -1) AS last FROM playlist_games WHERE playlist_id=$1', [p.rows[0].id]);
      if (n.rows[0].n >= PLAYLIST_LIMITS.gamesPer) throw conflict(`A playlist holds up to ${PLAYLIST_LIMITS.gamesPer} games`);
      const ok = await tx.query("INSERT INTO playlist_games(playlist_id,game_id,sort) SELECT $1, id, $3 FROM games WHERE slug=$2 AND status='published' ON CONFLICT DO NOTHING", [p.rows[0].id, game, n.rows[0].last + 1]);
      if (!ok.rowCount && !(await tx.query("SELECT 1 FROM games WHERE slug=$1 AND status='published'", [game])).rowCount) throw notFound('Game');
      await tx.query('UPDATE playlists SET updated_at=now() WHERE id=$1', [p.rows[0].id]);
    });
    res.json(await playlistView(db, code, u.id));
  });

  r.delete('/playlists/:code', async (req, res) => {
    const u = requirePlayer(req);
    const code = parse(z.string().regex(/^[a-z2-9]{10}$/), req.params.code);
    const del = await db.query('DELETE FROM playlists WHERE code=$1 AND owner_id=$2', [code, u.id]);
    if (!del.rowCount) throw notFound('Playlist');
    res.status(204).end();
  });

  // ---------- Performance Lab (INN-013) ----------
  r.get('/performance', async (_req, res) => {
    const file = join(GAMES_DIST, 'perf.json');
    const built: { slug: string; bytes: number }[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).games : [];
    const sizes = new Map(built.map((b) => [b.slug, b.bytes]));
    const out = await db.query(`SELECT g.slug, g.title, COALESCE(sum(l.ok),0)::int AS ok, COALESCE(sum(l.failed),0)::int AS failed, COALESCE(sum(l.total_ms),0)::bigint AS total_ms
      FROM games g LEFT JOIN load_stats l ON l.game_id=g.id AND l.day > (now() AT TIME ZONE 'utc')::date - 7 WHERE g.status='published' GROUP BY g.id ORDER BY g.title`);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      minLoads: PERF_MIN_LOADS,
      items: out.rows.map((g) => {
        const loads = g.ok + g.failed;
        const enough = loads >= PERF_MIN_LOADS;
        return { slug: g.slug, title: g.title, downloadBytes: sizes.get(g.slug) ?? null, loads7d: loads,
          avgLoadMs: enough && g.ok ? Math.round(Number(g.total_ms) / g.ok) : null, successRate: enough ? Math.round((g.ok / loads) * 1000) / 10 : null };
      }),
    });
  });

  return r;
}
