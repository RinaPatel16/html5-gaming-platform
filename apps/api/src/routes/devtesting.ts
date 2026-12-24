import express, { Router, type Request } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requirePlayer, requireRole } from '../auth';
import { withTx } from '../db';
import { badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { BUILDS_DIR } from '../services/devbuilds';
import { reputation } from '../services/reputation';
import { previewToken } from './developers';

/** Community advice needs at least this many voters before it is shown to staff as a signal. */
export const REVIEW_QUORUM = 3;
/** A thumbnail test reports a winner only after this many views of each picture. */
export const THUMB_MIN_VIEWS = 200;
const MAX_THUMB_BYTES = 300 * 1024;

/**
 * Testing and trust tools for developer games: community review advice from trusted reviewers (SOC-018) weighted
 * by reputation (SOC-019), audience tests with cohorts and thresholds (DEV-018), and thumbnail tests (DEV-019).
 */
export function devTestingRoutes(db: pg.Pool) {
  const r = Router();
  const audit = (tx: pg.PoolClient | pg.Pool, actor: string, action: string, target: string, details: object) =>
    tx.query('INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,$2,$3,$4)', [actor, action, target, details]);
  const buildRow = async (id: string) => {
    const b = (await db.query(`SELECT b.*, dg.studio_id, dg.game_id, g.slug, g.title FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id WHERE b.id=$1`, [id])).rows[0];
    if (!b) throw notFound('Build');
    return b;
  };
  const inStudio = async (userId: string, studioId: string) => (await db.query('SELECT role FROM studio_members WHERE user_id=$1 AND studio_id=$2', [userId, studioId])).rows[0]?.role as string | undefined;
  const needDev = async (req: Request, studioId: string) => {
    const u = requirePlayer(req);
    const role = await inStudio(u.id, studioId);
    if (!role) throw notFound('Studio');
    if (role === 'viewer') throw forbidden('You need the developer role in this studio');
    return u;
  };

  /* ---------- SOC-018 / SOC-019 community review ---------- */
  r.post('/admin/users/:username/trusted-reviewer', async (req, res) => {
    const a = requireRole(req, 'admin');
    const b = parse(z.object({ trusted: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    const u = (await db.query('SELECT id FROM users WHERE username=$1 AND deleted_at IS NULL', [req.params.username])).rows[0];
    if (!u) throw notFound('Player');
    if (b.trusted) {
      const rep = await reputation(db, u.id);
      if (!rep.eligible || rep.score < 0.5) throw badRequest(`Not eligible yet (trust ${rep.score}${rep.reasons.length ? `; ${rep.reasons.join(', ')}` : ''}). Trusted reviewers need a trust score of at least 0.5.`);
    }
    await db.query('UPDATE users SET trusted_reviewer_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1', [u.id, b.trusted]);
    await audit(db, a.id, b.trusted ? 'reviewer.trust' : 'reviewer.untrust', `user:${u.id}`, { reason: b.reason });
    res.json({ ok: true });
  });
  r.post('/admin/dev-builds/:id/community', async (req, res) => {
    const a = requireRole(req, 'admin');
    const b = parse(z.object({ open: z.boolean(), reason: z.string().trim().min(3).max(300) }), req.body);
    const build = await buildRow(parse(z.string().uuid(), req.params.id));
    if (b.open && build.status !== 'in_review') throw conflict('Only builds waiting for review can be opened to community reviewers');
    await db.query('UPDATE dev_builds SET community_review=$2 WHERE id=$1', [build.id, b.open]);
    await audit(db, a.id, b.open ? 'dev.community.open' : 'dev.community.close', `build:${build.id}`, { reason: b.reason });
    res.json({ ok: true });
  });
  /** Weighted advice for the staff reviewer. Votes from new or low-trust accounts count for little. */
  const tally = async (buildId: string) => {
    const rows = (await db.query('SELECT vote, reason, weight FROM build_votes WHERE build_id=$1 ORDER BY created_at', [buildId])).rows;
    const w = (v: string) => rows.filter((x) => x.vote === v).reduce((s, x) => s + Number(x.weight), 0);
    const approve = w('approve'), concerns = w('concerns');
    return { voters: rows.length, quorum: REVIEW_QUORUM, approveWeight: Math.round(approve * 100) / 100, concernsWeight: Math.round(concerns * 100) / 100,
      advice: rows.length < REVIEW_QUORUM ? 'not-enough-votes' : approve >= concerns * 2 ? 'leans-approve' : concerns >= approve ? 'has-concerns' : 'mixed',
      concerns: rows.filter((x) => x.vote === 'concerns' && x.reason).map((x) => x.reason) };
  };
  r.get('/admin/dev-builds/:id/community', async (req, res) => {
    requireRole(req, 'admin');
    res.json(await tally(parse(z.string().uuid(), req.params.id)));
  });
  r.get('/community-review', async (req, res) => {
    const u = requirePlayer(req);
    if (!(await db.query('SELECT 1 FROM users WHERE id=$1 AND trusted_reviewer_at IS NOT NULL', [u.id])).rowCount) throw forbidden('Community review is for trusted reviewers');
    const rows = (await db.query(`SELECT b.id, b.version, b.release_notes, g.slug, g.title, dg.ai_disclosure, (SELECT vote FROM build_votes v WHERE v.build_id=b.id AND v.user_id=$1) AS my_vote
      FROM dev_builds b JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id
      WHERE b.community_review AND b.status='in_review' AND NOT EXISTS (SELECT 1 FROM studio_members m WHERE m.studio_id=dg.studio_id AND m.user_id=$1) ORDER BY b.submitted_at`, [u.id])).rows;
    res.json({ items: rows.map((b) => ({ ...b, previewToken: previewToken(b.id, u.id, 120) })) });
  });
  r.post('/community-review/:buildId/vote', rateLimit('review-vote', 30, 60 * 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const b = parse(z.object({ vote: z.enum(['approve', 'concerns']), reason: z.string().trim().max(600).default('') }), req.body);
    if (b.vote === 'concerns' && b.reason.length < 10) throw badRequest('Say what concerns you (at least 10 characters)');
    const build = await buildRow(parse(z.string().uuid(), req.params.buildId));
    if (!(await db.query('SELECT 1 FROM users WHERE id=$1 AND trusted_reviewer_at IS NOT NULL', [u.id])).rowCount) throw forbidden('Community review is for trusted reviewers');
    if (!build.community_review || build.status !== 'in_review') throw conflict('This build is not open for community review');
    if (await inStudio(u.id, build.studio_id)) throw forbidden('You cannot review a game from your own studio');
    if (!(await db.query('SELECT 1 FROM game_sessions WHERE user_id=$1 AND build_id=$2 AND preview LIMIT 1', [u.id, build.id])).rowCount) throw forbidden('Play the build before voting');
    const rep = await reputation(db, u.id);
    if (!rep.eligible) throw forbidden(`You can't vote right now: ${rep.reasons.join(', ')}`);
    const weight = Math.max(0.1, rep.score);
    await db.query(`INSERT INTO build_votes(build_id,user_id,vote,reason,weight) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (build_id,user_id) DO UPDATE SET vote=EXCLUDED.vote, reason=EXCLUDED.reason, weight=EXCLUDED.weight, created_at=now()`, [build.id, u.id, b.vote, b.reason, weight]);
    res.json({ ok: true, weight });
  });

  /* ---------- DEV-018 audience tests ---------- */
  r.post('/me/playtester', async (req, res) => {
    const u = requirePlayer(req);
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    const p = (await db.query('SELECT age_band, managed_by FROM users WHERE id=$1', [u.id])).rows[0];
    if (on && (p.managed_by || p.age_band === 'under-13' || p.age_band === '13-15')) throw forbidden('Trying unreleased games is for players 16 and over');
    await db.query('UPDATE users SET playtester_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1', [u.id, on]);
    res.json({ playtester: on });
  });
  const evaluate = async (buildId: string) => {
    const t = (await db.query('SELECT * FROM audience_tests WHERE build_id=$1', [buildId])).rows[0];
    if (!t) return null;
    const ev = (await db.query('SELECT stage, count(*)::int AS n FROM audience_events WHERE build_id=$1 GROUP BY stage', [buildId])).rows;
    const n = (s: string) => ev.find((x) => x.stage === s)?.n ?? 0;
    // Finishes come from real recorded runs of this build, not from what the page reports.
    const finished = (await db.query(`SELECT count(DISTINCT s.user_id)::int AS n FROM game_sessions s JOIN audience_events e ON e.build_id=s.build_id AND e.user_id=s.user_id AND e.stage='opened'
      WHERE s.build_id=$1 AND s.preview AND s.status='finished'`, [buildId])).rows[0].n;
    const opened = n('opened'), loaded = n('loaded'), failed = n('failed'), liked = n('liked'), disliked = n('disliked');
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    const funnel = { offered: n('offered'), opened, loaded, failed, finished, liked, disliked, finishPct: pct(finished, opened), failPct: pct(failed, loaded + failed), likePct: pct(liked, liked + disliked) };
    let status = t.status as string;
    if (status === 'running' && opened >= t.cohort) {
      const pass = funnel.finishPct >= t.min_finish_pct && funnel.failPct <= t.max_fail_pct && funnel.likePct >= t.min_like_pct;
      status = pass ? 'passed' : 'failed';
      await db.query('UPDATE audience_tests SET status=$2, ended_at=now() WHERE build_id=$1 AND status=$3', [buildId, status, 'running']);
    }
    return { status, cohort: t.cohort, thresholds: { minFinishPct: t.min_finish_pct, maxFailPct: t.max_fail_pct, minLikePct: t.min_like_pct }, funnel };
  };
  r.post('/dev/builds/:id/audience-test', async (req, res) => {
    const build = await buildRow(parse(z.string().uuid(), req.params.id));
    const u = await needDev(req, build.studio_id);
    const b = parse(z.object({ cohort: z.number().int().min(5).max(500), minFinishPct: z.number().int().min(0).max(100).default(40), maxFailPct: z.number().int().min(0).max(100).default(5), minLikePct: z.number().int().min(0).max(100).default(60) }), req.body);
    if (build.status !== 'approved') throw conflict('Audience tests are for approved builds that are not released yet');
    await db.query('INSERT INTO audience_tests(build_id,cohort,min_finish_pct,max_fail_pct,min_like_pct,started_by) VALUES ($1,$2,$3,$4,$5,$6)', [build.id, b.cohort, b.minFinishPct, b.maxFailPct, b.minLikePct, u.id])
      .catch((e) => { if (e.code === '23505') throw conflict('This build already has an audience test'); throw e; });
    res.status(201).json(await evaluate(build.id));
  });
  r.get('/dev/builds/:id/audience-test', async (req, res) => {
    const build = await buildRow(parse(z.string().uuid(), req.params.id));
    const u = requirePlayer(req);
    if (!(await inStudio(u.id, build.studio_id))) throw notFound('Build');
    const out = await evaluate(build.id);
    if (!out) throw notFound('Audience test');
    res.json(out);
  });
  r.post('/dev/builds/:id/audience-test/stop', async (req, res) => {
    const build = await buildRow(parse(z.string().uuid(), req.params.id));
    await needDev(req, build.studio_id);
    await db.query("UPDATE audience_tests SET status='stopped', ended_at=now() WHERE build_id=$1 AND status='running'", [build.id]);
    res.json(await evaluate(build.id));
  });
  r.get('/playtests', async (req, res) => {
    const u = requirePlayer(req);
    if (!(await db.query('SELECT 1 FROM users WHERE id=$1 AND playtester_at IS NOT NULL', [u.id])).rowCount) { res.json({ playtester: false, items: [] }); return; }
    const rows = (await db.query(`SELECT b.id, b.version, g.slug, g.title, g.short_description, dg.ai_disclosure FROM audience_tests t JOIN dev_builds b ON b.id=t.build_id
      JOIN dev_games dg ON dg.id=b.dev_game_id JOIN games g ON g.id=dg.game_id
      WHERE t.status='running' AND NOT EXISTS (SELECT 1 FROM studio_members m WHERE m.studio_id=dg.studio_id AND m.user_id=$1)
        AND NOT EXISTS (SELECT 1 FROM audience_events e WHERE e.build_id=b.id AND e.user_id=$1 AND e.stage IN ('liked','disliked')) ORDER BY t.started_at LIMIT 10`, [u.id])).rows;
    for (const b of rows) await db.query("INSERT INTO audience_events(build_id,user_id,stage) VALUES ($1,$2,'offered') ON CONFLICT DO NOTHING", [b.id, u.id]);
    res.json({ playtester: true, items: rows.map((b) => ({ buildId: b.id, version: b.version, slug: b.slug, title: b.title, shortDescription: b.short_description, aiDisclosure: b.ai_disclosure, token: previewToken(b.id, u.id, 120) })) });
  });
  r.post('/playtests/:buildId/event', rateLimit('playtest-event', 60, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const { stage } = parse(z.object({ stage: z.enum(['opened', 'loaded', 'failed', 'liked', 'disliked']) }), req.body);
    const id = parse(z.string().uuid(), req.params.buildId);
    if (!(await db.query("SELECT 1 FROM audience_events WHERE build_id=$1 AND user_id=$2 AND stage='offered'", [id, u.id])).rowCount) throw forbidden('This test was not offered to you');
    if ((stage === 'liked' || stage === 'disliked') && (await db.query("SELECT 1 FROM audience_events WHERE build_id=$1 AND user_id=$2 AND stage IN ('liked','disliked')", [id, u.id])).rowCount) throw conflict('You already rated this test');
    await db.query('INSERT INTO audience_events(build_id,user_id,stage) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, u.id, stage]);
    await evaluate(id);
    res.json({ ok: true });
  });

  /* ---------- DEV-019 thumbnail tests ---------- */
  const sniff = (b: Buffer): string | null =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
      : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
        : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : null;
  const devGame = async (req: Request) => {
    const g = (await db.query('SELECT dg.id, dg.studio_id, dg.game_id, g.thumbnail_path FROM dev_games dg JOIN games g ON g.id=dg.game_id WHERE dg.id=$1', [parse(z.string().uuid(), req.params.id)])).rows[0];
    if (!g) throw notFound('Game');
    return g;
  };
  r.post('/dev/games/:id/thumb-test', express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: MAX_THUMB_BYTES }), async (req, res) => {
    const g = await devGame(req);
    await needDev(req, g.studio_id);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Send a PNG, JPEG or WebP picture');
    const ext = sniff(req.body);
    if (!ext) throw badRequest('That is not a PNG, JPEG or WebP picture');
    const out = await withTx(db, async (tx) => {
      if ((await tx.query("SELECT 1 FROM thumb_tests WHERE dev_game_id=$1 AND status='running'", [g.id])).rowCount) throw conflict('End the running thumbnail test first');
      const t = (await tx.query("INSERT INTO thumb_tests(dev_game_id,path_b) VALUES ($1,'pending') RETURNING id", [g.id])).rows[0];
      const dir = join(BUILDS_DIR, 'thumbs');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${t.id}.${ext}`), req.body);
      await tx.query('UPDATE thumb_tests SET path_b=$2 WHERE id=$1', [t.id, `/dev/thumbs/${t.id}.${ext}`]);
      return t.id as string;
    });
    res.status(201).json({ id: out });
  });
  r.get('/dev/games/:id/thumb-test', async (req, res) => {
    const g = await devGame(req);
    const u = requirePlayer(req);
    if (!(await inStudio(u.id, g.studio_id))) throw notFound('Game');
    const t = (await db.query('SELECT * FROM thumb_tests WHERE dev_game_id=$1 ORDER BY started_at DESC LIMIT 1', [g.id])).rows[0];
    if (!t) throw notFound('Thumbnail test');
    res.json(await thumbResult(db, t));
  });
  r.post('/dev/games/:id/thumb-test/end', async (req, res) => {
    const g = await devGame(req);
    await needDev(req, g.studio_id);
    const { keep } = parse(z.object({ keep: z.enum(['a', 'b']) }), req.body);
    const t = (await db.query("UPDATE thumb_tests SET status='ended', winner=$2, ended_at=now() WHERE dev_game_id=$1 AND status='running' RETURNING *", [g.id, keep])).rows[0];
    if (!t) throw notFound('Running thumbnail test');
    if (keep === 'b') await db.query('UPDATE games SET thumbnail_path=$2 WHERE id=$1', [g.game_id, t.path_b]);
    res.json({ ok: true, kept: keep });
  });
  r.post('/telemetry/thumb', rateLimit('thumb-telemetry', 300, 60_000), async (req, res) => {
    const b = parse(z.object({ test: z.string().uuid(), variant: z.enum(['a', 'b']), event: z.enum(['view', 'click']) }), req.body);
    await db.query(`INSERT INTO thumb_stats(test_id,variant,views,clicks) SELECT id,$2,$3,$4 FROM thumb_tests WHERE id=$1 AND status='running'
      ON CONFLICT (test_id,day,variant) DO UPDATE SET views=thumb_stats.views+EXCLUDED.views, clicks=thumb_stats.clicks+EXCLUDED.clicks`, [b.test, b.variant, b.event === 'view' ? 1 : 0, b.event === 'click' ? 1 : 0]);
    res.status(204).end();
  });

  return r;
}

/** Click-through per picture and a two-sided two-proportion z-test; a winner is named only with enough views and p < 0.05. */
export async function thumbResult(db: pg.Pool, t: { id: string; status: string; winner: string | null; path_b: string }) {
  const rows = (await db.query('SELECT variant, sum(views)::int AS views, sum(clicks)::int AS clicks FROM thumb_stats WHERE test_id=$1 GROUP BY variant', [t.id])).rows;
  const get = (v: string) => rows.find((x) => x.variant === v) ?? { views: 0, clicks: 0 };
  const a = get('a'), b = get('b');
  const ctr = (x: { views: number; clicks: number }) => (x.views ? x.clicks / x.views : 0);
  let p: number | null = null;
  if (a.views >= THUMB_MIN_VIEWS && b.views >= THUMB_MIN_VIEWS) {
    const pool = (a.clicks + b.clicks) / (a.views + b.views);
    const se = Math.sqrt(pool * (1 - pool) * (1 / a.views + 1 / b.views));
    const z = se ? (ctr(b) - ctr(a)) / se : 0;
    p = 2 * (1 - normCdf(Math.abs(z)));
  }
  const better = p !== null && p < 0.05 ? (ctr(b) > ctr(a) ? 'b' : 'a') : null;
  return { id: t.id, status: t.status, kept: t.winner, pathB: t.path_b, minViews: THUMB_MIN_VIEWS,
    a: { ...a, ctrPct: Math.round(ctr(a) * 1000) / 10 }, b: { ...b, ctrPct: Math.round(ctr(b) * 1000) / 10 },
    pValue: p === null ? null : Math.round(p * 1000) / 1000, better };
}
/** Standard normal CDF (Abramowitz–Stegun 7.1.26). */
function normCdf(x: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
