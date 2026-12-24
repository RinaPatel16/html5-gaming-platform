import { assertFamilyGate, familyGate } from './family';
import { playableCreation } from './creations';
import { gameNeedsPurchase } from '../services/marketplace';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { createHmac } from 'node:crypto';
import { config } from '../config';
import { requireUser } from '../auth';
import { withTx } from '../db';
import { ApiError, badRequest, conflict, forbidden, notFound, parse, rateLimit } from '../http';
import { randomBytes } from 'node:crypto';
import { randomSeed } from '../security';
import { verifySubmission } from '../verifiers';
import { achievementsFor, awardXp, rewardedSessionsToday } from '../services/rewards';
import { rewardRules } from '../services/settings';
import { awardSeasonRun, countriesIn, currentSeason, regionOf, REGIONS } from '../services/liveops';
import { logVerdict, reveal, RevealError, replayMatchesLog, supportsReveal, type RevealLog } from '../services/reveal';
import { eventChallenge, grantAchievements, maybeRewardReferral, notify, notifyCompletedQuests, prefsFor, type EventPeriod } from '../services/engagement';
import { rightsSql, viewerCountry } from '../services/rights';
import { assertSubscriberGame } from './premium';
import { readPreviewToken } from './developers';

export const DAILY_ARCHIVE_START = '2026-12-01';
export const utcToday = () => new Date().toISOString().slice(0, 10);

/** Daily seeds come from a server secret so nobody can compute a future board in advance (review M3). */
export function serverDailySeed(slug: string, isoDate: string): number {
  return createHmac('sha256', config.dailySeedSecret).update(`daily:${slug}:${isoDate}`).digest().readUInt32BE(0);
}

/**
 * Which integrity levels count on boards (SCR-012). Replay-verified games accept only verified runs, so a forged
 * "plausible" score can never sit among them; plausibility-only games say so on their boards. 'reviewed' means a
 * moderator reinstated the run after an appeal (SCR-009).
 */
export function boardIntegrity(verification: string): string[] {
  return verification === 'replay' ? ['verified', 'reviewed'] : ['verified', 'plausible', 'reviewed'];
}

/** The variant a board shows when none is asked for (PLY-021). */
export async function gameVersion(db: pg.Pool | pg.PoolClient, gameId: string): Promise<string | null> {
  const v = await db.query<{ version: string }>('SELECT version FROM game_updates WHERE game_id=$1 ORDER BY published_at DESC, version DESC LIMIT 1', [gameId]);
  return v.rows[0]?.version ?? null;
}

export const CHALLENGE_CODE = /^[a-z2-9]{10}$/;
const CHALLENGE_DAYS = 14;
const CHALLENGES_PER_DAY = 30;
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newChallengeCode() {
  return Array.from(randomBytes(10), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

async function challengeView(db: pg.Pool, code: string, viewerId?: string) {
  const c = await db.query(`SELECT c.code, c.target_score, c.created_at, c.expires_at, c.creator_id, (c.expires_at <= now()) AS expired, c.variant,
      g.slug, g.title, g.status, g.verification, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
    FROM challenges c JOIN games g ON g.id=c.game_id JOIN users u ON u.id=c.creator_id WHERE c.code=$1 AND u.deleted_at IS NULL`, [code]);
  const row = c.rows[0];
  if (!row || row.status !== 'published') throw notFound('Challenge');
  const attempts = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
      FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.challenge_code=$1 AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($2) AND u.deleted_at IS NULL
      ORDER BY s.user_id, s.score DESC, s.finished_at ASC) best ORDER BY score DESC, finished_at ASC LIMIT 20`, [code, boardIntegrity(row.verification)]);
  const board = attempts.rows
    .map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score, beat: a.score > row.target_score, isMe: a.user_id === viewerId }));
  return {
    code: row.code, path: `/challenge/${row.code}`, game: { slug: row.slug, title: row.title }, variant: row.variant,
    setBy: displayName(row), isMine: row.creator_id === viewerId, target: row.target_score,
    createdAt: row.created_at, expiresAt: row.expires_at, expired: row.expired, attempts: board,
  };
}

/** Public name on boards. Players who chose privacy (default for under-16s, USR-014/USR-017) appear as "Player XXXX". */
export function displayName(row: { username: string | null; display_name: string | null; kind: string; id: string; show_on_leaderboards?: boolean }) {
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
  const g = await db.query('SELECT id, slug, title, short_description, verification, default_variant FROM games WHERE slug=$1', [ev.slug]);
  const game = g.rows[0];
  const board = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
      FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.game_id=$1 AND s.mode=$2 AND s.daily_date=$3 AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($4) AND u.deleted_at IS NULL
      ORDER BY s.user_id, s.score DESC, s.finished_at ASC) best ORDER BY score DESC, finished_at ASC LIMIT 20`, [game.id, period, ev.start, boardIntegrity(game.verification)]);
  const mine = viewerId ? await db.query(`SELECT max(score)::int AS best, count(*)::int AS attempts FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND mode=$3 AND daily_date=$4 AND status='finished'`, [viewerId, game.id, period, ev.start]) : null;
  return {
    period, key: ev.key, startsOn: ev.start, endsAt: ev.endsAt,
    game: { slug: game.slug, title: game.title, shortDescription: game.short_description }, variant: game.default_variant,
    myBest: mine?.rows[0]?.best ?? null, myAttempts: mine?.rows[0]?.attempts ?? 0,
    entries: board.rows.map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score, isMe: a.user_id === viewerId })),
    rules: 'Everyone plays the same course all period. Play as often as you like; your best confirmed run without hints counts.',
  };
}

/** Board top entries for a time window, used for snapshots (SCR-009). */
export async function boardTop(db: pg.Pool | pg.PoolClient, gameId: string, variant: string, integrity: string[], from: string, to: string, limit = 10) {
  const out = await db.query(`SELECT * FROM (SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards
      FROM game_sessions s JOIN users u ON u.id=s.user_id
      WHERE s.game_id=$1 AND s.variant=$2 AND s.mode='ranked' AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($3) AND u.deleted_at IS NULL
        AND s.finished_at >= $4 AND s.finished_at < $5
        AND s.finished_at > COALESCE((SELECT reset_at FROM board_resets WHERE game_id=$1 AND variant=$2), '-infinity')
      ORDER BY s.user_id, s.score DESC, s.finished_at ASC) best ORDER BY score DESC, finished_at ASC LIMIT $6`, [gameId, variant, integrity, from, to, limit]);
  return out.rows.map((a, i) => ({ rank: i + 1, name: displayName(a), score: a.score as number }));
}

/** Keep last week's final board (SCR-009). Taken the first time anyone opens a weekly board in a new week. */
async function snapshotLastWeek(db: pg.Pool, gameId: string, variant: string, integrity: string[]) {
  const w = await db.query<{ start: Date; end: Date }>("SELECT date_trunc('week', now()) - interval '7 days' AS start, date_trunc('week', now()) AS end");
  const { start, end } = w.rows[0]!;
  const key = `week-${start.toISOString().slice(0, 10)}`;
  const exists = await db.query('SELECT 1 FROM board_snapshots WHERE game_id=$1 AND variant=$2 AND period_key=$3', [gameId, variant, key]);
  if (exists.rowCount) return;
  const entries = await boardTop(db, gameId, variant, integrity, start.toISOString(), end.toISOString());
  if (!entries.length) return;
  await db.query('INSERT INTO board_snapshots(game_id,variant,period_key,entries) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [gameId, variant, key, JSON.stringify(entries)]);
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
      previewToken: z.string().max(400).optional(), // developer preview or playtest of one build (DEV-004, DEV-011)
      buildId: z.string().uuid().optional(), // which released build of a developer game was loaded (DEV-016)
      creationId: z.string().uuid().optional(), // a player-made level or mini game (STU-011, STU-013)
    }), req.body);
    // A player creation plays in its own game as unranked practice with no rewards, like a preview.
    const creation = body.creationId ? await playableCreation(db, body.creationId, user) : null;
    if (body.creationId && (!creation || creation.game !== body.gameSlug)) throw notFound('Creation');
    // Child profiles don't play other players' creations (they contain player-written text).
    if (creation && user.managedBy && creation.author_id !== user.id) throw forbidden('Player-made games are not available on child profiles');
    // A preview plays one specific build, published or not, as unranked practice with no rewards.
    const previewBuild = body.previewToken ? readPreviewToken(body.previewToken, user.id) : null;
    if (body.previewToken && !previewBuild) throw forbidden('This preview link is not valid for you or has expired');
    // LIC-002: a game the viewer's territory or the licence dates don't allow can't be started either.
    const g = creation
      ? await db.query(`SELECT id, slug, capabilities, variants, default_variant, false AS subscriber_only FROM games g WHERE slug=$1 AND status IN ('published','hidden')`, [body.gameSlug])
      : previewBuild
      ? await db.query(`SELECT g.id, g.slug, g.capabilities, g.variants, g.default_variant, false AS subscriber_only FROM games g JOIN dev_games dg ON dg.game_id=g.id JOIN dev_builds b ON b.dev_game_id=dg.id WHERE b.id=$1 AND g.slug=$2`, [previewBuild, body.gameSlug])
      : await db.query(`SELECT id, slug, capabilities, variants, default_variant, subscriber_only FROM games g WHERE slug=$1 AND status='published' AND ${rightsSql(await viewerCountry(db, req))}`, [body.gameSlug]);
    const game = g.rows[0];
    if (!game) throw notFound('Game');
    assertFamilyGate(await familyGate(db, user, game.id)); // UX-008: bedtime, daily time and family picks
    await assertSubscriberGame(db, user.id, game.subscriber_only); // MON-009
    // MKT-001: a paid game in the store has to be owned (previews, playtests and creations are not store games).
    if (!previewBuild && !creation) {
      const need = await gameNeedsPurchase(db, user.id, game.id);
      if (need) throw new ApiError(402, 'purchase_required', `Buy ${need.title} in the store to play it`);
    }
    const caps: string[] = game.capabilities;
    let mode: 'ranked' | 'daily' | 'practice' | 'challenge' | 'weekly' | 'monthly' = previewBuild || creation ? 'practice' : body.mode;
    let buildId: string | null = previewBuild;
    if (!previewBuild && body.buildId) {
      const ok = await db.query('SELECT 1 FROM dev_games WHERE game_id=$1 AND (live_build_id=$2 OR rollout_build_id=$2)', [game.id, body.buildId]);
      if (ok.rowCount) buildId = body.buildId;
    }
    let seed = randomSeed();
    let dailyDate: string | null = null;
    let note: string | undefined;
    let challengeCode: string | null = null;
    // Shared-seed modes fix the variant so everyone plays the same board (PLY-021).
    let fixedVariant: string | null = null;
    if (previewBuild || creation) {
      // nothing else applies to a preview or a player creation
    } else if (body.challengeCode) {
      // Same seed as the friend's run. Never ranked globally (the seed is shared), only on the challenge board.
      const c = await db.query('SELECT code, seed, variant FROM challenges WHERE code=$1 AND game_id=$2 AND expires_at > now()', [body.challengeCode, game.id]);
      if (!c.rows[0]) throw notFound('Challenge');
      mode = 'challenge'; seed = Number(c.rows[0].seed); challengeCode = c.rows[0].code; fixedVariant = c.rows[0].variant;
    } else if (mode === 'weekly' || mode === 'monthly') {
      // Event challenge: everyone plays the same seed all period; best run counts on the event board only.
      const ev = eventChallenge(mode, await seededGameSlugs(db));
      if (ev.slug !== game.slug) throw badRequest(`This game is not this ${mode === 'weekly' ? 'week' : 'month'}'s challenge`);
      seed = ev.seed; dailyDate = ev.start; fixedVariant = game.default_variant;
    } else if (mode === 'daily' || body.dailyDate) {
      if (!caps.includes('daily')) throw badRequest('This game has no daily challenge');
      const today = utcToday();
      const date = body.dailyDate ?? today;
      if (date > today || date < DAILY_ARCHIVE_START) throw badRequest('That daily challenge is not available');
      seed = serverDailySeed(game.slug, date);
      fixedVariant = game.default_variant;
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
    const revealMode = !creation && caps.includes('server-reveal') && supportsReveal(game.slug);
    const version = await gameVersion(db, game.id);
    const ins = await withTx(db, async (tx) => {
      const s = await tx.query<{ id: string }>(`INSERT INTO game_sessions(user_id,game_id,mode,seed,daily_date,challenge_code,variant,fixed_variant,game_version,reveal_log,build_id,preview,creation_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [user.id, game.id, mode, seed, dailyDate, challengeCode, fixedVariant ?? game.default_variant, !!fixedVariant, version, revealMode ? { flips: [], peeks: 0 } : null, buildId, !!previewBuild || !!creation, creation?.id ?? null]);
      if (creation && creation.author_id !== user.id) await tx.query('UPDATE creations SET plays=plays+1 WHERE id=$1', [creation.id]);
      if (previewBuild || creation) return s.rows[0]!.id;
      await tx.query('UPDATE users SET last_seen_at=now(), playing_game_id=$2 WHERE id=$1', [user.id, game.id]);
      await tx.query(`INSERT INTO recent_plays(user_id,game_id) VALUES ($1,$2) ON CONFLICT (user_id,game_id) DO UPDATE SET last_played_at=now(), plays=recent_plays.plays+1`, [user.id, game.id]);
      return s.rows[0]!.id;
    }).catch((e) => {
      if ((e as { code?: string }).code === '23505') throw conflict('Daily attempt already started');
      throw e;
    });
    // Ghost replay (SOC-011): on a challenge, games that can draw a ghost get the challenger's verified run to race.
    let ghost: { name: string; replay: unknown } | undefined;
    if (challengeCode && caps.includes('ghost')) {
      const gr = (await db.query(`SELECT s.replay, u.display_name, u.username FROM challenges c JOIN game_sessions s ON s.id=c.source_session_id JOIN users u ON u.id=s.user_id
        WHERE c.code=$1 AND s.integrity='verified' AND s.replay IS NOT NULL`, [challengeCode])).rows[0];
      if (gr) ghost = { name: (gr.display_name ?? gr.username ?? 'Challenger').slice(0, 40), replay: gr.replay };
    }
    // Server-reveal games never learn the seed: the layout is revealed card by card (SCR-013).
    res.status(201).json({ sessionId: ins, nonce: ins, seed: revealMode ? 0 : seed, reveal: revealMode, variant: fixedVariant ?? undefined, variants: game.variants, gameVersion: version, mode, dailyDate, challengeCode, note, ghost,
      ...(creation ? { creation: { id: creation.id, kind: creation.kind, title: creation.title, author: creation.author.slice(0, 40), config: creation.config } } : {}) });
  });

  /** Reveal a card face (or all unmatched faces for a Peek hint) for a server-reveal session (SCR-013). */
  r.post('/game-sessions/:id/reveal', rateLimit('session-reveal', 600, 60_000), async (req, res) => {
    const user = requireUser(req);
    const id = parse(z.string().uuid(), req.params.id);
    const body = parse(z.object({ variant: z.string().regex(/^[a-z0-9-]{1,32}$/), action: z.enum(['flip', 'peek']), index: z.number().int().min(0).max(999).optional() }), req.body);
    const out = await withTx(db, async (tx) => {
      const s = await tx.query(`SELECT s.status, s.seed, s.variant, s.fixed_variant, s.reveal_log, s.started_at, g.slug, g.variants
        FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.id=$1 AND s.user_id=$2 FOR UPDATE OF s`, [id, user.id]);
      const sess = s.rows[0];
      if (!sess) throw notFound('Session');
      if (!sess.reveal_log) throw badRequest('This game does not use server reveals');
      if (sess.status !== 'started') throw new ApiError(409, 'already_finished', 'This session has already been submitted');
      if (!(sess.variants as string[]).includes(body.variant)) throw badRequest('Unknown variant');
      if (sess.fixed_variant && body.variant !== sess.variant) throw badRequest(`This mode is played on ${sess.variant}`);
      if (body.action === 'flip' && body.index === undefined) throw badRequest('Card index required');
      const log = sess.reveal_log as RevealLog;
      let faces;
      try { faces = reveal(sess.slug, Number(sess.seed), log, body.variant, body.action, body.index); }
      catch (e) { if (e instanceof RevealError) throw badRequest(e.message); throw e; }
      await tx.query('UPDATE game_sessions SET reveal_log=$2, variant=$3, hints=$4 WHERE id=$1', [id, log, body.variant, log.peeks]);
      return faces;
    });
    res.json({ faces: out });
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
        `SELECT s.*, g.slug, g.verification, g.min_duration_ms, g.variants, g.hint_policy, extract(epoch FROM (now() - s.started_at)) * 1000 AS elapsed
         FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.id=$1 AND s.user_id=$2 FOR UPDATE OF s`, [id, user.id]);
      const sess = s.rows[0];
      if (!sess) throw notFound('Session');
      if (sess.status !== 'started') throw new ApiError(409, 'already_finished', 'This session has already been submitted');
      const elapsed = Math.round(Number(sess.elapsed));
      if (elapsed > 3 * 3600_000) throw new ApiError(410, 'expired', 'This session expired');
      // Games played entirely through server reveals are scored from the server's own log; the client's numbers are ignored.
      const fromLog = sess.reveal_log ? logVerdict(sess.slug, Number(sess.seed), sess.reveal_log as RevealLog) : null;
      let v = fromLog ?? (sess.creation_id
        // A player's own level or mini game has its own content, so the game's score checks don't apply; the run is never ranked.
        ? { ok: true as const, integrity: 'unverified' as const, score: Math.max(0, Math.min(1_000_000, Math.round(body.score))), assisted: false, facts: {} }
        : verifySubmission(sess.slug, sess.verification, Number(sess.seed), body, elapsed, sess.min_duration_ms));
      // Server-revealed runs must replay exactly the cards the server revealed (SCR-013).
      // PLY-028: a deep-linked start level is only for practice; ranked and event runs always start at the beginning.
      if (v.ok && sess.mode !== 'practice' && (body.replay as { startLevel?: unknown } | undefined)?.startLevel !== undefined) v = { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'start level outside practice' };
      if (!fromLog && v.ok && sess.reveal_log && !replayMatchesLog(sess.slug, sess.reveal_log as RevealLog, body.replay)) v = { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'replay does not match the revealed cards' };
      const variant = v.variant ?? sess.variant;
      if (v.ok && !(sess.variants as string[]).includes(variant)) v = { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'unknown variant' };
      if (v.ok && sess.fixed_variant && variant !== sess.variant) v = { ok: false, integrity: 'unverified', score: 0, assisted: false, facts: {}, reason: 'wrong variant for this mode' };
      if (!v.ok) {
        await tx.query("UPDATE game_sessions SET status='rejected', finished_at=now(), score=$2, duration_ms=$3, rejection_reason=$4, replay=$5 WHERE id=$1",
          [id, body.score, body.durationMs, v.reason, JSON.stringify(body.replay ?? null)]);
        // Neutral wording: an automated check failed; never an accusation (charter §17).
        return { status: 'rejected' as const, integrity: 'unverified', message: 'This score could not be confirmed, so it was not added to leaderboards.', xpAwarded: 0, achievements: [] };
      }
      // Hint policy (PLY-020): 'unranked' marks hinted runs assisted; 'penalty' keeps them ranked minus a per-hint penalty.
      const hints = Math.max(v.hints ?? 0, sess.hints ?? 0);
      const policy = sess.hint_policy as { mode: 'unranked' | 'penalty'; penalty: number };
      const penalised = hints > 0 && policy.mode === 'penalty';
      const score = penalised ? Math.max(0, v.score - policy.penalty * hints) : v.score;
      const assisted = penalised ? false : v.assisted || !!body.assisted;
      await tx.query("UPDATE game_sessions SET status='finished', finished_at=now(), score=$2, duration_ms=$3, integrity=$4, assisted=$5, replay=$6, stats=$7, variant=$8, hints=$9, raw_score=$10 WHERE id=$1",
        [id, score, body.durationMs, v.integrity, assisted, JSON.stringify(body.replay ?? null), JSON.stringify(v.facts), variant, hints, v.score]);
      const hintPenalty = v.score - score;
      v = { ...v, score };
      // Developer previews and playtests are never ranked or rewarded (DEV-004, DEV-011).
      if (sess.preview) return { status: 'finished' as const, integrity: v.integrity, score: v.score, assisted, ranked: false, personalBest: v.score, variant, hints, hintPenalty, xpAwarded: 0, achievements: [], message: sess.creation_id ? 'Player-made: not ranked and no rewards.' : 'Preview run: not ranked and no rewards.' };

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
      const { unlocked, xp: achXp, featuredBonus } = await grantAchievements(tx, user.id, id, achievementsFor(sess.slug, v.facts, { integrity: v.integrity, assisted: assisted || hints > 0, mode: sess.mode }), today);
      xpAwarded += achXp;
      await maybeRewardReferral(tx, user.id);
      await notifyCompletedQuests(tx, user.id);
      const seasonPoints = await awardSeasonRun(tx, user.id, id, sess.mode);
      const best = await tx.query<{ best: number }>(`SELECT max(score)::int AS best FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' AND mode=$3 AND NOT assisted AND variant=$4
        AND finished_at > COALESCE((SELECT reset_at FROM game_resets WHERE user_id=$1 AND game_id=$2), '-infinity')`, [user.id, sess.game_id, sess.mode, variant]);
      let challenge: { code: string; target: number; beaten: boolean } | undefined;
      if (sess.challenge_code) {
        const c = await tx.query<{ target_score: number }>('SELECT target_score FROM challenges WHERE code=$1', [sess.challenge_code]);
        if (c.rows[0]) challenge = { code: sess.challenge_code, target: c.rows[0].target_score, beaten: !assisted && v.score > c.rows[0].target_score };
        if (challenge?.beaten && boardIntegrity(sess.verification).includes(v.integrity)) {
          const cr = await tx.query<{ creator_id: string; title: string }>('SELECT c.creator_id, g.title FROM challenges c JOIN games g ON g.id=c.game_id WHERE c.code=$1', [sess.challenge_code]);
          const creator = cr.rows[0];
          if (creator && creator.creator_id !== user.id && (await prefsFor(tx, creator.creator_id)).challengeBeaten) {
            await notify(tx, creator.creator_id, { kind: 'challenge', title: `Someone beat your ${creator.title} challenge`, body: `Your score of ${challenge.target} was beaten with ${v.score}. Want a rematch?`, link: `/challenge/${sess.challenge_code}`, dedupeKey: `beaten:${sess.challenge_code}:${user.id}` });
          }
        }
      }
      return { status: 'finished' as const, integrity: v.integrity, score: v.score, assisted, ranked: ['ranked', 'daily', 'weekly', 'monthly'].includes(sess.mode) && !assisted, personalBest: best.rows[0]?.best ?? v.score, variant, hints, hintPenalty, xpAwarded, seasonPoints, achievements: unlocked, featuredBonus, challenge };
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
    const s = await db.query(`SELECT s.id, s.game_id, s.seed, s.score, s.status, s.integrity, s.assisted, s.variant, g.slug, g.verification FROM game_sessions s JOIN games g ON g.id=s.game_id
      WHERE s.id=$1 AND s.user_id=$2`, [body.sessionId, user.id]);
    const sess = s.rows[0];
    if (!sess) throw notFound('Session');
    if (sess.status !== 'finished' || sess.assisted || !boardIntegrity(sess.verification).includes(sess.integrity)) throw badRequest('Only confirmed scores without hints can be shared as a challenge');
    const existing = await db.query('SELECT code FROM challenges WHERE source_session_id=$1', [sess.id]);
    if (existing.rows[0]) { res.json(await challengeView(db, existing.rows[0].code, user.id)); return; }
    const today = await db.query("SELECT count(*)::int AS n FROM challenges WHERE creator_id=$1 AND created_at > now() - interval '1 day'", [user.id]);
    if (today.rows[0].n >= CHALLENGES_PER_DAY) throw new ApiError(429, 'too_many_challenges', 'You have shared a lot of challenges today. Try again tomorrow.');
    let code = '';
    for (let i = 0; i < 5 && !code; i++) {
      const c = newChallengeCode();
      const ins = await db.query(`INSERT INTO challenges(code, creator_id, game_id, source_session_id, seed, target_score, variant, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7, now() + interval '${CHALLENGE_DAYS} days') ON CONFLICT DO NOTHING RETURNING code`, [c, user.id, sess.game_id, sess.id, sess.seed, sess.score, sess.variant]);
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

  /**
   * Leaderboards: best eligible score per player, per variant (PLY-021). Practice and assisted runs are excluded;
   * ties go to the earlier finish. Entries before an admin board reset do not count (SCR-009).
   */
  r.get('/leaderboards/:slug', rateLimit('leaderboard', 120, 60_000), async (req, res) => {
    const q = parse(z.object({
      period: z.enum(['daily', 'weekly', 'monthly', 'season', 'all']).default('weekly'), date: z.string().date().optional(), limit: z.coerce.number().int().min(1).max(100).default(50), variant: z.string().regex(/^[a-z0-9-]{1,32}$/).optional(),
      // SCR-007: who is on the board. Country and region boards only include players who chose to set a country on their profile.
      scope: z.enum(['global', 'friends', 'country', 'region', 'team']).default('global'), country: z.string().regex(/^[A-Z]{2}$/).optional(), region: z.enum(REGIONS as [string, ...string[]]).optional(),
    }), req.query);
    const g = await db.query("SELECT id, slug, title, verification, variants, default_variant FROM games WHERE slug=$1 AND status='published'", [req.params.slug]);
    const game = g.rows[0];
    if (!game) throw notFound('Game');
    const variant = q.variant ?? game.default_variant;
    if (!(game.variants as string[]).includes(variant)) throw badRequest('Unknown variant');
    const integrity = boardIntegrity(game.verification);
    if (q.period === 'weekly') await snapshotLastWeek(db, game.id, variant, integrity);
    const params: unknown[] = [game.id, variant, integrity];
    let filter: string;
    if (q.period === 'daily') { params.push(q.date ?? utcToday()); filter = `s.mode='daily' AND s.daily_date=$4`; }
    else if (q.period === 'weekly') filter = `s.mode='ranked' AND s.finished_at > date_trunc('week', now())`;
    else if (q.period === 'monthly') filter = `s.mode='ranked' AND s.finished_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
    else if (q.period === 'season') {
      const season = await currentSeason(db);
      if (!season) throw notFound('Current season');
      params.push(season.starts_at, season.ends_at);
      filter = `s.mode='ranked' AND s.finished_at >= $${params.length - 1} AND s.finished_at < $${params.length}`;
    }
    else filter = `s.mode='ranked'`;
    let scopeInfo: { scope: string; country?: string; region?: string; team?: string } = { scope: q.scope };
    if (q.scope === 'friends') {
      if (!req.user) throw new ApiError(401, 'unauthorized', 'Sign in to see your friends board');
      params.push(req.user.id);
      filter += ` AND (s.user_id = $${params.length} OR s.user_id IN (SELECT friend_id FROM friendships WHERE user_id = $${params.length}))`;
    } else if (q.scope === 'team') {
      if (!req.user) throw new ApiError(401, 'unauthorized', 'Sign in to see your team board');
      const team = (await db.query<{ id: string; slug: string }>("SELECT g.id, g.slug FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.kind='team' AND g.status='active' LIMIT 1", [req.user.id])).rows[0];
      if (!team) throw badRequest('Join or create a team to see a team board');
      params.push(team.id);
      filter += ` AND s.user_id IN (SELECT user_id FROM group_members WHERE group_id = $${params.length})`;
      scopeInfo = { scope: 'team', team: team.slug } as typeof scopeInfo;
    } else if (q.scope === 'country' || q.scope === 'region') {
      const mine = req.user ? (await db.query<{ country: string | null }>('SELECT country FROM users WHERE id=$1', [req.user.id])).rows[0]?.country ?? null : null;
      let countries: string[];
      if (q.scope === 'country') {
        const c = q.country ?? mine;
        if (!c) throw badRequest('Choose a country, or set yours on your profile');
        countries = [c]; scopeInfo = { scope: 'country', country: c };
      } else {
        const rg = q.region ?? regionOf(mine);
        if (!rg) throw badRequest('Choose a region, or set your country on your profile');
        countries = countriesIn(rg); scopeInfo = { scope: 'region', region: rg };
      }
      params.push(countries);
      filter += ` AND s.user_id IN (SELECT id FROM users WHERE country = ANY($${params.length}))`;
    }
    const lim = params.length + 1;
    const me = params.length + 2;
    const sql = `WITH best AS (
        SELECT DISTINCT ON (s.user_id) s.user_id, s.score, s.finished_at, s.integrity FROM game_sessions s
        WHERE s.game_id=$1 AND s.variant=$2 AND s.status='finished' AND NOT s.assisted AND s.integrity = ANY($3) AND ${filter}
          AND s.finished_at > COALESCE((SELECT reset_at FROM board_resets WHERE game_id=$1 AND variant=$2), '-infinity')
        ORDER BY s.user_id, s.score DESC, s.finished_at ASC)
      , ranked AS (SELECT b.*, u.username, u.display_name, u.kind, u.id, u.show_on_leaderboards, rank() OVER (ORDER BY b.score DESC, b.finished_at ASC)::int AS rank, count(*) OVER ()::int AS total
        FROM best b JOIN users u ON u.id=b.user_id WHERE u.deleted_at IS NULL)
      SELECT * FROM ranked WHERE rank <= $${lim} OR user_id = $${me} ORDER BY rank LIMIT $${lim} + 1`;
    // Ranking and the limit happen in SQL so boards stay cheap however many players there are (review L8).
    const out = await db.query(sql, [...params, q.limit, req.user?.id ?? null]);
    const rows = out.rows.map((r) => ({ rank: r.rank as number, name: displayName(r), score: r.score, integrity: r.integrity, finishedAt: r.finished_at, isMe: r.user_id === req.user?.id, total: r.total as number }));
    const mine = rows.find((r) => r.isMe);
    const stripTotal = ({ total: _t, ...r }: (typeof rows)[number]) => r;
    const reset = await db.query<{ reset_at: string }>('SELECT reset_at FROM board_resets WHERE game_id=$1 AND variant=$2', [game.id, variant]);
    res.json({
      game: { slug: game.slug, title: game.title, verification: game.verification }, period: q.period, ...scopeInfo, date: q.period === 'daily' ? (q.date ?? utcToday()) : undefined,
      variant, variants: game.variants, resetAt: reset.rows[0]?.reset_at ?? null,
      entries: rows.filter((r) => r.rank <= q.limit).slice(0, q.limit).map(stripTotal),
      me: mine ? stripTotal(mine) : null,
      totalPlayers: rows[0]?.total ?? 0,
      rules: game.verification === 'replay'
        ? 'Best score per player. Only runs the server replayed and confirmed count. Practice and hint-assisted runs are excluded. Ties go to whoever reached the score first.'
        : "Best score per player. This game's scores are checked for plausibility, not replayed, so they are ranked only against each other. Practice and hint-assisted runs are excluded. Ties go to whoever reached the score first.",
    });
  });

  /** Past weekly boards (SCR-009): final top entries of each finished week, plus snapshots taken before a reset. */
  r.get('/leaderboards/:slug/history', rateLimit('leaderboard', 120, 60_000), async (req, res) => {
    const q = parse(z.object({ variant: z.string().regex(/^[a-z0-9-]{1,32}$/).optional() }), req.query);
    const g = await db.query("SELECT id, default_variant FROM games WHERE slug=$1 AND status='published'", [req.params.slug]);
    if (!g.rows[0]) throw notFound('Game');
    const out = await db.query('SELECT period_key, entries, created_at FROM board_snapshots WHERE game_id=$1 AND variant=$2 ORDER BY created_at DESC LIMIT 12', [g.rows[0].id, q.variant ?? g.rows[0].default_variant]);
    res.json({ snapshots: out.rows.map((r) => ({ key: r.period_key, entries: r.entries, takenAt: r.created_at })) });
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
