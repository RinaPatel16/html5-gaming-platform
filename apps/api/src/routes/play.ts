import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { createHmac } from 'node:crypto';
import { config } from '../config';
import { requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, notFound, parse, rateLimit } from '../http';
import { randomBytes } from 'node:crypto';
import { randomSeed } from '../security';
import { verifySubmission } from '../verifiers';
import { achievementsFor, awardXp, rewardedSessionsToday } from '../services/rewards';
import { rewardRules } from '../services/settings';
import { eventChallenge, grantAchievements, maybeRewardReferral, notify, notifyCompletedQuests, prefsFor, type EventPeriod } from '../services/engagement';

export const DAILY_ARCHIVE_START = '2026-12-01';
export const utcToday = () => new Date().toISOString().slice(0, 10);

/** Daily seeds come from a server secret so nobody can compute a future board in advance (review M3). */
export function serverDailySeed(slug: string, isoDate: string): number {
  return createHmac('sha256', config.dailySeedSecret).update(`daily:${slug}:${isoDate}`).digest().readUInt32BE(0);
}

export const CHALLENGE_CODE = /^[a-z2-9]{10}$/;
const CHALLENGE_DAYS = 14;
const CHALLENGES_PER_DAY = 30;
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newChallengeCode() {
  return Array.from(randomBytes(10), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

async function challengeView(db: pg.Pool, code: string, viewerId?: string) {
  const c = await db.query(`SELECT c.code, c.target_score, c.created_at, c.expires_at, c.creator_id, (c.expires_at <= now()) AS expired,
      g.slug, g.title, g.status, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
    FROM challenges c JOIN games g ON g.id=c.game_id JOIN users u ON u.id=c.creator_id WHERE c.code=$1 AND u.deleted_at IS NULL`, [code]);
  const row = c.rows[0];
  if (!row || row.status !== 'published') throw notFound('Challenge');
  const attempts = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
      FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.challenge_code=$1 AND s.status='finished' AND NOT s.assisted AND s.integrity IN ('verified','plausible') AND u.deleted_at IS NULL
      ORDER BY s.user_id, s.score DESC, s.finished_at ASC) best ORDER BY score DESC, finished_at ASC LIMIT 20`, [code]);
  const board = attempts.rows
    .map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score, beat: a.score > row.target_score, isMe: a.user_id === viewerId }));
  return {
    code: row.code, path: `/challenge/${row.code}`, game: { slug: row.slug, title: row.title },
    setBy: displayName(row), isMine: row.creator_id === viewerId, target: row.target_score,
    createdAt: row.created_at, expiresAt: row.expires_at, expired: row.expired, attempts: board,
  };
}

/** Public name on boards. Players who chose privacy (default for under-16s, USR-014/USR-017) appear as "Player XXXX". */
function displayName(row: { username: string | null; display_name: string | null; kind: string; id: string; show_on_leaderboards?: boolean }) {
  if (row.kind === 'guest') return `Guest ${row.id.slice(0, 4).toUpperCase()}`;
  if (row.show_on_leaderboards === false) return `Player ${row.id.slice(0, 4).toUpperCase()}`;
  return row.display_name ?? row.username ?? 'Player';
}

/** Games that support shared seeds (the daily capability) can host weekly and monthly challenges. */
export async function seededGameSlugs(db: pg.Pool | pg.PoolClient): Promise<string[]> {
  return (await db.query<{ slug: string }>("SELECT slug FROM games WHERE status='published' AND 'daily' = ANY(capabilities) ORDER BY slug")).rows.map((r) => r.slug);
}

async function eventView(db: pg.Pool, period: EventPeriod, viewerId?: string) {
  const ev = eventChallenge(period, await seededGameSlugs(db));
  const g = await db.query('SELECT id, slug, title, short_description FROM games WHERE slug=$1', [ev.slug]);
  const game = g.rows[0];
  const board = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
      FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.game_id=$1 AND s.mode=$2 AND s.daily_date=$3 AND s.status='finished' AND NOT s.assisted AND s.integrity IN ('verified','plausible') AND u.deleted_at IS NULL
      ORDER BY s.user_id, s.score DESC, s.finished_at ASC) best ORDER BY score DESC, finished_at ASC LIMIT 20`, [game.id, period, ev.start]);
  const mine = viewerId ? await db.query(`SELECT max(score)::int AS best, count(*)::int AS attempts FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND mode=$3 AND daily_date=$4 AND status='finished'`, [viewerId, game.id, period, ev.start]) : null;
  return {
    period, key: ev.key, startsOn: ev.start, endsAt: ev.endsAt,
    game: { slug: game.slug, title: game.title, shortDescription: game.short_description },
    myBest: mine?.rows[0]?.best ?? null, myAttempts: mine?.rows[0]?.attempts ?? 0,
    entries: board.rows.map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score, isMe: a.user_id === viewerId })),
    rules: 'Everyone plays the same course all period. Play as often as you like; your best confirmed run without hints counts.',
  };
}

export function playRoutes(db: pg.Pool) {
  const r = Router();

  /** Start a play session. The server chooses the seed; daily mode allows one ranked attempt per day. */
  r.post('/game-sessions', rateLimit('session-start', 40, 60_000), async (req, res) => {
    const user = requireUser(req);
    const body = parse(z.object({
      gameSlug: z.string().regex(/^[a-z0-9-]{2,60}$/),
      mode: z.enum(['ranked', 'daily', 'practice', 'weekly', 'monthly']).default('ranked'),
      dailyDate: z.string().date().optional(), // practice replays of archived dailies (GAP-M03)
      challengeCode: z.string().regex(CHALLENGE_CODE).optional(), // play a friend's Challenge Link (TRN-005)
    }), req.body);
    const g = await db.query('SELECT id, slug, capabilities FROM games WHERE slug=$1 AND status=\'published\'', [body.gameSlug]);
    const game = g.rows[0];
    if (!game) throw notFound('Game');
    const caps: string[] = game.capabilities;
    let mode: 'ranked' | 'daily' | 'practice' | 'challenge' | 'weekly' | 'monthly' = body.mode;
    let seed = randomSeed();
    let dailyDate: string | null = null;
    let note: string | undefined;
    let challengeCode: string | null = null;
    if (body.challengeCode) {
      // Same seed as the friend's run. Never ranked globally (the seed is shared), only on the challenge board.
      const c = await db.query('SELECT code, seed FROM challenges WHERE code=$1 AND game_id=$2 AND expires_at > now()', [body.challengeCode, game.id]);
      if (!c.rows[0]) throw notFound('Challenge');
      mode = 'challenge'; seed = Number(c.rows[0].seed); challengeCode = c.rows[0].code;
    } else if (mode === 'weekly' || mode === 'monthly') {
      // Event challenge: everyone plays the same seed all period; best run counts on the event board only.
      const ev = eventChallenge(mode, await seededGameSlugs(db));
      if (ev.slug !== game.slug) throw badRequest(`This game is not this ${mode === 'weekly' ? 'week' : 'month'}'s challenge`);
      seed = ev.seed; dailyDate = ev.start;
    } else if (mode === 'daily' || body.dailyDate) {
      if (!caps.includes('daily')) throw badRequest('This game has no daily challenge');
      const today = utcToday();
      const date = body.dailyDate ?? today;
      if (date > today || date < DAILY_ARCHIVE_START) throw badRequest('That daily challenge is not available');
      seed = serverDailySeed(game.slug, date);
      // A daily seed is shared by everyone, so it can never feed the main ranked boards (review H1):
      // only the one daily attempt is ranked; everything else on a daily seed is practice.
      const prior = await db.query('SELECT 1 FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND mode=\'daily\' AND daily_date=$3', [user.id, game.id, today]);
      if (mode === 'daily' && date === today && !prior.rowCount) {
        dailyDate = today;
      } else {
        // Today's board can only be practised after your ranked attempt (review M3).
        if (date === today && !prior.rowCount) throw badRequest('Play today\'s daily challenge first; you can practise it afterwards.');
        if (mode === 'daily' && date === today) note = 'You already used today\'s ranked attempt; this run is practice.';
        mode = 'practice';
      }
    }
    const ins = await withTx(db, async (tx) => {
      const s = await tx.query<{ id: string }>('INSERT INTO game_sessions(user_id,game_id,mode,seed,daily_date,challenge_code) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [user.id, game.id, mode, seed, dailyDate, challengeCode]);
      await tx.query(`INSERT INTO recent_plays(user_id,game_id) VALUES ($1,$2) ON CONFLICT (user_id,game_id) DO UPDATE SET last_played_at=now(), plays=recent_plays.plays+1`, [user.id, game.id]);
      return s.rows[0]!.id;
    }).catch((e) => {
      if ((e as { code?: string }).code === '23505') throw conflict('Daily attempt already started');
      throw e;
    });
    res.status(201).json({ sessionId: ins, nonce: ins, seed, mode, dailyDate, challengeCode, note });
  });

  /** Finish a session with the client's claimed result. The server verifies before anything is ranked or rewarded. */
  r.post('/game-sessions/:id/finish', rateLimit('session-finish', 60, 60_000), async (req, res) => {
    const user = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({
      score: z.number().int().min(0).max(1e9),
      durationMs: z.number().int().min(0).max(24 * 3600_000),
      replay: z.unknown().optional(),
      assisted: z.boolean().optional(),
    }), req.body);
    if (JSON.stringify(body.replay ?? null).length > 48 * 1024) throw badRequest('Replay too large');

    const result = await withTx(db, async (tx) => {
      const s = await tx.query(
        `SELECT s.*, g.slug, g.verification, g.min_duration_ms, extract(epoch FROM (now() - s.started_at)) * 1000 AS elapsed
         FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.id=$1 AND s.user_id=$2 FOR UPDATE OF s`, [id, user.id]);
      const sess = s.rows[0];
      if (!sess) throw notFound('Session');
      if (sess.status !== 'started') throw new ApiError(409, 'already_finished', 'This session has already been submitted');
      const elapsed = Math.round(Number(sess.elapsed));
      if (elapsed > 3 * 3600_000) throw new ApiError(410, 'expired', 'This session expired');
      const v = verifySubmission(sess.slug, sess.verification, Number(sess.seed), body, elapsed, sess.min_duration_ms);
      if (!v.ok) {
        await tx.query("UPDATE game_sessions SET status='rejected', finished_at=now(), score=$2, duration_ms=$3, rejection_reason=$4, replay=$5 WHERE id=$1",
          [id, body.score, body.durationMs, v.reason, JSON.stringify(body.replay ?? null)]);
        // Neutral wording: an automated check failed; never an accusation (charter §17).
        return { status: 'rejected' as const, integrity: 'unverified', message: 'This score could not be confirmed, so it was not added to leaderboards.', xpAwarded: 0, achievements: [] };
      }
      const assisted = v.assisted || !!body.assisted;
      await tx.query("UPDATE game_sessions SET status='finished', finished_at=now(), score=$2, duration_ms=$3, integrity=$4, assisted=$5, replay=$6, stats=$7 WHERE id=$1",
        [id, v.score, body.durationMs, v.integrity, assisted, JSON.stringify(body.replay ?? null), JSON.stringify(v.facts)]);

      let xpAwarded = 0;
      const rules = rewardRules;
      await tx.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [user.id]); // serialise the cap check (review L9)
      if ((await rewardedSessionsToday(tx, user.id)) < rules.sessionsPerDay) {
        xpAwarded += await awardXp(tx, user.id, sess.mode === 'practice' || sess.mode === 'challenge' ? rules.practiceXp : rules.sessionXp, 'session', `session:${id}`);
      }
      const today = utcToday();
      // Daily visit reward (GAM-005): once per UTC day for finishing any game; never taken away.
      xpAwarded += await awardXp(tx, user.id, rules.visitXp, 'visit', `visit:${user.id}:${today}`);
      if (sess.mode === 'daily') xpAwarded += await awardXp(tx, user.id, rules.dailyXp, 'daily', `daily:${user.id}:${sess.slug}:${sess.daily_date}`);
      const { unlocked, xp: achXp, featuredBonus } = await grantAchievements(tx, user.id, id, achievementsFor(sess.slug, v.facts, { integrity: v.integrity, assisted, mode: sess.mode }), today);
      xpAwarded += achXp;
      await maybeRewardReferral(tx, user.id);
      await notifyCompletedQuests(tx, user.id);
      const best = await tx.query<{ best: number }>(`SELECT max(score)::int AS best FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' AND mode=$3 AND NOT assisted
        AND finished_at > COALESCE((SELECT reset_at FROM game_resets WHERE user_id=$1 AND game_id=$2), '-infinity')`, [user.id, sess.game_id, sess.mode]);
      let challenge: { code: string; target: number; beaten: boolean } | undefined;
      if (sess.challenge_code) {
        const c = await tx.query<{ target_score: number }>('SELECT target_score FROM challenges WHERE code=$1', [sess.challenge_code]);
        if (c.rows[0]) challenge = { code: sess.challenge_code, target: c.rows[0].target_score, beaten: !assisted && v.score > c.rows[0].target_score };
        if (challenge?.beaten && ['verified', 'plausible'].includes(v.integrity)) {
          const cr = await tx.query<{ creator_id: string; title: string }>('SELECT c.creator_id, g.title FROM challenges c JOIN games g ON g.id=c.game_id WHERE c.code=$1', [sess.challenge_code]);
          const creator = cr.rows[0];
          if (creator && creator.creator_id !== user.id && (await prefsFor(tx, creator.creator_id)).challengeBeaten) {
            await notify(tx, creator.creator_id, { kind: 'challenge', title: `Someone beat your ${creator.title} challenge`, body: `Your score of ${challenge.target} was beaten with ${v.score}. Want a rematch?`, link: `/challenge/${sess.challenge_code}`, dedupeKey: `beaten:${sess.challenge_code}:${user.id}` });
          }
        }
      }
      return { status: 'finished' as const, integrity: v.integrity, score: v.score, assisted, ranked: ['ranked', 'daily', 'weekly', 'monthly'].includes(sess.mode) && !assisted, personalBest: best.rows[0]?.best ?? v.score, xpAwarded, achievements: unlocked, featuredBonus, challenge };
    });
    res.json(result);
  });

  /**
   * Create a Challenge Link from one of your own finished runs. Only confirmed, unassisted scores can be shared.
   * Idempotent per run: asking again returns the same link.
   */
  r.post('/challenges', rateLimit('challenge-create', 20, 60_000), async (req, res) => {
    const user = requireUser(req);
    const body = parse(z.object({ sessionId: z.string().uuid() }), req.body);
    const s = await db.query(`SELECT s.id, s.game_id, s.seed, s.score, s.status, s.integrity, s.assisted, g.slug FROM game_sessions s JOIN games g ON g.id=s.game_id
      WHERE s.id=$1 AND s.user_id=$2`, [body.sessionId, user.id]);
    const sess = s.rows[0];
    if (!sess) throw notFound('Session');
    if (sess.status !== 'finished' || sess.assisted || !['verified', 'plausible'].includes(sess.integrity)) throw badRequest('Only confirmed scores without hints can be shared as a challenge');
    const existing = await db.query('SELECT code FROM challenges WHERE source_session_id=$1', [sess.id]);
    if (existing.rows[0]) { res.json(await challengeView(db, existing.rows[0].code, user.id)); return; }
    const today = await db.query("SELECT count(*)::int AS n FROM challenges WHERE creator_id=$1 AND created_at > now() - interval '1 day'", [user.id]);
    if (today.rows[0].n >= CHALLENGES_PER_DAY) throw new ApiError(429, 'too_many_challenges', 'You have shared a lot of challenges today. Try again tomorrow.');
    let code = '';
    for (let i = 0; i < 5 && !code; i++) {
      const c = newChallengeCode();
      const ins = await db.query(`INSERT INTO challenges(code, creator_id, game_id, source_session_id, seed, target_score, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6, now() + interval '${CHALLENGE_DAYS} days') ON CONFLICT DO NOTHING RETURNING code`, [c, user.id, sess.game_id, sess.id, sess.seed, sess.score]);
      if (ins.rowCount) code = c;
      else {
        // A parallel request may have shared this run already (review L7).
        const again = await db.query('SELECT code FROM challenges WHERE source_session_id=$1', [sess.id]);
        if (again.rows[0]) { res.json(await challengeView(db, again.rows[0].code, user.id)); return; }
      }
    }
    if (!code) throw new ApiError(503, 'retry', 'Please try again');
    res.status(201).json(await challengeView(db, code, user.id));
  });

  /** Public challenge page data: who set it, the score to beat and the best attempts so far. */
  r.get('/challenges/:code', rateLimit('challenge-view', 120, 60_000), async (req, res) => {
    const code = parse(z.string().regex(CHALLENGE_CODE), req.params.code);
    res.json(await challengeView(db, code, req.user?.id));
  });

  /** Leaderboards: best eligible score per player. Practice and assisted runs are excluded; ties go to the earlier finish. */
  r.get('/leaderboards/:slug', rateLimit('leaderboard', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ period: z.enum(['daily', 'weekly', 'all']).default('weekly'), date: z.string().date().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
    const g = await db.query('SELECT id, slug, title, verification FROM games WHERE slug=$1 AND status=\'published\'', [req.params.slug]);
    const game = g.rows[0];
    if (!game) throw notFound('Game');
    const params: unknown[] = [game.id];
    let filter: string;
    if (q.period === 'daily') { params.push(q.date ?? utcToday()); filter = `s.mode='daily' AND s.daily_date=$2`; }
    else if (q.period === 'weekly') filter = `s.mode='ranked' AND s.finished_at > date_trunc('week', now())`;
    else filter = `s.mode='ranked'`;
    const sql = `WITH best AS (
        SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, s.integrity FROM game_sessions s
        WHERE s.game_id=$1 AND s.status='finished' AND NOT s.assisted AND s.integrity IN ('verified','plausible') AND ${filter}
        ORDER BY s.user_id, s.score DESC, s.finished_at ASC)
      , ranked AS (SELECT b.*, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards, rank() OVER (ORDER BY b.score DESC, b.finished_at ASC)::int AS rank, count(*) OVER ()::int AS total
        FROM best b JOIN users u ON u.id=b.user_id WHERE u.deleted_at IS NULL)
      SELECT * FROM ranked WHERE rank <= $${params.length + 1} OR user_id = $${params.length + 2} ORDER BY rank LIMIT $${params.length + 1} + 1`;
    // Ranking and the limit happen in SQL so boards stay cheap however many players there are (review L8).
    const out = await db.query(sql, [...params, q.limit, req.user?.id ?? null]);
    const rows = out.rows.map((r) => ({ rank: r.rank as number, name: displayName(r), score: r.score, integrity: r.integrity, finishedAt: r.finished_at, isMe: r.user_id === req.user?.id, total: r.total as number }));
    const mine = rows.find((r) => r.isMe);
    const stripTotal = ({ total: _t, ...r }: (typeof rows)[number]) => r;
    res.json({
      game: { slug: game.slug, title: game.title, verification: game.verification }, period: q.period, date: q.period === 'daily' ? (q.date ?? utcToday()) : undefined,
      entries: rows.filter((r) => r.rank <= q.limit).slice(0, q.limit).map(stripTotal),
      me: mine ? stripTotal(mine) : null,
      totalPlayers: rows[0]?.total ?? 0,
      rules: 'Best score per player. Practice and hint-assisted runs are excluded. Ties go to whoever reached the score first.',
    });
  });

  /** This week's and this month's challenges (TRN-003). */
  r.get('/events', rateLimit('events', 120, 60_000), async (req, res) => {
    res.json({ weekly: await eventView(db, 'weekly', req.user?.id), monthly: await eventView(db, 'monthly', req.user?.id) });
  });

  /** Today's daily challenges plus whether the current player has used their ranked attempt. */
  r.get('/daily', async (req, res) => {
    const date = parse(z.object({ date: z.string().date().optional() }), req.query).date ?? utcToday();
    const out = await db.query(
      `SELECT g.slug, g.title, g.short_description, g.thumbnail_path,
        EXISTS (SELECT 1 FROM game_sessions s WHERE s.game_id=g.id AND s.user_id=$2 AND s.mode='daily' AND s.daily_date=$1) AS played,
        (SELECT score FROM game_sessions s WHERE s.game_id=g.id AND s.user_id=$2 AND s.mode='daily' AND s.daily_date=$1 AND s.status='finished') AS my_score
       FROM games g WHERE g.status='published' AND 'daily' = ANY(g.capabilities) ORDER BY g.title`, [date, req.user?.id ?? null]);
    res.json({ date, today: utcToday(), archiveStart: DAILY_ARCHIVE_START, games: out.rows.map((r) => ({ slug: r.slug, title: r.title, shortDescription: r.short_description, played: r.played, myScore: r.my_score })) });
  });

  return r;
}
