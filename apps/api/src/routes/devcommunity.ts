import { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireRole, requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { notify } from '../services/engagement';
import { isUnder16, screenText } from '../services/moderation';
import { reputation } from '../services/reputation';
import { rightsSql, viewerCountry } from '../services/rights';
import { GAME_COLUMNS, toCard } from './games';

const SLUG = z.string().regex(/^[a-z0-9-]{2,60}$/);
/** Jam results rank only entries with at least this many weighted votes. */
export const JAM_MIN_VOTES = 3;
/** The public quality score (DEV-017) is shown only with enough evidence. */
export const QUALITY_MIN = { loads: 50, finishedRuns: 20, ratings: 10 } as const;

/**
 * Developer community (Phase 6 D): devlogs (DEV-012), game jams (DEV-015), featured developers (DIS-025), creator
 * collections (DIS-029) and the public quality score (DEV-017).
 */
export function devCommunityRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const portalOn = async () => !!(await db.query("SELECT enabled FROM feature_flags WHERE key='developer-portal'")).rows[0]?.enabled;
  const devMember = async (req: Request, devGameId: string, min: 'viewer' | 'developer' = 'developer') => {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw new ApiError(404, 'not_found', 'The developer portal is not open yet');
    const row = (await db.query(`SELECT m.role, dg.game_id, g.slug, g.title, g.status FROM dev_games dg JOIN games g ON g.id=dg.game_id
      JOIN studio_members m ON m.studio_id=dg.studio_id AND m.user_id=$2 JOIN developers d ON d.user_id=$2 AND d.status='active' WHERE dg.id=$1`, [devGameId, u.id])).rows[0];
    if (!row) throw notFound('Game');
    if (min === 'developer' && row.role === 'viewer') throw forbidden('You need the developer role in this studio');
    return { u, g: row as { role: string; game_id: string; slug: string; title: string; status: string } };
  };

  /* ---------- DEV-012 devlogs ---------- */
  r.post('/dev/games/:id/devlogs', rateLimit('devlog', 10, 60 * 60_000), async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const { u, g } = await devMember(req, id);
    const b = parse(z.object({ title: z.string().trim().min(3).max(120), body: z.string().trim().min(10).max(8000) }), req.body);
    const screen = screenText(`${b.title}\n${b.body}`, { under16: await isUnder16(db, u.id) });
    const row = (await db.query('INSERT INTO devlogs(dev_game_id,author_id,title,body,status,hold_reasons) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, status',
      [id, u.id, b.title, b.body, screen.hold ? 'pending' : 'visible', screen.reasons])).rows[0];
    if (row.status === 'visible' && g.status === 'published') await tellFollowers(g.game_id, g.slug, g.title, b.title, row.id);
    res.status(201).json({ id: row.id, status: row.status, ...(screen.hold ? { note: `Held for a moderator: ${screen.reasons.join(', ')}` } : {}) });
  });
  const tellFollowers = async (gameId: string, slug: string, title: string, post: string, id: string) => {
    const ids = (await db.query<{ user_id: string }>("SELECT user_id FROM follows WHERE kind='game' AND target=$1", [slug])).rows;
    for (const { user_id } of ids) await notify(db, user_id, { kind: 'follow', title: `New devlog for ${title}`, body: post, link: `/game/${slug}#devlog`, dedupeKey: `devlog:${id}:${user_id}` });
    void gameId;
  };
  r.get('/games/:slug/devlogs', async (req, res) => {
    const rows = (await db.query(`SELECT d.id, d.title, d.body, d.created_at, d.edited_at, u.display_name AS author FROM devlogs d JOIN dev_games dg ON dg.id=d.dev_game_id
      JOIN games g ON g.id=dg.game_id LEFT JOIN users u ON u.id=d.author_id WHERE g.slug=$1 AND g.status='published' AND d.status='visible' ORDER BY d.created_at DESC LIMIT 20`, [parse(SLUG, req.params.slug)])).rows;
    res.json({ items: rows });
  });
  r.post('/devlogs/:id/report', rateLimit('report', 20, 60 * 60_000), async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.object({ reason: z.enum(['spam', 'harassment', 'hate', 'personal-info', 'child-safety', 'cheating', 'other']), note: z.string().max(500).default('') }), req.body);
    const id = parse(z.string().uuid(), req.params.id);
    if (!(await db.query("SELECT 1 FROM devlogs WHERE id=$1 AND status='visible'", [id])).rowCount) throw notFound('Devlog');
    await db.query("INSERT INTO content_reports(kind,target_id,reporter_id,reason,note) VALUES ('devlog',$1,$2,$3,$4)", [id, u.id, b.reason, b.note]);
    res.status(201).json({ ok: true });
  });
  r.get('/admin/devlogs', async (req, res) => {
    requireRole(req, 'admin', 'editor');
    res.json({ items: (await db.query(`SELECT d.id, d.title, d.body, d.status, d.hold_reasons, d.created_at, g.slug,
        (SELECT count(*)::int FROM content_reports c WHERE c.kind='devlog' AND c.target_id=d.id AND c.status='open') AS reports
      FROM devlogs d JOIN dev_games dg ON dg.id=d.dev_game_id JOIN games g ON g.id=dg.game_id
      WHERE d.status='pending' OR EXISTS (SELECT 1 FROM content_reports c WHERE c.kind='devlog' AND c.target_id=d.id AND c.status='open') ORDER BY d.created_at`)).rows });
  });
  r.post('/admin/devlogs/:id/:action', async (req, res) => {
    const a = requireRole(req, 'admin', 'editor');
    const action = parse(z.enum(['approve', 'hide', 'remove']), req.params.action);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const id = parse(z.string().uuid(), req.params.id);
    const d = (await db.query(`UPDATE devlogs SET status=$2 WHERE id=$1 RETURNING id, title, status, dev_game_id`, [id, action === 'approve' ? 'visible' : action === 'hide' ? 'hidden' : 'removed'])).rows[0];
    if (!d) throw notFound('Devlog');
    await db.query("UPDATE content_reports SET status='resolved' WHERE kind='devlog' AND target_id=$1", [id]);
    await audit(db, a.id, `devlog.${action}`, `devlog:${id}`, { reason });
    if (action === 'approve') {
      const g = (await db.query("SELECT g.id, g.slug, g.title FROM dev_games dg JOIN games g ON g.id=dg.game_id WHERE dg.id=$1 AND g.status='published'", [d.dev_game_id])).rows[0];
      if (g) await tellFollowers(g.id, g.slug, g.title, d.title, d.id);
    }
    res.json({ ok: true });
  });

  /* ---------- DEV-015 game jams ---------- */
  const jamOf = async (slug: string) => {
    const j = (await db.query("SELECT * FROM jams WHERE slug=$1 AND status='published'", [slug])).rows[0];
    if (!j) throw notFound('Jam');
    return j;
  };
  const phase = (j: { submit_from: Date; submit_until: Date; vote_until: Date }) => {
    const n = Date.now();
    return n < +j.submit_from ? 'upcoming' : n < +j.submit_until ? 'submissions' : n < +j.vote_until ? 'voting' : 'results';
  };
  r.get('/jams', async (_req, res) => {
    const rows = (await db.query("SELECT slug, title, theme, submit_from, submit_until, vote_until, (SELECT count(*)::int FROM jam_entries e WHERE e.jam_id=j.id) AS entries FROM jams j WHERE status='published' ORDER BY submit_from DESC LIMIT 50")).rows;
    res.json({ items: rows.map((j) => ({ ...j, phase: phase(j) })) });
  });
  r.get('/jams/:slug', async (req, res) => {
    const j = await jamOf(parse(SLUG, req.params.slug));
    const ph = phase(j);
    const entries = (await db.query(`SELECT dg.id AS entry_id, ${GAME_COLUMNS},
        (SELECT count(*)::int FROM jam_votes v WHERE v.jam_id=$1 AND v.dev_game_id=dg.id AND v.weight > 0) AS votes,
        (SELECT sum(v.score * v.weight) / NULLIF(sum(v.weight), 0) FROM jam_votes v WHERE v.jam_id=$1 AND v.dev_game_id=dg.id) AS weighted
      FROM jam_entries e JOIN dev_games dg ON dg.id=e.dev_game_id JOIN games g ON g.id=dg.game_id WHERE e.jam_id=$1 AND g.status='published' ORDER BY e.submitted_at`, [j.id])).rows;
    // Scores stay hidden until voting ends, so early votes can't steer later ones.
    const items = entries.map((e) => ({ entryId: e.entry_id, game: toCard(e), ...(ph === 'results' ? { votes: e.votes, score: e.votes >= JAM_MIN_VOTES && e.weighted !== null ? Math.round(Number(e.weighted) * 100) / 100 : null } : {}) }));
    if (ph === 'results') items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    res.json({ slug: j.slug, title: j.title, theme: j.theme, description: j.description, rules: j.rules, submitFrom: j.submit_from, submitUntil: j.submit_until, voteUntil: j.vote_until, phase: ph, minVotes: JAM_MIN_VOTES, entries: items,
      prizes: 'Recognition only: the top entries are featured on the jam page and the home page. There are no cash prizes.' });
  });
  r.post('/jams/:slug/entries', async (req, res) => {
    const j = await jamOf(parse(SLUG, req.params.slug));
    const { devGameId } = parse(z.object({ devGameId: z.string().uuid() }), req.body);
    const { u, g } = await devMember(req, devGameId);
    if (phase(j) !== 'submissions') throw conflict('This jam is not taking entries right now');
    if (g.status !== 'published') throw conflict('Release the game before entering it');
    await db.query('INSERT INTO jam_entries(jam_id,dev_game_id,submitted_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [j.id, devGameId, u.id]);
    res.status(201).json({ ok: true });
  });
  r.post('/jams/:slug/votes', rateLimit('jam-vote', 60, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const j = await jamOf(parse(SLUG, req.params.slug));
    const b = parse(z.object({ entryId: z.string().uuid(), score: z.number().int().min(1).max(5) }), req.body);
    if (phase(j) !== 'voting') throw conflict('Voting is not open');
    const entry = (await db.query('SELECT dg.game_id, dg.studio_id FROM jam_entries e JOIN dev_games dg ON dg.id=e.dev_game_id WHERE e.jam_id=$1 AND e.dev_game_id=$2', [j.id, b.entryId])).rows[0];
    if (!entry) throw notFound('Entry');
    if ((await db.query('SELECT 1 FROM studio_members WHERE studio_id=$1 AND user_id=$2', [entry.studio_id, u.id])).rowCount) throw forbidden('You cannot vote for your own studio');
    // You can only rate what you have played (a finished run since the jam opened): blocks drive-by brigading.
    if (!(await db.query("SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' AND NOT preview AND started_at >= $3 LIMIT 1", [u.id, entry.game_id, j.submit_from])).rowCount) throw forbidden('Play this entry to the end before rating it');
    const rep = await reputation(db, u.id);
    if (!rep.eligible) throw forbidden(`You can't vote yet: ${rep.reasons.join(', ')}`);
    const created = (await db.query('SELECT created_at FROM users WHERE id=$1', [u.id])).rows[0].created_at as Date;
    // Accounts made after the jam started count for a quarter: a burst of new accounts can't swing the result.
    const weight = Math.max(0.1, rep.score) * (+created > +j.submit_from ? 0.25 : 1);
    await db.query(`INSERT INTO jam_votes(jam_id,dev_game_id,user_id,score,weight) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (jam_id,dev_game_id,user_id) DO UPDATE SET score=EXCLUDED.score, weight=EXCLUDED.weight, created_at=now()`, [j.id, b.entryId, u.id, b.score, weight]);
    res.json({ ok: true, weight: Math.round(weight * 100) / 100 });
  });
  r.get('/admin/jams', async (req, res) => {
    requireRole(req, 'admin');
    res.json({ items: (await db.query('SELECT id, slug, title, theme, status, submit_from, submit_until, vote_until FROM jams ORDER BY created_at DESC')).rows });
  });
  r.post('/admin/jams', async (req, res) => {
    const a = requireRole(req, 'admin');
    const b = parse(z.object({ slug: SLUG, title: z.string().trim().min(3).max(80), theme: z.string().trim().min(2).max(80), description: z.string().max(2000).default(''), rules: z.string().max(4000).default(''),
      submitFrom: z.coerce.date(), submitUntil: z.coerce.date(), voteUntil: z.coerce.date(), publish: z.boolean().default(false), reason: z.string().trim().min(3).max(300) }), req.body);
    if (!(b.submitFrom < b.submitUntil && b.submitUntil < b.voteUntil)) throw badRequest('Dates must go: entries open, entries close, voting closes');
    if (/\b(cash|money|prize money|\$|₹|€|£)\b/i.test(`${b.description} ${b.rules}`)) throw badRequest('Jams have no cash prizes. Remove money from the description and rules.');
    const row = (await db.query('INSERT INTO jams(slug,title,theme,description,rules,submit_from,submit_until,vote_until,status,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [b.slug, b.title, b.theme, b.description, b.rules, b.submitFrom, b.submitUntil, b.voteUntil, b.publish ? 'published' : 'draft', a.id]).catch((e) => { if (e.code === '23505') throw conflict('That jam address is taken'); throw e; })).rows[0];
    await audit(db, a.id, 'jam.create', `jam:${b.slug}`, { reason: b.reason, publish: b.publish });
    res.status(201).json({ id: row.id });
  });

  /* ---------- DIS-025 featured developers ---------- */
  r.get('/developers', async (req, res) => {
    const q = parse(z.object({ featured: z.enum(['true', 'false']).optional() }), req.query);
    const rows = (await db.query(`SELECT d.slug, d.display_name, d.bio, (d.verified_at IS NOT NULL) AS verified,
        (SELECT count(*)::int FROM dev_games dg JOIN studio_members m ON m.studio_id=dg.studio_id JOIN games g ON g.id=dg.game_id WHERE m.user_id=d.user_id AND g.status='published') AS games
      FROM developers d WHERE d.status='active' ${q.featured === 'true' ? 'AND d.featured_at IS NOT NULL AND d.verified_at IS NOT NULL' : ''} ORDER BY d.featured_at DESC NULLS LAST, d.display_name LIMIT 24`)).rows;
    res.json({ items: rows.filter((d) => d.games > 0).map((d) => ({ slug: d.slug, displayName: d.display_name, bio: d.bio, verified: d.verified, games: d.games })) });
  });
  r.post('/admin/featured-developers/:slug', async (req, res) => {
    const a = requireRole(req, 'admin');
    const b = parse(z.object({ featured: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    const d = (await db.query('UPDATE developers SET featured_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE slug=$1 AND ($2 = false OR verified_at IS NOT NULL) RETURNING slug', [req.params.slug, b.featured])).rows[0];
    if (!d) throw badRequest('Only verified developers can be featured');
    await audit(db, a.id, b.featured ? 'developer.feature' : 'developer.unfeature', `developer:${d.slug}`, { reason: b.reason });
    res.json({ ok: true });
  });

  /* ---------- DIS-029 creator collections ---------- */
  r.post('/dev/collections', rateLimit('collection', 20, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    if (!(await portalOn())) throw new ApiError(404, 'not_found', 'The developer portal is not open yet');
    const dev = (await db.query("SELECT user_id FROM developers WHERE user_id=$1 AND status='active'", [u.id])).rows[0];
    if (!dev) throw forbidden('Register as a developer first');
    const b = parse(z.object({ slug: SLUG, title: z.string().trim().min(3).max(80), description: z.string().trim().max(600).default(''), games: z.array(SLUG).min(1).max(24) }), req.body);
    const ids = (await db.query<{ id: string; slug: string }>("SELECT id, slug FROM games WHERE slug = ANY($1) AND status='published'", [b.games])).rows;
    if (ids.length !== new Set(b.games).size) throw badRequest('Every game must be published on the platform');
    const ordered = b.games.map((s) => ids.find((x) => x.slug === s)!.id);
    const screen = screenText(`${b.title}\n${b.description}`, { under16: false });
    await db.query(`INSERT INTO creator_collections(developer_id,slug,title,description,game_ids,status) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (developer_id,slug) DO UPDATE SET title=EXCLUDED.title, description=EXCLUDED.description, game_ids=EXCLUDED.game_ids, status=EXCLUDED.status, updated_at=now()`,
      [u.id, b.slug, b.title, b.description, [...new Set(ordered)], screen.hold ? 'pending' : 'visible']);
    res.status(201).json({ status: screen.hold ? 'pending' : 'visible', ...(screen.hold ? { note: `Held for a moderator: ${screen.reasons.join(', ')}` } : {}) });
  });
  r.get('/developers/:slug/collections', async (req, res) => {
    const rows = (await db.query(`SELECT c.slug, c.title, c.description, cardinality(c.game_ids) AS games FROM creator_collections c JOIN developers d ON d.user_id=c.developer_id
      WHERE d.slug=$1 AND d.status='active' AND c.status='visible' ORDER BY c.updated_at DESC`, [req.params.slug])).rows;
    res.json({ items: rows });
  });
  r.get('/developers/:slug/collections/:c', async (req, res) => {
    const c = (await db.query(`SELECT c.*, d.display_name FROM creator_collections c JOIN developers d ON d.user_id=c.developer_id
      WHERE d.slug=$1 AND c.slug=$2 AND d.status='active' AND c.status='visible'`, [req.params.slug, req.params.c])).rows[0];
    if (!c) throw notFound('Collection');
    const games = (await db.query(`SELECT ${GAME_COLUMNS} FROM games g WHERE g.id = ANY($1) AND g.status='published' AND ${rightsSql(await viewerCountry(db, req))}`, [c.game_ids])).rows;
    const byId = new Map(games.map((g) => [g.id, g]));
    res.json({ slug: c.slug, title: c.title, description: c.description, by: { slug: req.params.slug, displayName: c.display_name }, games: (c.game_ids as string[]).filter((id) => byId.has(id)).map((id) => toCard(byId.get(id)!)) });
  });
  r.post('/developers/:slug/collections/:c/report', async (req, res) => {
    const u = requireUser(req);
    const b = parse(z.object({ reason: z.enum(['spam', 'harassment', 'hate', 'personal-info', 'child-safety', 'cheating', 'other']), note: z.string().max(500).default('') }), req.body);
    const c = (await db.query("SELECT c.id FROM creator_collections c JOIN developers d ON d.user_id=c.developer_id WHERE d.slug=$1 AND c.slug=$2 AND c.status='visible'", [req.params.slug, req.params.c])).rows[0];
    if (!c) throw notFound('Collection');
    await db.query("INSERT INTO content_reports(kind,target_id,reporter_id,reason,note) VALUES ('collection',$1,$2,$3,$4)", [c.id, u.id, b.reason, b.note]);
    res.status(201).json({ ok: true });
  });

  /* ---------- DEV-017 public quality score ---------- */
  r.get('/games/:slug/quality', async (req, res) => {
    const g = (await db.query("SELECT id FROM games WHERE slug=$1 AND status='published'", [parse(SLUG, req.params.slug)])).rows[0];
    if (!g) throw notFound('Game');
    res.json(await qualityScore(db, g.id));
  });

  return r;
}

/**
 * Public quality score (DEV-017), 0–100, from things players experience, over the last 30 days:
 * loads that work (40%), runs that reach the end (30%) and players' thumbs up (30%). It is separate from the
 * internal QA and certification reports, shown only with enough data, and every part is published with it.
 */
export async function qualityScore(db: pg.Pool | pg.PoolClient, gameId: string) {
  const row = (await db.query(`SELECT
      (SELECT coalesce(sum(ok),0)::int FROM load_stats WHERE game_id=$1 AND day > current_date - 30) AS loads_ok,
      (SELECT coalesce(sum(failed),0)::int FROM load_stats WHERE game_id=$1 AND day > current_date - 30) AS loads_failed,
      (SELECT count(*)::int FROM game_sessions WHERE game_id=$1 AND NOT preview AND started_at > now() - interval '30 days') AS runs,
      (SELECT count(*)::int FROM game_sessions WHERE game_id=$1 AND NOT preview AND status='finished' AND started_at > now() - interval '30 days') AS finished,
      (SELECT count(*) FILTER (WHERE value=1)::int FROM game_ratings WHERE game_id=$1) AS likes,
      (SELECT count(*)::int FROM game_ratings WHERE game_id=$1) AS ratings`, [gameId])).rows[0];
  const loads = row.loads_ok + row.loads_failed;
  const parts = {
    loadSuccess: loads ? row.loads_ok / loads : null,
    finishRate: row.runs ? row.finished / row.runs : null,
    likeShare: row.ratings ? row.likes / row.ratings : null,
  };
  const enough = loads >= QUALITY_MIN.loads && row.finished >= QUALITY_MIN.finishedRuns && row.ratings >= QUALITY_MIN.ratings;
  const score = enough ? Math.round(100 * (0.4 * parts.loadSuccess! + 0.3 * parts.finishRate! + 0.3 * parts.likeShare!)) : null;
  const pct = (v: number | null) => (v === null ? null : Math.round(v * 100));
  return {
    score, enough, minimums: QUALITY_MIN,
    evidence: { loads, finishedRuns: row.finished, runs: row.runs, ratings: row.ratings },
    parts: { loadSuccess: pct(parts.loadSuccess), finishRate: pct(parts.finishRate), likeShare: pct(parts.likeShare) },
    method: 'Last 30 days: loads that worked (40%), runs that reached the end (30%), thumbs up (30%). Separate from our internal review.',
  };
}
