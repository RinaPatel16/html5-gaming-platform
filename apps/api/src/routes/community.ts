import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { checkContributorBadges, isUnder16, screenText } from '../services/moderation';
import { displayName } from './play';

const uuid = z.string().uuid();
const reason = z.string().trim().min(2).max(300);
const PAGE = 20;
const AUTO_HIDE_REPORTS = 3;
type Kind = 'thread' | 'post' | 'review' | 'idea' | 'media' | 'group';
const TABLE: Record<Kind, { table: string; author: string; live: string }> = {
  thread: { table: 'forum_threads', author: 'author_id', live: 'visible' }, post: { table: 'forum_posts', author: 'author_id', live: 'visible' },
  review: { table: 'game_reviews', author: 'user_id', live: 'visible' }, idea: { table: 'feature_ideas', author: 'author_id', live: 'open' },
  media: { table: 'media_shares', author: 'user_id', live: 'approved' }, group: { table: 'groups', author: 'owner_id', live: 'active' },
};
const NAME_COLS = 'u.username, u.display_name, u.kind, u.id AS uid, u.show_on_leaderboards, u.equipped_title';
// Community content shows the player's chosen name; the board privacy setting doesn't hide forum authors, but guests can't post.
const author = (r: { username: string | null; display_name: string | null; kind: string; uid: string }) => displayName({ ...r, id: r.uid, show_on_leaderboards: true });

/**
 * Community (Phase 4 D1): forums (SOC-013), reviews (GD-015), content reports and moderation, polls and feature ideas
 * (SOC-014), contributor badges (SOC-015) and the friends activity feed (SOC-012). Only registered players write;
 * held items are visible to their author and to staff only; blocked players' content is hidden from each other.
 */
export function communityRoutes(db: pg.Pool) {
  const r = Router();
  const staff = (req: Request) => requireRole(req, 'admin', 'editor');
  const audit = (tx: pg.PoolClient, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const isStaff = (req: Request) => req.user?.role === 'admin' || req.user?.role === 'editor';
  /** SQL fragment: hide content by players the viewer blocked or who blocked the viewer. $v is the viewer param. */
  const notBlocked = (col: string, v: string) => `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=${v} AND b.blocked_id=${col}) OR (b.blocker_id=${col} AND b.blocked_id=${v}))`;
  /** Visible to everyone, or held but mine, or anything for staff. */
  const canSee = (alias: string, authorCol: string, v: string, staffFlag: string) => `(${alias}.status='visible' OR (${alias}.status='pending' AND ${authorCol}=${v}) OR (${staffFlag} AND ${alias}.status <> 'removed'))`;

  /** Club threads (SOC-007) are for members only. */
  const memberOk = async (groupId: string | null, userId: string | null, staffView: boolean) =>
    !groupId || staffView || (!!userId && !!(await db.query('SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2', [groupId, userId])).rowCount);

  async function held(userId: string, text: string) {
    const s = screenText(text, { under16: await isUnder16(db, userId) });
    return { status: s.hold ? 'pending' : 'visible', reasons: s.reasons };
  }
  const heldNote = (reasons: string[]) => reasons.length ? `Thanks! A moderator will check this before others can see it (${reasons.join(', ')}).` : null;

  /* ---------- Forums (SOC-013) ---------- */

  r.get('/forums', rateLimit('forums', 240, 60_000), async (_req, res) => {
    const out = await db.query(`SELECT c.slug, c.name, c.description, c.staff_only,
        (SELECT count(*)::int FROM forum_threads t WHERE t.category=c.slug AND t.status='visible' AND t.group_id IS NULL) AS threads,
        (SELECT max(t.last_post_at) FROM forum_threads t WHERE t.category=c.slug AND t.status='visible' AND t.group_id IS NULL) AS last_post_at
      FROM forum_categories c ORDER BY c.sort`);
    res.json({ categories: out.rows.map((c) => ({ slug: c.slug, name: c.name, description: c.description, staffOnly: c.staff_only, threads: c.threads, lastPostAt: c.last_post_at })) });
  });

  r.get('/forums/search', rateLimit('forum-search', 60, 60_000), async (req, res) => {
    const q = parse(z.object({ q: z.string().trim().min(2).max(80) }), req.query);
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT * FROM (
        SELECT 'thread' AS kind, t.id AS thread_id, t.title, left(t.body, 200) AS snippet, t.created_at, ts_rank(t.search, plainto_tsquery('simple', $1)) AS rank
          FROM forum_threads t WHERE t.status='visible' AND t.group_id IS NULL AND t.search @@ plainto_tsquery('simple', $1) AND ($2::uuid IS NULL OR ${notBlocked('t.author_id', '$2')})
        UNION ALL
        SELECT 'post', p.thread_id, t.title, left(p.body, 200), p.created_at, ts_rank(p.search, plainto_tsquery('simple', $1))
          FROM forum_posts p JOIN forum_threads t ON t.id=p.thread_id WHERE p.status='visible' AND t.status='visible' AND t.group_id IS NULL AND p.search @@ plainto_tsquery('simple', $1) AND ($2::uuid IS NULL OR ${notBlocked('p.author_id', '$2')})
      ) x ORDER BY rank DESC, created_at DESC LIMIT 30`, [q.q, v]);
    res.json({ results: out.rows.map((x) => ({ kind: x.kind, threadId: x.thread_id, title: x.title, snippet: x.snippet, at: x.created_at })) });
  });

  r.get('/forums/:category', rateLimit('forums', 240, 60_000), async (req, res) => {
    const q = parse(z.object({ page: z.coerce.number().int().min(1).max(500).default(1), game: z.string().regex(/^[a-z0-9-]{2,60}$/).optional() }), req.query);
    const c = (await db.query('SELECT slug, name, description, staff_only FROM forum_categories WHERE slug=$1', [req.params.category])).rows[0];
    if (!c) throw notFound('Forum');
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT t.id, t.title, t.status, t.pinned, t.locked, t.reply_count, t.created_at, t.last_post_at, g.slug AS game_slug, g.title AS game_title, ${NAME_COLS}, count(*) OVER()::int AS total
        FROM forum_threads t JOIN users u ON u.id=t.author_id LEFT JOIN games g ON g.id=t.game_id
        WHERE t.category=$1 AND t.group_id IS NULL AND ${canSee('t', 't.author_id', '$2', '$5')} AND ($2::uuid IS NULL OR ${notBlocked('t.author_id', '$2')}) AND ($6::text IS NULL OR g.slug=$6)
        ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT $3 OFFSET $4`, [c.slug, v, PAGE, (q.page - 1) * PAGE, isStaff(req), q.game ?? null]);
    res.json({
      category: { slug: c.slug, name: c.name, description: c.description, staffOnly: c.staff_only },
      threads: out.rows.map((t) => ({ id: t.id, title: t.title, status: t.status, pinned: t.pinned, locked: t.locked, replies: t.reply_count, createdAt: t.created_at, lastPostAt: t.last_post_at, author: author(t), game: t.game_slug ? { slug: t.game_slug, title: t.game_title } : null })),
      total: out.rows[0]?.total ?? 0, page: q.page, pageSize: PAGE,
    });
  });

  r.post('/forums/:category/threads', rateLimit('forum-thread', 3, 120_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ title: z.string().trim().min(4).max(120), body: z.string().trim().min(2).max(5000), game: z.string().regex(/^[a-z0-9-]{2,60}$/).nullable().optional() }), req.body);
    const c = (await db.query('SELECT slug, staff_only FROM forum_categories WHERE slug=$1', [req.params.category])).rows[0];
    if (!c) throw notFound('Forum');
    if (c.staff_only && !isStaff(req)) throw forbidden('Only the Joyloop team posts here');
    let gameId: string | null = null;
    if (b.game) { gameId = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [b.game])).rows[0]?.id ?? null; if (!gameId) throw badRequest('Unknown game'); }
    const h = isStaff(req) ? { status: 'visible', reasons: [] } : await held(u.id, `${b.title}\n${b.body}`);
    const out = await withTx(db, async (tx) => {
      const t = (await tx.query<{ id: string }>('INSERT INTO forum_threads(category,game_id,author_id,title,body,status) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [c.slug, gameId, u.id, b.title, b.body, h.status])).rows[0]!;
      const badges = h.status === 'visible' ? await checkContributorBadges(tx, u.id) : [];
      return { id: t.id, badges };
    });
    res.status(201).json({ id: out.id, status: h.status, note: heldNote(h.reasons), badges: out.badges });
  });

  r.get('/threads/:id', rateLimit('forums', 240, 60_000), async (req, res) => {
    const id = parse(uuid, req.params.id);
    const v = req.user?.id ?? null;
    const t = (await db.query(`SELECT t.*, c.name AS category_name, (SELECT slug FROM groups WHERE id=t.group_id) AS group_slug, g.slug AS game_slug, g.title AS game_title, ${NAME_COLS} FROM forum_threads t JOIN forum_categories c ON c.slug=t.category JOIN users u ON u.id=t.author_id LEFT JOIN games g ON g.id=t.game_id
        WHERE t.id=$1 AND ${canSee('t', 't.author_id', '$2', '$3')}`, [id, v, isStaff(req)])).rows[0];
    if (!t || !(await memberOk(t.group_id, v, isStaff(req)))) throw notFound('Thread');
    if (v && t.uid !== v && (await db.query(`SELECT 1 WHERE NOT ${notBlocked('$1::uuid', '$2::uuid')}`, [t.uid, v])).rowCount) throw notFound('Thread');
    const posts = await db.query(`SELECT p.id, p.body, p.status, p.created_at, p.edited_at, ${NAME_COLS} FROM forum_posts p JOIN users u ON u.id=p.author_id
        WHERE p.thread_id=$1 AND ${canSee('p', 'p.author_id', '$2', '$3')} ORDER BY p.created_at LIMIT 500`, [id, v, isStaff(req)]);
    const blocked = v ? new Set((await db.query<{ id: string }>('SELECT blocked_id AS id FROM blocks WHERE blocker_id=$1 UNION SELECT blocker_id FROM blocks WHERE blocked_id=$1', [v])).rows.map((x) => x.id)) : new Set<string>();
    res.json({
      id: t.id, title: t.title, body: t.body, status: t.status, pinned: t.pinned, locked: t.locked, createdAt: t.created_at, editedAt: t.edited_at,
      category: { slug: t.category, name: t.category_name }, game: t.game_slug ? { slug: t.game_slug, title: t.game_title } : null,
      author: author(t), mine: t.uid === v, group: t.group_slug ?? null,
      posts: posts.rows.map((p) => blocked.has(p.uid)
        ? { id: p.id, hidden: true, body: '', author: 'Hidden', createdAt: p.created_at, status: p.status, mine: false }
        : { id: p.id, hidden: false, body: p.body, author: author(p), title: p.equipped_title, createdAt: p.created_at, editedAt: p.edited_at, status: p.status, mine: p.uid === v }),
    });
  });

  r.post('/threads/:id/posts', rateLimit('forum-post', 6, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ body: z.string().trim().min(2).max(5000) }), req.body);
    const h = isStaff(req) ? { status: 'visible', reasons: [] } : await held(u.id, b.body);
    const out = await withTx(db, async (tx) => {
      const t = (await tx.query("SELECT id, locked, author_id, title, group_id FROM forum_threads WHERE id=$1 AND status='visible' FOR UPDATE", [id])).rows[0];
      if (!t || !(await memberOk(t.group_id, u.id, isStaff(req)))) throw notFound('Thread');
      if (t.locked) throw conflict('This thread is locked');
      if (t.author_id !== u.id && (await tx.query(`SELECT 1 WHERE NOT ${notBlocked('$1::uuid', '$2::uuid')}`, [t.author_id, u.id])).rowCount) throw notFound('Thread');
      const p = (await tx.query<{ id: string }>('INSERT INTO forum_posts(thread_id,author_id,body,status) VALUES ($1,$2,$3,$4) RETURNING id', [id, u.id, b.body, h.status])).rows[0]!;
      if (h.status === 'visible') {
        await tx.query('UPDATE forum_threads SET reply_count=reply_count+1, last_post_at=now() WHERE id=$1', [id]);
        if (t.author_id !== u.id) await notify(tx, t.author_id, { kind: 'forum', title: `New reply in "${t.title}"`, link: `/forums/thread/${id}`, dedupeKey: `forum-reply:${id}:${t.author_id}:${new Date().toISOString().slice(0, 13)}` });
      }
      return { id: p.id, badges: h.status === 'visible' ? await checkContributorBadges(tx, u.id) : [] };
    });
    res.status(201).json({ id: out.id, status: h.status, note: heldNote(h.reasons), badges: out.badges });
  });

  /** Edit or delete your own thread or post. Edits are screened again. */
  for (const kind of ['thread', 'post'] as const) {
    const table = TABLE[kind].table;
    r.patch(`/${kind}s/:id`, rateLimit('forum-edit', 20, 60_000), async (req, res) => {
      const u = requirePlayer(req);
      const id = parse(uuid, req.params.id);
      const b = parse(kind === 'thread' ? z.object({ title: z.string().trim().min(4).max(120), body: z.string().trim().min(2).max(5000) }) : z.object({ body: z.string().trim().min(2).max(5000) }), req.body);
      const cur = (await db.query(`SELECT author_id, status FROM ${table} WHERE id=$1`, [id])).rows[0];
      if (!cur || cur.author_id !== u.id || cur.status === 'removed' || cur.status === 'hidden') throw notFound(kind === 'thread' ? 'Thread' : 'Post');
      const h = await held(u.id, Object.values(b).join('\n'));
      if (kind === 'thread') await db.query('UPDATE forum_threads SET title=$2, body=$3, status=$4, edited_at=now() WHERE id=$1', [id, (b as unknown as { title: string }).title, b.body, h.status]);
      else await db.query('UPDATE forum_posts SET body=$2, status=$3, edited_at=now() WHERE id=$1', [id, b.body, h.status]);
      res.json({ status: h.status, note: heldNote(h.reasons) });
    });
    r.delete(`/${kind}s/:id`, async (req, res) => {
      const u = requirePlayer(req);
      const id = parse(uuid, req.params.id);
      const up = await db.query(`UPDATE ${table} SET status='removed' WHERE id=$1 AND author_id=$2 AND status <> 'removed' RETURNING ${kind === 'post' ? 'thread_id' : 'id'} AS tid`, [id, u.id]);
      if (!up.rowCount) throw notFound(kind === 'thread' ? 'Thread' : 'Post');
      if (kind === 'post') await db.query('UPDATE forum_threads SET reply_count=GREATEST(reply_count-1,0) WHERE id=$1', [up.rows[0].tid]);
      res.status(204).end();
    });
  }

  /* ---------- Club and team discussions (SOC-006, SOC-007) ---------- */

  r.get('/groups/:slug/threads', rateLimit('forums', 240, 60_000), async (req, res) => {
    const g = (await db.query("SELECT id FROM groups WHERE slug=$1 AND status='active'", [req.params.slug])).rows[0];
    const v = req.user?.id ?? null;
    if (!g || !(await memberOk(g.id, v, isStaff(req)))) throw notFound('Group');
    const out = await db.query(`SELECT t.id, t.title, t.status, t.pinned, t.locked, t.reply_count, t.created_at, t.last_post_at, ${NAME_COLS}
        FROM forum_threads t JOIN users u ON u.id=t.author_id WHERE t.group_id=$1 AND ${canSee('t', 't.author_id', '$2', '$3')} ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT 50`, [g.id, v, isStaff(req)]);
    res.json({ threads: out.rows.map((t) => ({ id: t.id, title: t.title, status: t.status, pinned: t.pinned, locked: t.locked, replies: t.reply_count, createdAt: t.created_at, lastPostAt: t.last_post_at, author: author(t) })) });
  });

  r.post('/groups/:slug/threads', rateLimit('forum-thread', 3, 120_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ title: z.string().trim().min(4).max(120), body: z.string().trim().min(2).max(5000) }), req.body);
    const g = (await db.query("SELECT id FROM groups WHERE slug=$1 AND status='active'", [req.params.slug])).rows[0];
    if (!g || !(await memberOk(g.id, u.id, false))) throw notFound('Group');
    const h = await held(u.id, `${b.title}\n${b.body}`);
    const t = (await db.query<{ id: string }>("INSERT INTO forum_threads(category,group_id,author_id,title,body,status) VALUES ('general',$1,$2,$3,$4,$5) RETURNING id", [g.id, u.id, b.title, b.body, h.status])).rows[0]!;
    res.status(201).json({ id: t.id, status: h.status, note: heldNote(h.reasons) });
  });

  /* ---------- Reviews (GD-015) ---------- */

  r.get('/games/:slug/reviews', rateLimit('reviews', 240, 60_000), async (req, res) => {
    const g = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [req.params.slug])).rows[0];
    if (!g) throw notFound('Game');
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT r.id, r.body, r.status, r.helpful, r.created_at, r.edited_at, ${NAME_COLS},
        EXISTS (SELECT 1 FROM review_votes rv WHERE rv.review_id=r.id AND rv.user_id=$2) AS voted
        FROM game_reviews r JOIN users u ON u.id=r.user_id
        WHERE r.game_id=$1 AND ${canSee('r', 'r.user_id', '$2', 'false')} AND ($2::uuid IS NULL OR ${notBlocked('r.user_id', '$2')}) AND u.deleted_at IS NULL
        ORDER BY (r.user_id = $2) DESC, r.helpful DESC, r.created_at DESC LIMIT 50`, [g.id, v]);
    const canReview = v ? !!(await db.query("SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' LIMIT 1", [v, g.id])).rowCount : false;
    res.json({
      reviews: out.rows.map((x) => ({ id: x.id, body: x.body, status: x.status, helpful: x.helpful, createdAt: x.created_at, editedAt: x.edited_at, author: author(x), mine: x.uid === v, voted: x.voted })),
      canReview: canReview && req.user?.kind === 'player',
      rules: 'Reviews are from players who finished the game. Be kind and specific; no links or contact details. Reviews can be reported, and moderators remove ones that break the guidelines.',
    });
  });

  r.put('/games/:slug/review', rateLimit('review-write', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ body: z.string().trim().min(20, 'Write at least 20 characters').max(2000) }), req.body);
    const g = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [req.params.slug])).rows[0];
    if (!g) throw notFound('Game');
    if (!(await db.query("SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' LIMIT 1", [u.id, g.id])).rowCount) throw forbidden('Finish a game before reviewing it');
    const h = await held(u.id, b.body);
    const out = await withTx(db, async (tx) => {
      const cur = (await tx.query("SELECT id, status FROM game_reviews WHERE game_id=$1 AND user_id=$2 FOR UPDATE", [g.id, u.id])).rows[0];
      if (cur && (cur.status === 'hidden' || cur.status === 'removed')) throw forbidden('A moderator removed your review of this game');
      await tx.query(`INSERT INTO game_reviews(game_id,user_id,body,status) VALUES ($1,$2,$3,$4)
        ON CONFLICT (game_id,user_id) DO UPDATE SET body=$3, status=$4, edited_at=now()`, [g.id, u.id, b.body, h.status]);
      return h.status === 'visible' ? await checkContributorBadges(tx, u.id) : [];
    });
    res.json({ status: h.status, note: heldNote(h.reasons), badges: out });
  });

  r.delete('/games/:slug/review', async (req, res) => {
    const u = requirePlayer(req);
    await db.query("UPDATE game_reviews SET status='removed' WHERE user_id=$1 AND game_id=(SELECT id FROM games WHERE slug=$2) AND status IN ('visible','pending')", [u.id, req.params.slug]);
    res.status(204).end();
  });

  r.post('/reviews/:id/helpful', rateLimit('review-vote', 30, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ helpful: z.boolean() }), req.body);
    const out = await withTx(db, async (tx) => {
      const rv = (await tx.query("SELECT user_id FROM game_reviews WHERE id=$1 AND status='visible' FOR UPDATE", [id])).rows[0];
      if (!rv) throw notFound('Review');
      if (rv.user_id === u.id) throw badRequest("You can't vote on your own review");
      const changed = b.helpful
        ? (await tx.query('INSERT INTO review_votes(review_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, u.id])).rowCount
        : (await tx.query('DELETE FROM review_votes WHERE review_id=$1 AND user_id=$2', [id, u.id])).rowCount;
      if (changed) await tx.query('UPDATE game_reviews SET helpful = helpful + $2 WHERE id=$1', [id, b.helpful ? 1 : -1]);
      await checkContributorBadges(tx, rv.user_id);
      return (await tx.query<{ helpful: number }>('SELECT helpful FROM game_reviews WHERE id=$1', [id])).rows[0]!.helpful;
    });
    res.json({ helpful: out, voted: b.helpful });
  });

  /* ---------- Reports and moderation (SOC-013, GD-015, ADM-010) ---------- */

  r.post('/community/report', rateLimit('content-report', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ kind: z.enum(['thread', 'post', 'review', 'idea', 'media', 'group']), id: uuid, reason: z.enum(['spam', 'harassment', 'hate', 'personal-info', 'child-safety', 'cheating', 'other']), note: z.string().trim().max(500).default('') }), req.body);
    const t = TABLE[b.kind];
    await withTx(db, async (tx) => {
      const item = (await tx.query(`SELECT ${t.author} AS author, status FROM ${t.table} WHERE id=$1 FOR UPDATE`, [b.id])).rows[0];
      if (!item || item.status === 'removed') throw notFound('Content');
      if (item.author === u.id) throw badRequest("You can't report your own post");
      const ins = await tx.query(`INSERT INTO content_reports(kind,target_id,reporter_id,reason,note) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (kind, target_id, reporter_id) WHERE status = 'open' DO NOTHING`, [b.kind, b.id, u.id, b.reason, b.note]);
      if (!ins.rowCount) return;
      const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM content_reports WHERE kind=$1 AND target_id=$2 AND status='open'", [b.kind, b.id])).rows[0]!.n;
      // Child-safety reports hide the item at once; otherwise three reports hide it until a moderator decides.
      if (item.status === t.live && (b.reason === 'child-safety' || n >= AUTO_HIDE_REPORTS)) await tx.query(`UPDATE ${t.table} SET status='pending' WHERE id=$1`, [b.id]);
    });
    res.status(201).json({ ok: true, message: 'Thanks. A moderator will look at this.' });
  });

  r.get('/admin/community/queue', async (req, res) => {
    staff(req);
    const out = await db.query(`
      SELECT 'thread' AS kind, t.id, t.title AS title, t.body, t.status, t.created_at, t.author_id FROM forum_threads t WHERE t.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='thread' AND c.target_id=t.id AND c.status='open')
      UNION ALL SELECT 'post', p.id, ft.title, p.body, p.status, p.created_at, p.author_id FROM forum_posts p JOIN forum_threads ft ON ft.id=p.thread_id WHERE p.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='post' AND c.target_id=p.id AND c.status='open')
      UNION ALL SELECT 'review', r.id, g.title, r.body, r.status, r.created_at, r.user_id FROM game_reviews r JOIN games g ON g.id=r.game_id WHERE r.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='review' AND c.target_id=r.id AND c.status='open')
      UNION ALL SELECT 'idea', i.id, i.title, i.body, i.status, i.created_at, i.author_id FROM feature_ideas i WHERE i.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='idea' AND c.target_id=i.id AND c.status='open')
      UNION ALL SELECT 'group', gr.id, gr.name, gr.description, gr.status, gr.created_at, gr.owner_id FROM groups gr WHERE EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='group' AND c.target_id=gr.id AND c.status='open')
      ORDER BY created_at LIMIT 200`);
    const reports = await db.query("SELECT kind, target_id, reason, note, count(*) OVER (PARTITION BY kind, target_id)::int AS n FROM content_reports WHERE status='open'");
    const authors = new Map((await db.query(`SELECT id, username, display_name, kind, age_band FROM users WHERE id = ANY($1)`, [out.rows.map((x) => x.author_id)])).rows.map((x) => [x.id, x]));
    res.json({
      items: out.rows.map((x) => {
        const a = authors.get(x.author_id);
        const reps = reports.rows.filter((rp) => rp.kind === x.kind && rp.target_id === x.id);
        return { kind: x.kind, id: x.id, title: x.title, body: x.body, status: x.status, createdAt: x.created_at, author: a ? (a.display_name ?? a.username) : 'Player', authorUnder16: a?.age_band === '13-15',
          held: screenText(`${x.kind === 'thread' || x.kind === 'idea' ? `${x.title}\n` : ''}${x.body}`, { under16: a?.age_band === '13-15' }).reasons,
          reports: reps.map((rp) => ({ reason: rp.reason, note: rp.note })) };
      }),
    });
  });

  r.post('/admin/community/:kind/:id/moderate', async (req, res) => {
    const actor = staff(req);
    const kind = parse(z.enum(['thread', 'post', 'review', 'idea', 'group']), req.params.kind);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ action: z.enum(['approve', 'hide', 'remove']), reason }), req.body);
    const t = TABLE[kind];
    await withTx(db, async (tx) => {
      const item = (await tx.query(`SELECT ${t.author} AS author, status FROM ${t.table} WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!item) throw notFound('Content');
      const status = b.action === 'approve' ? t.live : b.action === 'hide' ? (kind === 'group' ? 'pending' : 'hidden') : 'removed';
      await tx.query(`UPDATE ${t.table} SET status=$2 WHERE id=$1`, [id, status]);
      if (kind === 'post') {
        const p = (await tx.query<{ thread_id: string }>('SELECT thread_id FROM forum_posts WHERE id=$1', [id])).rows[0]!;
        await tx.query("UPDATE forum_threads SET reply_count=(SELECT count(*) FROM forum_posts WHERE thread_id=$1 AND status='visible'), last_post_at=GREATEST(last_post_at, CASE WHEN $2 THEN now() ELSE last_post_at END) WHERE id=$1", [p.thread_id, item.status === 'pending' && status === 'visible']);
      }
      await tx.query("UPDATE content_reports SET status='resolved' WHERE kind=$1 AND target_id=$2 AND status='open'", [kind, id]);
      if (status !== 'visible' && status !== 'open') await notify(tx, item.author, { kind: 'moderation', title: 'A moderator removed something you posted', body: b.reason, link: '/guidelines', dedupeKey: `mod:${kind}:${id}:${status}` });
      else await checkContributorBadges(tx, item.author);
      await audit(tx, actor.id, `community.${b.action}`, `${kind}:${id}`, { reason: b.reason, from: item.status, to: status });
    });
    res.json({ ok: true });
  });

  r.post('/admin/threads/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ pinned: z.boolean().optional(), locked: z.boolean().optional(), reason }), req.body);
    await withTx(db, async (tx) => {
      const up = await tx.query('UPDATE forum_threads SET pinned=COALESCE($2,pinned), locked=COALESCE($3,locked) WHERE id=$1', [id, b.pinned ?? null, b.locked ?? null]);
      if (!up.rowCount) throw notFound('Thread');
      await audit(tx, actor.id, 'community.thread', `thread:${id}`, { pinned: b.pinned, locked: b.locked, reason: b.reason });
    });
    res.json({ ok: true });
  });

  /* ---------- Polls and feature ideas (SOC-014) ---------- */

  r.get('/polls', rateLimit('polls', 120, 60_000), async (req, res) => {
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT p.*, (SELECT option FROM poll_votes pv WHERE pv.poll_id=p.id AND pv.user_id=$1) AS my_vote,
        (SELECT json_agg(json_build_object('option', option, 'n', n)) FROM (SELECT option, count(*)::int AS n FROM poll_votes pv WHERE pv.poll_id=p.id GROUP BY option) x) AS counts
      FROM polls p WHERE p.deleted_at IS NULL AND p.closes_at > now() - interval '30 days' ORDER BY p.closes_at > now() DESC, p.created_at DESC LIMIT 20`, [v]);
    res.json({
      polls: out.rows.map((p) => {
        const open = new Date(p.closes_at) > new Date();
        const show = !open || p.my_vote !== null; // results after you vote, or once it closes, so early votes don't sway later ones
        const counts = new Map((p.counts ?? []).map((c: { option: number; n: number }) => [c.option, c.n]));
        const total = [...counts.values()].reduce((a: number, b) => a + (b as number), 0);
        return { id: p.id, question: p.question, options: p.options, closesAt: p.closes_at, open, myVote: p.my_vote, total: show ? total : null, results: show ? (p.options as string[]).map((_, i) => counts.get(i) ?? 0) : null };
      }),
    });
  });

  r.post('/polls/:id/vote', rateLimit('poll-vote', 20, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ option: z.number().int().min(0).max(9) }), req.body);
    const p = (await db.query('SELECT options, closes_at FROM polls WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
    if (!p) throw notFound('Poll');
    if (new Date(p.closes_at) <= new Date()) throw conflict('This poll has closed');
    if (b.option >= (p.options as string[]).length) throw badRequest('Unknown option');
    const ins = await db.query('INSERT INTO poll_votes(poll_id,user_id,option) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, u.id, b.option]);
    if (!ins.rowCount) throw conflict('You already voted');
    res.status(201).json({ ok: true });
  });

  r.post('/admin/polls', async (req, res) => {
    const actor = requireRole(req, 'admin');
    const b = parse(z.object({ question: z.string().trim().min(5).max(200), options: z.array(z.string().trim().min(1).max(80)).min(2).max(6), closesAt: z.string().datetime({ offset: true }), reason }), req.body);
    if (Date.parse(b.closesAt) <= Date.now()) throw badRequest('The poll must close in the future');
    const id = await withTx(db, async (tx) => {
      const p = (await tx.query<{ id: string }>('INSERT INTO polls(question,options,closes_at,created_by) VALUES ($1,$2,$3,$4) RETURNING id', [b.question, JSON.stringify(b.options), b.closesAt, actor.id])).rows[0]!;
      await audit(tx, actor.id, 'poll.create', `poll:${p.id}`, { question: b.question, reason: b.reason });
      return p.id;
    });
    res.status(201).json({ id });
  });

  r.get('/ideas', rateLimit('ideas', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ sort: z.enum(['top', 'new']).default('top'), status: z.enum(['open', 'planned', 'done', 'declined']).optional() }), req.query);
    const v = req.user?.id ?? null;
    const out = await db.query(`SELECT i.*, ${NAME_COLS}, EXISTS (SELECT 1 FROM feature_votes fv WHERE fv.idea_id=i.id AND fv.user_id=$1) AS voted
      FROM feature_ideas i JOIN users u ON u.id=i.author_id
      WHERE ((i.status IN ('open','planned','done','declined') AND ($2::text IS NULL OR i.status=$2)) OR (i.status='pending' AND i.author_id=$1)) AND u.deleted_at IS NULL
      ORDER BY ${q.sort === 'top' ? 'i.votes DESC, i.created_at DESC' : 'i.created_at DESC'} LIMIT 100`, [v, q.status ?? null]);
    res.json({ ideas: out.rows.map((i) => ({ id: i.id, title: i.title, body: i.body, status: i.status, staffNote: i.staff_note, votes: i.votes, voted: i.voted, author: author(i), mine: i.uid === v, createdAt: i.created_at })) });
  });

  r.post('/ideas', rateLimit('idea-post', 3, 10 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ title: z.string().trim().min(6).max(120), body: z.string().trim().max(2000).default('') }), req.body);
    // Every idea is checked by the team before it is listed (it becomes part of the public roadmap discussion).
    const i = (await db.query<{ id: string }>("INSERT INTO feature_ideas(author_id,title,body,status) VALUES ($1,$2,$3,'pending') RETURNING id", [u.id, b.title, b.body])).rows[0]!;
    res.status(201).json({ id: i.id, status: 'pending', note: 'Thanks! The team checks new ideas before they are listed for voting.' });
  });

  r.post('/ideas/:id/vote', rateLimit('idea-vote', 30, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ vote: z.boolean() }), req.body);
    const votes = await withTx(db, async (tx) => {
      const i = (await tx.query("SELECT status FROM feature_ideas WHERE id=$1 FOR UPDATE", [id])).rows[0];
      if (!i || i.status !== 'open') throw new ApiError(409, 'conflict', 'Voting is open only for listed ideas');
      const changed = b.vote ? (await tx.query('INSERT INTO feature_votes(idea_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [id, u.id])).rowCount : (await tx.query('DELETE FROM feature_votes WHERE idea_id=$1 AND user_id=$2', [id, u.id])).rowCount;
      if (changed) await tx.query('UPDATE feature_ideas SET votes=votes+$2 WHERE id=$1', [id, b.vote ? 1 : -1]);
      return (await tx.query<{ votes: number }>('SELECT votes FROM feature_ideas WHERE id=$1', [id])).rows[0]!.votes;
    });
    res.json({ votes, voted: b.vote });
  });

  r.post('/admin/ideas/:id', async (req, res) => {
    const actor = staff(req);
    const id = parse(uuid, req.params.id);
    const b = parse(z.object({ status: z.enum(['open', 'planned', 'done', 'declined', 'removed']), staffNote: z.string().trim().max(500).optional(), reason }), req.body);
    await withTx(db, async (tx) => {
      const i = (await tx.query('SELECT author_id, title, status FROM feature_ideas WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!i) throw notFound('Idea');
      await tx.query('UPDATE feature_ideas SET status=$2, staff_note=COALESCE($3, staff_note) WHERE id=$1', [id, b.status, b.staffNote ?? null]);
      await tx.query("UPDATE content_reports SET status='resolved' WHERE kind='idea' AND target_id=$1 AND status='open'", [id]);
      if (b.status !== i.status && b.status !== 'removed') await notify(tx, i.author_id, { kind: 'idea', title: `Your idea "${i.title}" is now ${b.status}`, body: b.staffNote ?? '', link: '/community/ideas', dedupeKey: `idea:${id}:${b.status}` });
      await checkContributorBadges(tx, i.author_id);
      await audit(tx, actor.id, 'idea.status', `idea:${id}`, { from: i.status, to: b.status, reason: b.reason });
    });
    res.json({ ok: true });
  });

  /* ---------- Activity feed (SOC-012) ---------- */

  r.get('/me/feed', rateLimit('feed', 60, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const out = await db.query(`WITH f AS (SELECT u.id FROM friendships fr JOIN users u ON u.id=fr.friend_id WHERE fr.user_id=$1 AND u.share_activity AND u.deleted_at IS NULL AND ${notBlocked('u.id', '$1')})
      SELECT * FROM (
        SELECT 'achievement' AS kind, ua.user_id, ua.unlocked_at AS at, a.name AS what, g.slug AS slug, g.title AS game FROM user_achievements ua JOIN achievements a ON a.id=ua.achievement_id LEFT JOIN games g ON g.id=a.game_id WHERE ua.user_id IN (SELECT id FROM f) AND ua.unlocked_at > now() - interval '14 days'
        UNION ALL SELECT 'tournament-win', t.champion, t.starts_at + (t.rounds * t.round_hours) * interval '1 hour', t.title, t.slug, NULL FROM tournaments t WHERE t.champion IN (SELECT id FROM f) AND t.status='finished' AND t.starts_at > now() - interval '30 days'
        UNION ALL SELECT 'review', r.user_id, r.created_at, NULL, g.slug, g.title FROM game_reviews r JOIN games g ON g.id=r.game_id WHERE r.user_id IN (SELECT id FROM f) AND r.status='visible' AND r.created_at > now() - interval '14 days'
        UNION ALL SELECT 'thread', t.author_id, t.created_at, t.title, t.id::text, NULL FROM forum_threads t WHERE t.author_id IN (SELECT id FROM f) AND t.status='visible' AND t.group_id IS NULL AND t.created_at > now() - interval '14 days'
        UNION ALL SELECT 'season-tier', sc.user_id, sc.claimed_at, 'Tier ' || sc.ref, sc.season_id, NULL FROM season_claims sc WHERE sc.user_id IN (SELECT id FROM f) AND sc.kind='tier' AND sc.claimed_at > now() - interval '14 days'
      ) x ORDER BY at DESC LIMIT 50`, [u.id]);
    const names = new Map((await db.query(`SELECT id, username, display_name FROM users WHERE id = ANY($1)`, [[...new Set(out.rows.map((x) => x.user_id))]])).rows.map((x) => [x.id, x.display_name ?? x.username ?? 'Player']));
    const me = (await db.query('SELECT share_activity FROM users WHERE id=$1', [u.id])).rows[0];
    res.json({
      sharing: me.share_activity,
      items: out.rows.map((x) => {
        const who = names.get(x.user_id) ?? 'A friend';
        const t: Record<string, [string, string]> = {
          achievement: [`${who} unlocked ${x.what}${x.game ? ` in ${x.game}` : ''}`, x.slug ? `/game/${x.slug}` : '/profile'],
          'tournament-win': [`${who} won ${x.what}`, `/tournaments/${x.slug}`],
          review: [`${who} reviewed ${x.game}`, `/game/${x.slug}#reviews`],
          thread: [`${who} started a discussion: ${x.what}`, `/forums/thread/${x.slug}`],
          'season-tier': [`${who} reached season ${String(x.what).toLowerCase()}`, '/season'],
        };
        const [text, link] = t[x.kind]!;
        return { kind: x.kind, at: x.at, text, link };
      }),
    });
  });

  return r;
}
