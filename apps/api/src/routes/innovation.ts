import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { requirePlayer, requireUser } from '../auth';
import { ApiError, notFound, parse, rateLimit } from '../http';
import { parseQuery } from '../services/nlsearch';
import { scopeSql } from '../services/rights';
import { levelForXp } from '../services/rewards';
import { AGE_ORDER, GAME_COLUMNS, toCard } from './games';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
type Card = ReturnType<typeof toCard>;

/** INN-009: short, original tips per studio game. Coaching is for practice only, never ranked or challenge runs. */
const TIPS: Record<string, { basics: string; steady: string; push: string }> = {
  glowworm: { basics: 'Turn early: plan one tile ahead so the worm never has to make a sharp double turn.', steady: 'Stay near the middle; the edges leave fewer ways out.', push: 'Trace a loop along one wall, then sweep the rows: long runs come from leaving space behind you.' },
  'prism-breaker': { basics: 'Keep the paddle under the ball, not where it is going to be: small moves are safer.', steady: 'Hit the ball with the paddle edge to send it at a steeper angle.', push: 'Clear one column to the top: the ball bouncing above the bricks scores fast.' },
  'pair-bloom': { basics: 'Flip cards in rows so you can remember where each one was.', steady: 'Say the pictures in your head as you flip them; it helps you remember.', push: 'Try one new card and one you have seen each turn to make fewer wasted flips.' },
  'sprint-sums': { basics: 'Accuracy first: a wrong answer costs more than a slow one.', steady: 'Round to the nearest ten, then fix the last digit.', push: 'Watch for the answer you expect before reading all the choices.' },
  'reflex-lab': { basics: 'Rest your finger on the button and look at the middle of the screen.', steady: 'Breathe out before each round; tense hands react later.', push: 'Do not guess: early taps reset your streak.' },
  'word-weave': { basics: 'Look for common endings like -ing, -ed and -er first.', steady: 'Short words add up: find three-letter words before chasing long ones.', push: 'Save rare letters for longer words where they score more.' },
  'lane-dodge': { basics: 'Change lanes early; a late swerve is easy to misjudge.', steady: 'Watch two rows ahead, not the row next to you.', push: 'Stay in the middle lane when you can: it has two ways out.' },
  'trail-runner': { basics: 'Jump at the edge of a gap, not before it.', steady: 'Find a rhythm: obstacles come in patterns.', push: 'Short hops keep you safe; save long jumps for wide gaps.' },
};
const GENERIC = { basics: 'Play a slow practice round first and read the controls in the help panel.', steady: 'Aim for a steady run before a high score: fewer mistakes add up.', push: 'Try one change at a time and see whether your score goes up.' };

export function innovationRoutes(db: pg.Pool) {
  const r = Router();

  /* ---------- INN-001 Play Concierge: answers only with real catalogue games, says when it is unsure ---------- */
  r.post('/concierge', rateLimit('concierge', 30, 60_000), async (req, res) => {
    const { message } = parse(z.object({ message: z.string().trim().min(1).max(200) }), req.body);
    const cats = (await db.query<{ slug: string; name: string }>('SELECT slug, name FROM categories')).rows;
    const p = parseQuery(message, cats);
    const scope = await scopeSql(db, req);
    const run = async (filters: Record<string, string>, text: string) => {
      const params: unknown[] = [];
      const v = (x: unknown) => { params.push(x); return `$${params.length}`; };
      const where = ["g.status='published'", scope];
      if (filters.mood) where.push(`${v(filters.mood)} = ANY(g.moods)`);
      if (filters.maxMinutes) where.push(`g.session_minutes <= ${v(Number(filters.maxMinutes))}`);
      if (filters.difficulty) where.push(`g.difficulty = ${v(filters.difficulty)}`);
      if (filters.players) where.push(filters.players === 'multi' ? `g.players <> 'single'` : `g.players = ${v(filters.players)}`);
      if (filters.device) where.push(`${v(filters.device)} = ANY(g.devices)`);
      if (filters.input) where.push(`${v(filters.input)} = ANY(g.inputs)`);
      if (filters.accessibility) where.push(`g.accessibility @> ${v(filters.accessibility.split(','))}::text[]`);
      if (filters.category) where.push(`EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id=g.id AND gc.category_slug=${v(filters.category)})`);
      if (filters.ageMax) where.push(`g.age_rating = ANY(${v(AGE_ORDER.filter((a) => a === 'all' || Number(a.replace('+', '')) <= Number(filters.ageMax)))}::text[])`);
      if (text) { const t = v(text); where.push(`(g.search @@ websearch_to_tsquery('english', ${t}) OR similarity(g.title, ${t}) > 0.3 OR word_similarity(${t}, g.title) > 0.5)`); }
      return (await db.query(`SELECT ${GAME_COLUMNS} FROM games g WHERE ${where.join(' AND ')} ORDER BY g.featured DESC, g.title LIMIT 3`, params)).rows.map(toCard);
    };
    const why = (g: Card, chips: typeof p.chips) => chips.map((c) => c.key === 'maxMinutes' ? `about ${g.sessionMinutes} min` : c.key === 'mood' ? `a ${c.value} game` : c.key === 'category' ? c.label.replace('Category: ', '').toLowerCase() : c.label.toLowerCase()).join(', ');
    if (p.confidence === 'none') {
      const byName = p.rest ? await run({}, p.rest) : [];
      if (!byName.length) {
        res.json({ abstained: true, reply: "I'm not sure what you're looking for, so I won't guess. Try saying how long you have, a mood or a kind of game, like \"a relaxing 5 minute puzzle\".", games: [], understood: [] });
        return;
      }
      res.json({ abstained: false, reply: `These games match "${p.rest}" by name or description.`, games: byName.map((g) => ({ ...g, why: 'matches your words' })), understood: [] });
      return;
    }
    let chips = [...p.chips];
    let games = await run(p.filters, p.rest);
    const dropped: string[] = [];
    while (!games.length && chips.length > 1) {
      const last = chips.pop()!;
      dropped.push(last.label);
      const f: Record<string, string> = {};
      for (const c of chips) f[c.key] = c.key === 'accessibility' && f.accessibility ? `${f.accessibility},${c.value}` : c.value;
      games = await run(f, p.rest);
    }
    if (!games.length) {
      res.json({ abstained: true, reply: "I couldn't find a game that fits that, and I only suggest games that are really here. Try fewer conditions.", games: [], understood: p.chips });
      return;
    }
    const reply = dropped.length
      ? `Nothing matched everything, so I left out: ${dropped.join(', ')}. These fit the rest.`
      : `Here ${games.length === 1 ? 'is a game' : `are ${games.length} games`} that fit.`;
    res.json({ abstained: false, reply, games: games.map((g) => ({ ...g, why: why(g, chips) })), understood: p.chips, dropped });
  });

  /* ---------- INN-002 Gaming Yearbook (opt-in) ---------- */
  r.put('/me/yearbook', async (req, res) => {
    const u = requirePlayer(req);
    const { optIn } = parse(z.object({ optIn: z.boolean() }), req.body);
    await db.query('UPDATE users SET yearbook_opt_in=$2 WHERE id=$1', [u.id, optIn]);
    res.json({ optIn });
  });
  r.get('/me/yearbook', async (req, res) => {
    const u = requirePlayer(req);
    const { year } = parse(z.object({ year: z.coerce.number().int().min(2020).max(2100).default(new Date().getUTCFullYear()) }), req.query);
    if (!(await db.query('SELECT yearbook_opt_in FROM users WHERE id=$1', [u.id])).rows[0]?.yearbook_opt_in) { res.json({ optIn: false, year }); return; }
    const range = [`${year}-01-01`, `${year + 1}-01-01`];
    const runs = (await db.query(`SELECT count(*)::int AS runs, COALESCE(sum(duration_ms),0)::bigint AS ms, count(DISTINCT game_id)::int AS games, count(DISTINCT finished_at::date)::int AS days
      FROM game_sessions WHERE user_id=$1 AND status='finished' AND finished_at >= $2 AND finished_at < $3`, [u.id, ...range])).rows[0];
    const top = (await db.query(`SELECT g.slug, g.title, count(*)::int AS runs, max(s.score) FILTER (WHERE s.integrity IN ('verified','plausible')) AS best
      FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1 AND s.status='finished' AND s.finished_at >= $2 AND s.finished_at < $3
      GROUP BY g.slug, g.title ORDER BY runs DESC, g.title LIMIT 3`, [u.id, ...range])).rows;
    const month = (await db.query(`SELECT to_char(date_trunc('month', finished_at), 'FMMonth') AS m, count(*)::int AS n FROM game_sessions
      WHERE user_id=$1 AND status='finished' AND finished_at >= $2 AND finished_at < $3 GROUP BY 1 ORDER BY n DESC, 1 LIMIT 1`, [u.id, ...range])).rows[0];
    const streak = (await db.query(`WITH d AS (SELECT DISTINCT finished_at::date AS day FROM game_sessions WHERE user_id=$1 AND status='finished' AND finished_at >= $2 AND finished_at < $3),
      g AS (SELECT day, day - (row_number() OVER (ORDER BY day))::int AS grp FROM d) SELECT COALESCE(max(n),0)::int AS best FROM (SELECT count(*) AS n FROM g GROUP BY grp) x`, [u.id, ...range])).rows[0].best;
    const achievements = (await db.query('SELECT count(*)::int AS n FROM user_achievements WHERE user_id=$1 AND unlocked_at >= $2 AND unlocked_at < $3', [u.id, ...range])).rows[0].n;
    res.json({ optIn: true, year, runs: runs.runs, minutes: Math.round(Number(runs.ms) / 60000), games: runs.games, daysPlayed: runs.days, longestStreak: streak, busiestMonth: month?.m ?? null, achievements, top });
  });

  /* ---------- INN-003 Skill Journey: where your best score sits among all players, and the next step ---------- */
  const STAGES = [['Starter', 0], ['Improver', 25], ['Skilled', 50], ['Expert', 75], ['Master', 90]] as const;
  r.get('/me/skill-journey', async (req, res) => {
    const u = requireUser(req);
    const rows = (await db.query(`WITH best AS (SELECT game_id, user_id, max(score) AS best FROM game_sessions
        WHERE status='finished' AND integrity IN ('verified','plausible') AND score IS NOT NULL GROUP BY game_id, user_id),
      mine AS (SELECT game_id, count(*)::int AS runs FROM game_sessions WHERE user_id=$1 AND status='finished' AND integrity IN ('verified','plausible') GROUP BY game_id HAVING count(*) >= 3)
      SELECT g.slug, g.title, m.runs, b.best, (SELECT count(*)::int FROM best o WHERE o.game_id=g.id) AS players,
        (SELECT count(*)::int FROM best o WHERE o.game_id=g.id AND o.best < b.best) AS below,
        (SELECT array_agg(o.best ORDER BY o.best) FROM best o WHERE o.game_id=g.id) AS all_best,
        (SELECT array_agg(score ORDER BY finished_at) FROM game_sessions s WHERE s.user_id=$1 AND s.game_id=g.id AND s.status='finished' AND s.integrity IN ('verified','plausible')) AS history
      FROM mine m JOIN games g ON g.id=m.game_id JOIN best b ON b.game_id=m.game_id AND b.user_id=$1 ORDER BY g.title`, [u.id])).rows;
    const items = rows.map((x) => {
      const pct = x.players > 1 ? Math.round((x.below / (x.players - 1)) * 100) : null;
      const stageIdx = pct === null ? 0 : STAGES.reduce((i, s, k) => (pct >= s[1] ? k : i), 0);
      const next = STAGES[stageIdx + 1];
      const all = x.all_best as number[];
      const nextScore = next && x.players >= 5 ? all[Math.min(all.length - 1, Math.ceil((next[1] / 100) * (all.length - 1)))]! + 1 : null;
      const h = x.history as number[];
      const avg = (a: number[]) => a.reduce((s, n) => s + n, 0) / Math.max(1, a.length);
      const k = Math.min(5, Math.floor(h.length / 2));
      const trend = h.length >= 3 ? (avg(h.slice(-k)) > avg(h.slice(0, k)) * 1.05 ? 'up' : avg(h.slice(-k)) < avg(h.slice(0, k)) * 0.95 ? 'down' : 'steady') : 'new';
      return { slug: x.slug, title: x.title, runs: x.runs, best: x.best, players: x.players, percentile: pct, stage: pct === null || x.players < 5 ? 'Not enough players yet' : STAGES[stageIdx]![0], nextStage: next && x.players >= 5 ? next[0] : null, nextScore, trend };
    });
    res.json({ items, note: 'Only verified or checked scores count. Stages need at least 5 players on a game.' });
  });

  /* ---------- INN-009 Game Coach: tips after a practice run, never in ranked, daily or challenge play ---------- */
  r.get('/game-sessions/:id/coach', async (req, res) => {
    const u = requireUser(req);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Run');
    const s = (await db.query(`SELECT s.mode, s.status, s.score, s.duration_ms, g.slug, g.id AS game_id FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.id=$1 AND s.user_id=$2`, [req.params.id, u.id])).rows[0];
    if (!s) throw notFound('Run');
    if (s.mode !== 'practice') throw new ApiError(403, 'not_in_ranked', 'The coach only helps in practice runs, so ranked and challenge scores stay your own.');
    if (s.status !== 'finished') throw new ApiError(409, 'not_finished', 'Finish the run first');
    const past = (await db.query<{ score: number }>(`SELECT score FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND status='finished' AND score IS NOT NULL AND id<>$3 ORDER BY finished_at DESC LIMIT 20`, [u.id, s.game_id, req.params.id])).rows.map((x) => x.score).sort((a, b) => a - b);
    const median = past.length ? past[Math.floor(past.length / 2)]! : null;
    const t = TIPS[s.slug as string] ?? GENERIC;
    const short = (s.duration_ms ?? 0) < 30_000;
    const kind = short || past.length < 2 ? 'basics' : median !== null && s.score < median ? 'steady' : 'push';
    const note = median === null ? 'This is one of your first runs.' : s.score > median ? `That beat your usual score of about ${median}.` : s.score < median ? `Your usual score is about ${median}.` : 'Right on your usual score.';
    res.json({ tip: t[kind], kind, note, source: TIPS[s.slug as string] ? 'game' : 'general' });
  });

  /* ---------- PLY-031 adaptive help (consent): suggest the how-to and an easier board after a rough patch ---------- */
  r.get('/me/adaptive-help', async (req, res) => {
    const u = requirePlayer(req);
    res.json({ enabled: !!(await db.query('SELECT adaptive_help FROM users WHERE id=$1', [u.id])).rows[0]?.adaptive_help });
  });
  r.put('/me/adaptive-help', async (req, res) => {
    const u = requirePlayer(req);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    await db.query('UPDATE users SET adaptive_help=$2 WHERE id=$1', [u.id, enabled]);
    res.json({ enabled });
  });
  r.get('/games/:slug/adaptive', async (req, res) => {
    const u = requireUser(req);
    const on = (await db.query('SELECT adaptive_help FROM users WHERE id=$1', [u.id])).rows[0]?.adaptive_help;
    if (!on) { res.json({ enabled: false }); return; }
    const g = (await db.query<{ id: string; variants: string[]; default_variant: string }>("SELECT id, variants, default_variant FROM games WHERE slug=$1 AND status='published'", [req.params.slug])).rows[0];
    if (!g) throw notFound('Game');
    const recent = (await db.query<{ score: number; duration_ms: number }>(`SELECT score, duration_ms FROM game_sessions WHERE user_id=$1 AND game_id=$2 AND mode='practice' AND status='finished'
      AND finished_at > now() - interval '1 hour' ORDER BY finished_at DESC LIMIT 3`, [u.id, g.id])).rows;
    const p25 = (await db.query<{ p: number | null }>(`SELECT percentile_disc(0.25) WITHIN GROUP (ORDER BY score) AS p FROM game_sessions WHERE game_id=$1 AND status='finished' AND score IS NOT NULL`, [g.id])).rows[0]?.p ?? null;
    const struggling = recent.length === 3 && recent.every((x) => (x.duration_ms ?? 0) < 20_000 || (p25 !== null && x.score < p25));
    // Variants are listed from easiest to hardest, so the easier board is the one before the default.
    const i = g.variants.indexOf(g.default_variant);
    const easier = struggling && i > 0 ? g.variants[i - 1] : undefined;
    res.json({ enabled: true, struggling, showHowTo: struggling, suggestVariant: easier ?? null, reason: struggling ? 'Your last three practice runs ended early, so here is the how-to again.' : null });
  });

  /* ---------- INN-008 Universal Game Profile: a revocable code a partner can use to read a public summary ---------- */
  r.get('/me/profile-shares', async (req, res) => {
    const u = requirePlayer(req);
    res.json({ items: (await db.query('SELECT id, label, reads, last_read_at AS "lastReadAt", created_at AS "createdAt" FROM profile_shares WHERE user_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC', [u.id])).rows });
  });
  r.post('/me/profile-shares', rateLimit('profile-share', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const { label } = parse(z.object({ label: z.string().trim().min(2).max(40) }), req.body);
    const live = (await db.query('SELECT count(*)::int AS n FROM profile_shares WHERE user_id=$1 AND revoked_at IS NULL', [u.id])).rows[0].n;
    if (live >= 5) throw new ApiError(409, 'too_many', 'You can have 5 profile codes. Remove one first.');
    const code = `jp_${randomBytes(18).toString('base64url')}`;
    const row = (await db.query('INSERT INTO profile_shares(user_id, code_hash, label) VALUES ($1,$2,$3) RETURNING id', [u.id, sha(code), label])).rows[0];
    res.status(201).json({ id: row.id, code, label });
  });
  r.delete('/me/profile-shares/:id', async (req, res) => {
    const u = requirePlayer(req);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Code');
    await db.query('UPDATE profile_shares SET revoked_at=now() WHERE id=$1 AND user_id=$2', [req.params.id, u.id]);
    res.status(204).end();
  });

  /* ---------- INN-010 Replay Studio: your verified runs with a replay, and opt-in public replay links ---------- */
  r.get('/me/replays', async (req, res) => {
    const u = requireUser(req);
    res.json({ items: (await db.query(`SELECT s.id, g.slug, g.title, s.score, s.mode, s.finished_at AS "finishedAt", s.replay_public AS "public" FROM game_sessions s JOIN games g ON g.id=s.game_id
      WHERE s.user_id=$1 AND s.status='finished' AND s.integrity='verified' AND s.replay IS NOT NULL ORDER BY s.finished_at DESC LIMIT 50`, [u.id])).rows });
  });
  r.put('/me/replays/:id', async (req, res) => {
    const u = requireUser(req);
    const { public: pub } = parse(z.object({ public: z.boolean() }), req.body);
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Replay');
    const up = await db.query("UPDATE game_sessions SET replay_public=$3 WHERE id=$1 AND user_id=$2 AND status='finished' AND integrity='verified' AND replay IS NOT NULL", [req.params.id, u.id, pub]);
    if (!up.rowCount) throw notFound('Replay');
    res.json({ public: pub });
  });
  r.get('/replays/:id', async (req, res) => {
    if (!z.uuid().safeParse(req.params.id).success) throw notFound('Replay');
    const s = (await db.query(`SELECT s.id, s.user_id, s.replay_public, s.seed, s.variant, s.score, s.duration_ms, s.replay, s.finished_at, g.slug, g.title, COALESCE(u.display_name, 'A player') AS player
      FROM game_sessions s JOIN games g ON g.id=s.game_id JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND s.status='finished' AND s.integrity='verified' AND s.replay IS NOT NULL AND u.deleted_at IS NULL`, [req.params.id])).rows[0];
    if (!s || (!s.replay_public && s.user_id !== req.user?.id)) throw notFound('Replay');
    res.json({ id: s.id, game: { slug: s.slug, title: s.title }, player: s.replay_public ? s.player : 'You', seed: Number(s.seed), variant: s.variant, score: s.score, durationMs: s.duration_ms, finishedAt: s.finished_at, replay: s.replay, public: s.replay_public });
  });

  /* ---------- level used by the partner profile ---------- */
  return r;
}

/** The public profile summary a partner gets with a player's code (INN-008). No email, age or id. */
export async function sharedProfile(db: pg.Pool, code: string) {
  const s = (await db.query("SELECT id, user_id FROM profile_shares WHERE code_hash=$1 AND revoked_at IS NULL", [sha(code)])).rows[0];
  if (!s) return null;
  const u = (await db.query("SELECT display_name, xp, created_at FROM users WHERE id=$1 AND deleted_at IS NULL AND kind='player'", [s.user_id])).rows[0];
  if (!u) return null;
  await db.query('UPDATE profile_shares SET reads=reads+1, last_read_at=now() WHERE id=$1', [s.id]);
  const best = (await db.query(`SELECT g.slug, g.title, max(gs.score) AS best FROM game_sessions gs JOIN games g ON g.id=gs.game_id
    WHERE gs.user_id=$1 AND gs.status='finished' AND gs.integrity='verified' GROUP BY g.slug, g.title ORDER BY count(*) DESC LIMIT 5`, [s.user_id])).rows;
  const achievements = (await db.query('SELECT count(*)::int AS n FROM user_achievements WHERE user_id=$1', [s.user_id])).rows[0].n;
  return { name: u.display_name, level: levelForXp(u.xp).level, memberSince: u.created_at, achievements, verifiedBests: best, issuer: 'joyloop' };
}
