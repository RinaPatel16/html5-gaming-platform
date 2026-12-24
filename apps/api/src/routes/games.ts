import { badgeRules } from '../services/settings';
import { Router } from 'express';
import { searchEngine } from '../services/search';
import { parseQuery } from '../services/nlsearch';
import type pg from 'pg';
import { z } from 'zod';
import { config } from '../config';
import { notFound, pagination, parse } from '../http';
import { recommendationsFor } from '../services/recommendations';
import { gameOfTheDay } from './daily';
import { scopeSql } from '../services/rights';

const csv = z.string().max(200).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).optional();

const listQuery = pagination.extend({
  q: z.string().trim().max(80).optional(),
  category: z.string().regex(/^[a-z0-9-]{2,40}$/).optional(),
  letter: z.string().regex(/^([a-z]|0-9)$/i).optional(),
  mood: z.string().max(30).optional(),
  maxMinutes: z.coerce.number().int().min(1).max(240).optional(),
  device: z.enum(['desktop', 'mobile', 'tablet']).optional(),
  orientation: z.enum(['portrait', 'landscape']).optional(),
  input: z.enum(['keyboard', 'mouse', 'touch', 'gamepad']).optional(),
  accessibility: csv,
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  capability: csv,
  language: z.string().regex(/^[a-z]{2}$/).optional(), // GD-005
  source: z.enum(['original', 'provider', 'developer']).optional(),
  releasedAfter: z.string().date().optional(),
  releasedBefore: z.string().date().optional(),
  ageMax: z.enum(['3', '7', '12', '16', '18']).optional(),   // SRC-008: games rated at or below this age
  players: z.enum(['single', 'local-multi', 'online-multi', 'multi']).optional(),
  series: z.string().regex(/^[a-z0-9-]{2,60}$/).optional(),
  sort: z.enum(['relevance', 'popular', 'newest', 'title', 'rating']).default('relevance'),
});

export const GAME_COLUMNS = `g.id, g.slug, g.title, g.short_description, g.developer, g.release_date, g.updated_at, g.source, g.entry_path, g.thumbnail_path,
  g.orientation, g.devices, g.inputs, g.session_minutes, g.difficulty, g.age_rating, g.moods, g.accessibility, g.tags, g.capabilities, g.languages,
  g.verification, g.size_kb, g.series, g.featured, g.players, g.exclusive, g.provider_ads, g.subscriber_only,
  (SELECT m.path FROM game_media m WHERE m.game_id=g.id AND m.kind='screenshot' ORDER BY m.sort DESC LIMIT 1) AS preview_path,
  (SELECT count(*) FILTER (WHERE value=1)::int FROM game_ratings gr WHERE gr.game_id=g.id) AS likes,
  (SELECT count(*) FILTER (WHERE value=-1)::int FROM game_ratings gr WHERE gr.game_id=g.id) AS dislikes,
  COALESCE((SELECT array_agg(gc.category_slug ORDER BY gc.category_slug) FROM game_categories gc WHERE gc.game_id=g.id), '{}') AS categories,
  (SELECT count(*)::int FROM game_sessions s WHERE s.game_id=g.id AND s.status='finished' AND s.finished_at > now() - interval '7 days') AS plays_7d,
  COALESCE((SELECT dg.ai_disclosure FROM dev_games dg WHERE dg.game_id=g.id), g.ai_disclosure) AS ai_disclosure,
  (SELECT json_build_object('id', t.id, 'path', t.path_b) FROM thumb_tests t JOIN dev_games dg ON dg.id=t.dev_game_id WHERE dg.game_id=g.id AND t.status='running') AS thumb_test`;

/** Ratings are shown only once enough players have voted, so a single vote can't look like a verdict. */
export const MIN_RATINGS = 5;
export const AGE_ORDER = ['all', '3+', '7+', '12+', '16+', '18+'];
/** Wilson score lower bound (95%): ranks by "likely liked" without favouring tiny samples. */
export const WILSON_SQL = `((likes + 1.9208) / NULLIF(likes + dislikes, 0) - 1.96 * sqrt((likes * dislikes) / NULLIF(likes + dislikes, 0) + 0.9604) / NULLIF(likes + dislikes, 0)) / (1 + 3.8416 / NULLIF(likes + dislikes, 0))`;

export function ratingSummary(likes: number, dislikes: number) {
  const total = likes + dislikes;
  return { likes, dislikes, total, likedPercent: total >= MIN_RATINGS ? Math.round((likes / total) * 100) : null };
}

export function toCard(r: Record<string, any>) {
  const rules = badgeRules;
  const newUntil = new Date(r.release_date).getTime() + rules.newDays * 86400_000;
  const updatedRecently = new Date(r.updated_at).getTime() > Date.now() - rules.updatedDays * 86400_000 && new Date(r.updated_at).getTime() > new Date(r.release_date).getTime() + 86400_000;
  return {
    id: r.id, slug: r.slug, title: r.title, shortDescription: r.short_description, developer: r.developer,
    releaseDate: r.release_date, source: r.source, categories: r.categories, tags: r.tags,
    thumbnailUrl: `${config.gamesOrigin}${r.thumbnail_path}`, orientation: r.orientation, devices: r.devices, inputs: r.inputs,
    sessionMinutes: r.session_minutes, difficulty: r.difficulty, ageRating: r.age_rating, moods: r.moods, accessibility: r.accessibility, languages: r.languages ?? ['en'],
    capabilities: r.capabilities, verification: r.verification, sizeKb: r.size_kb, series: r.series, featured: r.featured,
    players: r.players, exclusive: r.exclusive, previewUrl: r.preview_path ? `${config.gamesOrigin}${r.preview_path}` : null, rating: ratingSummary(r.likes ?? 0, r.dislikes ?? 0),
    // Real counts only (finished sessions in the last 7 days). Never seeded or inflated.
    plays7d: r.plays_7d,
    // PRV-007: the provider's own embed shows ads; we say so and never add our own ads on top.
    providerAds: !!r.provider_ads,
    subscriberOnly: !!r.subscriber_only,
    // GD-020: the statement about AI use (developers set theirs; our originals say they were made with AI tools); null when unknown.
    aiDisclosure: r.ai_disclosure ?? null,
    // DEV-019: a running thumbnail test; the browser shows picture A or B and reports views and clicks.
    thumbTest: r.thumb_test ? { id: r.thumb_test.id, urlB: `${config.gamesOrigin}${r.thumb_test.path}` } : null,
    // Badges are derived from data with automatic expiry (GAP-P05); thresholds are admin-configurable (DIS-034).
    badges: [...(Date.now() < newUntil ? ['new'] : []), ...(updatedRecently ? ['updated'] : []), ...(r.plays_7d >= rules.trendingMinPlays7d ? ['trending'] : []), ...(r.source === 'original' ? ['original'] : []), ...(r.provider_ads ? ['provider-ads'] : []), ...(r.subscriber_only ? ['premium'] : [])],
  };
}

export function gameRoutes(db: pg.Pool) {
  const r = Router();

  r.get('/games', async (req, res) => {
    const q = parse(listQuery, req.query);
    const where: string[] = ["g.status='published'", (await scopeSql(db, req))];
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    let rank = '0';
    const engineIds = q.q ? await searchEngine().ids(q.q) : null;
    if (q.q && engineIds) {
      // SRC-013: a dedicated engine supplies the candidates and their order; every filter below still applies.
      const ids = p(engineIds);
      where.push(`g.id = ANY(${ids}::uuid[])`);
      rank = `-array_position(${ids}::uuid[], g.id)`;
    } else if (q.q) {
      const tsq = p(q.q);
      const like = p(q.q);
      // Full-text match OR trigram similarity on title/tags (typo tolerance).
      where.push(`(g.search @@ websearch_to_tsquery('english', ${tsq}) OR similarity(g.title, ${like}) > 0.25 OR word_similarity(${like}, g.title) > 0.4 OR ${like} ILIKE ANY (g.tags))`);
      rank = `(ts_rank(g.search, websearch_to_tsquery('english', ${tsq})) + similarity(g.title, ${like}))`;
    }
    if (q.category) where.push(`EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id=g.id AND gc.category_slug=${p(q.category)})`);
    if (q.letter) where.push(q.letter === '0-9' ? `g.title ~ '^[0-9]'` : `upper(left(g.title,1))=${p(q.letter.toUpperCase())}`);
    if (q.mood) where.push(`${p(q.mood)} = ANY(g.moods)`);
    if (q.maxMinutes) where.push(`g.session_minutes <= ${p(q.maxMinutes)}`);
    if (q.device) where.push(`${p(q.device)} = ANY(g.devices)`);
    if (q.orientation) where.push(`g.orientation IN (${p(q.orientation)}, 'any')`);
    if (q.input) where.push(`${p(q.input)} = ANY(g.inputs)`);
    if (q.accessibility?.length) where.push(`g.accessibility @> ${p(q.accessibility)}::text[]`);
    if (q.language) where.push(`${p(q.language)} = ANY(g.languages)`);
    if (q.capability?.length) where.push(`g.capabilities @> ${p(q.capability)}::text[]`);
    if (q.difficulty) where.push(`g.difficulty = ${p(q.difficulty)}`);
    if (q.source) where.push(`g.source = ${p(q.source)}`);
    if (q.releasedAfter) where.push(`g.release_date >= ${p(q.releasedAfter)}`);
    if (q.releasedBefore) where.push(`g.release_date <= ${p(q.releasedBefore)}`);
    if (q.ageMax) where.push(`g.age_rating = ANY(${p(AGE_ORDER.filter((a) => a === 'all' || Number(a.replace('+', '')) <= Number(q.ageMax)))}::text[])`);
    if (q.players) where.push(q.players === 'multi' ? `g.players <> 'single'` : `g.players = ${p(q.players)}`);
    if (q.series) where.push(`g.series = ${p(q.series)}`);
    const order = {
      relevance: q.q ? `${rank} DESC, g.title` : 'g.featured DESC, g.release_date DESC, g.title',
      popular: 'plays_7d DESC, g.title',
      newest: 'g.release_date DESC, g.title',
      title: 'g.title',
      rating: `(SELECT CASE WHEN likes + dislikes >= ${MIN_RATINGS} THEN ${WILSON_SQL} END FROM (SELECT count(*) FILTER (WHERE value=1) AS likes, count(*) FILTER (WHERE value=-1) AS dislikes FROM game_ratings WHERE game_id=g.id) x) DESC NULLS LAST, g.title`,
    }[q.sort];
    const sql = `SELECT ${GAME_COLUMNS}, count(*) OVER()::int AS total FROM games g WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${p(q.limit)} OFFSET ${p(q.offset)}`;
    const out = await db.query(sql, params);
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ items: out.rows.map(toCard), total: out.rows[0]?.total ?? 0, limit: q.limit, offset: q.offset });
  });

  /** Autocomplete: titles, categories and tags, typo tolerant. */
  /** SRC-012: parse a plain-language query into catalogue filters, shown to the player as removable chips. */
  r.get('/search/parse', async (req, res) => {
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(120) }), req.query);
    const cats = (await db.query<{ slug: string; name: string }>('SELECT slug, name FROM categories')).rows;
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(parseQuery(q, cats));
  });
  r.get('/search/suggest', async (req, res) => {
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(40) }), req.query);
    const games = await db.query(
      `SELECT slug, title FROM games g WHERE g.status='published' AND ${(await scopeSql(db, req))} AND (title ILIKE $1 || '%' OR title ILIKE '% ' || $1 || '%' OR similarity(title,$1) > 0.2 OR word_similarity($1,title) > 0.35)
       ORDER BY (title ILIKE $1 || '%') DESC, similarity(title,$1) DESC LIMIT 6`, [q]);
    const cats = await db.query(`SELECT slug, name FROM categories WHERE name ILIKE $1 || '%' OR similarity(name,$1) > 0.3 ORDER BY sort LIMIT 4`, [q]);
    const tags = await db.query(`SELECT DISTINCT t AS tag FROM games, unnest(tags) t WHERE status='published' AND (t ILIKE $1 || '%' OR similarity(t,$1) > 0.4) LIMIT 4`, [q]);
    res.json({ games: games.rows, categories: cats.rows, tags: tags.rows.map((r) => r.tag) });
  });

  r.get('/categories', async (_req, res) => {
    const out = await db.query(
      `SELECT c.slug, c.name, c.description, count(g.id)::int AS game_count FROM categories c
       LEFT JOIN game_categories gc ON gc.category_slug=c.slug LEFT JOIN games g ON g.id=gc.game_id AND g.status='published'
       GROUP BY c.slug ORDER BY c.sort`);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ items: out.rows.map((c) => ({ slug: c.slug, name: c.name, description: c.description, gameCount: c.game_count })) });
  });

  r.get('/categories/:slug', async (req, res) => {
    const out = await db.query('SELECT slug, name, description FROM categories WHERE slug=$1', [req.params.slug]);
    if (!out.rowCount) throw notFound('Category');
    res.json(out.rows[0]);
  });

  /** A–Z directory index: which letters have games (GAP-M01). */
  r.get('/directory', async (_req, res) => {
    const out = await db.query(`SELECT CASE WHEN title ~ '^[0-9]' THEN '0-9' ELSE upper(left(title,1)) END AS letter, count(*)::int AS n FROM games WHERE status='published' GROUP BY 1 ORDER BY 1`);
    res.json({ letters: out.rows });
  });

  r.get('/games/:slug', async (req, res) => {
    const R = (await scopeSql(db, req));
    const out = await db.query(`SELECT ${GAME_COLUMNS}, g.description, g.how_to_play, g.controls, g.variants, g.default_variant, g.hint_policy FROM games g WHERE g.slug=$1 AND g.status='published' AND ${R}`, [req.params.slug]);
    const g = out.rows[0];
    if (!g) throw notFound('Game');
    const [ach, related, media, updates, series, myRating] = await Promise.all([
      db.query('SELECT id, name, description, xp FROM achievements WHERE game_id=$1 ORDER BY xp', [g.id]),
      db.query(
        `SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' AND ${R} AND g.id<>$1 ORDER BY
         (SELECT count(*) FROM game_categories a JOIN game_categories b ON a.category_slug=b.category_slug WHERE a.game_id=g.id AND b.game_id=$1) DESC, g.title LIMIT 6`, [g.id]),
      db.query('SELECT kind, path, alt FROM game_media WHERE game_id=$1 ORDER BY kind, sort', [g.id]),
      db.query('SELECT version, notes, published_at FROM game_updates WHERE game_id=$1 ORDER BY published_at DESC, id DESC LIMIT 10', [g.id]),
      g.series ? db.query('SELECT slug, title FROM series WHERE slug=$1', [g.series]) : Promise.resolve({ rows: [] as { slug: string; title: string }[] }),
      req.user ? db.query<{ value: number }>('SELECT value FROM game_ratings WHERE user_id=$1 AND game_id=$2', [req.user.id, g.id]) : Promise.resolve({ rows: [] as { value: number }[] }),
    ]);
    const mediaUrl = (m: { path: string }) => `${config.gamesOrigin}${m.path}`;
    // Developer games (DEV-016): the live build, and the staged-rollout build with its share of players.
    const dev = g.source === 'developer' ? (await db.query(`SELECT dg.live_build_id, dg.rollout_build_id, dg.rollout_percent, dg.ai_disclosure, dg.ai_notes, s.slug AS studio_slug, s.name AS studio_name,
        (SELECT d.slug FROM developers d JOIN studio_members m ON m.user_id=d.user_id WHERE m.studio_id=s.id AND m.role='owner' AND d.status='active') AS developer_slug
      FROM dev_games dg JOIN studios s ON s.id=dg.studio_id WHERE dg.game_id=$1`, [g.id])).rows[0] : null;
    res.setHeader('Cache-Control', req.user ? 'private, no-store' : 'public, max-age=60');
    res.json({
      ...toCard(g), description: g.description, howToPlay: g.how_to_play, controls: g.controls,
      entryUrl: `${config.gamesOrigin}${g.entry_path}`, gamesOrigin: config.gamesOrigin,
      build: dev ? { buildId: dev.live_build_id, rollout: dev.rollout_build_id ? { buildId: dev.rollout_build_id, percent: dev.rollout_percent, entryUrl: `${config.gamesOrigin}/dev/${dev.rollout_build_id}/index.html` } : null } : null,
      developerInfo: dev ? { studio: dev.studio_name, profileSlug: dev.developer_slug, aiDisclosure: dev.ai_disclosure, aiNotes: dev.ai_notes } : null,
      achievements: ach.rows, related: related.rows.map(toCard),
      screenshots: media.rows.filter((m) => m.kind === 'screenshot').map((m) => ({ url: mediaUrl(m), alt: m.alt })),
      trailer: media.rows.filter((m) => m.kind === 'trailer').map((m) => ({ url: mediaUrl(m), alt: m.alt }))[0] ?? null,
      updates: updates.rows.map((u) => ({ version: u.version, notes: u.notes, publishedAt: u.published_at })),
      seriesInfo: series.rows[0] ?? null,
      myRating: myRating.rows[0]?.value ?? 0,
      variants: g.variants, defaultVariant: g.default_variant, hintPolicy: g.hint_policy,
      version: updates.rows[0]?.version ?? null,
    });
  });

  /** Configurable homepage: sections and their order come from the database, not code (charter §7). */
  r.get('/home', async (req, res) => {
    const sections = await db.query('SELECT key, title, kind, config FROM homepage_sections WHERE visible ORDER BY sort');
    const userId = req.user?.id;
    const device = parse(z.object({ device: z.enum(['desktop', 'mobile', 'tablet']).optional() }), req.query).device;
    const R = (await scopeSql(db, req));
    const rated = `SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' AND ${R}`;
    const out = [];
    for (const s of sections.rows) {
      let rows: Record<string, any>[] = [];
      const base = `SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' AND ${R}`;
      switch (s.kind) {
        case 'featured': rows = (await db.query(`${base} AND g.featured ORDER BY g.title LIMIT 12`)).rows; break;
        case 'originals': rows = (await db.query(`${base} AND g.source='original' ORDER BY g.release_date DESC, g.title LIMIT 12`)).rows; break;
        case 'new': rows = (await db.query(`${base} ORDER BY g.release_date DESC, g.title LIMIT 12`)).rows; break;
        case 'popular': rows = (await db.query(`${base} ORDER BY plays_7d DESC LIMIT 12`)).rows; break;
        case 'daily': rows = (await db.query(`${base} AND 'daily' = ANY(g.capabilities) ORDER BY g.title LIMIT 12`)).rows; break;
        case 'time': rows = (await db.query(`${base} AND g.session_minutes <= $1 ORDER BY g.session_minutes, g.title LIMIT 12`, [s.config.maxMinutes ?? 5])).rows; break;
        case 'mood': rows = (await db.query(`${base} AND $1 = ANY(g.moods) ORDER BY g.title LIMIT 12`, [s.config.mood])).rows; break;
        case 'category': rows = (await db.query(`${base} AND EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id=g.id AND gc.category_slug=$1) ORDER BY g.title LIMIT 12`, [s.config.category])).rows; break;
        case 'collection': {
          const c = await db.query(`SELECT ${GAME_COLUMNS} FROM collections c JOIN collection_games cg ON cg.collection_id=c.id JOIN games g ON g.id=cg.game_id
            WHERE c.slug=$1 AND c.visible AND c.deleted_at IS NULL AND g.status='published' AND ${R} ORDER BY cg.sort LIMIT 12`, [s.config.collection]);
          rows = c.rows; break;
        }
        case 'exclusives': rows = (await db.query(`${base} AND g.exclusive ORDER BY g.release_date DESC, g.title LIMIT 12`)).rows; break;
        case 'device':
          // Smart Compatibility (DIS-024): only shown when the device is known.
          if (device) rows = (await db.query(`${base} AND $1 = ANY(g.devices) AND ($1 = 'desktop' OR 'touch' = ANY(g.inputs)) ORDER BY g.featured DESC, g.title LIMIT 12`, [device])).rows;
          break;
        case 'for-you':
          if (userId) {
            const recs = await recommendationsFor(db, userId, device, 12, R);
            if (recs.personal) { out.push({ key: s.key, title: s.title, kind: s.kind, games: recs.items }); continue; }
          }
          break;
        case 'top-rated':
          // Only real votes from players who finished the game; needs a minimum number of votes (DIS-022).
          rows = (await db.query(`SELECT * FROM (${rated}) x WHERE likes + dislikes >= ${MIN_RATINGS} ORDER BY ${WILSON_SQL} DESC, title LIMIT 12`)).rows; break;
        case 'rising':
          // Real finished plays this week vs the week before (DIS-026).
          rows = (await db.query(`SELECT * FROM (${rated}) x, LATERAL (SELECT count(*)::int AS prev FROM game_sessions s WHERE s.game_id=x.id AND s.status='finished'
              AND s.finished_at > now() - interval '14 days' AND s.finished_at <= now() - interval '7 days') p
            WHERE plays_7d >= 5 AND plays_7d >= 2 * GREATEST(p.prev, 1) ORDER BY plays_7d::float / GREATEST(p.prev, 1) DESC LIMIT 12`)).rows; break;
        case 'hidden-gems':
          // Well liked but rarely played (DIS-026).
          rows = (await db.query(`SELECT * FROM (${rated}) x WHERE likes + dislikes >= ${MIN_RATINGS} AND ${WILSON_SQL} >= 0.6
            AND plays_7d <= (SELECT COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY n), 0) FROM (SELECT count(*) AS n FROM game_sessions s JOIN games g2 ON g2.id=s.game_id WHERE g2.status='published' AND s.status='finished' AND s.finished_at > now() - interval '7 days' GROUP BY s.game_id) m)
            ORDER BY ${WILSON_SQL} DESC LIMIT 12`)).rows; break;
        case 'game-of-the-day': {
          const g = await gameOfTheDay(db);
          if (g) out.push({ key: s.key, title: s.title, kind: s.kind, games: [g.game], why: g.why, pinned: g.pinned });
          continue;
        }
        case 'continue':
          if (userId) rows = (await db.query(`SELECT ${GAME_COLUMNS} FROM recent_plays rp JOIN games g ON g.id=rp.game_id WHERE rp.user_id=$1 AND g.status='published' AND ${R} ORDER BY rp.last_played_at DESC LIMIT 12`, [userId])).rows;
          break;
      }
      if (rows.length) out.push({ key: s.key, title: s.title, kind: s.kind, games: rows.map(toCard) });
    }
    res.json({ sections: out });
  });

  return r;
}
