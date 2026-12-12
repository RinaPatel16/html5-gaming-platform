import { badgeRules } from '../services/settings';
import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { config } from '../config';
import { notFound, pagination, parse } from '../http';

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
  source: z.enum(['original', 'provider', 'developer']).optional(),
  releasedAfter: z.string().date().optional(),
  releasedBefore: z.string().date().optional(),
  sort: z.enum(['relevance', 'popular', 'newest', 'title']).default('relevance'),
});

export const GAME_COLUMNS = `g.id, g.slug, g.title, g.short_description, g.developer, g.release_date, g.updated_at, g.source, g.entry_path, g.thumbnail_path,
  g.orientation, g.devices, g.inputs, g.session_minutes, g.difficulty, g.age_rating, g.moods, g.accessibility, g.tags, g.capabilities,
  g.verification, g.size_kb, g.series, g.featured,
  COALESCE((SELECT array_agg(gc.category_slug ORDER BY gc.category_slug) FROM game_categories gc WHERE gc.game_id=g.id), '{}') AS categories,
  (SELECT count(*)::int FROM game_sessions s WHERE s.game_id=g.id AND s.status='finished' AND s.finished_at > now() - interval '7 days') AS plays_7d`;

export function toCard(r: Record<string, any>) {
  const rules = badgeRules;
  const newUntil = new Date(r.release_date).getTime() + rules.newDays * 86400_000;
  const updatedRecently = new Date(r.updated_at).getTime() > Date.now() - rules.updatedDays * 86400_000 && new Date(r.updated_at).getTime() > new Date(r.release_date).getTime() + 86400_000;
  return {
    id: r.id, slug: r.slug, title: r.title, shortDescription: r.short_description, developer: r.developer,
    releaseDate: r.release_date, source: r.source, categories: r.categories, tags: r.tags,
    thumbnailUrl: `${config.gamesOrigin}${r.thumbnail_path}`, orientation: r.orientation, devices: r.devices, inputs: r.inputs,
    sessionMinutes: r.session_minutes, difficulty: r.difficulty, ageRating: r.age_rating, moods: r.moods, accessibility: r.accessibility,
    capabilities: r.capabilities, verification: r.verification, sizeKb: r.size_kb, series: r.series, featured: r.featured,
    // Real counts only (finished sessions in the last 7 days). Never seeded or inflated.
    plays7d: r.plays_7d,
    // Badges are derived from data with automatic expiry (GAP-P05); thresholds are admin-configurable (DIS-034).
    badges: [...(Date.now() < newUntil ? ['new'] : []), ...(updatedRecently ? ['updated'] : []), ...(r.plays_7d >= rules.trendingMinPlays7d ? ['trending'] : []), ...(r.source === 'original' ? ['original'] : [])],
  };
}

export function gameRoutes(db: pg.Pool) {
  const r = Router();

  r.get('/games', async (req, res) => {
    const q = parse(listQuery, req.query);
    const where: string[] = ["g.status='published'"];
    const params: unknown[] = [];
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    let rank = '0';
    if (q.q) {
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
    if (q.capability?.length) where.push(`g.capabilities @> ${p(q.capability)}::text[]`);
    if (q.difficulty) where.push(`g.difficulty = ${p(q.difficulty)}`);
    if (q.source) where.push(`g.source = ${p(q.source)}`);
    if (q.releasedAfter) where.push(`g.release_date >= ${p(q.releasedAfter)}`);
    if (q.releasedBefore) where.push(`g.release_date <= ${p(q.releasedBefore)}`);
    const order = {
      relevance: q.q ? `${rank} DESC, g.title` : 'g.featured DESC, g.release_date DESC, g.title',
      popular: 'plays_7d DESC, g.title',
      newest: 'g.release_date DESC, g.title',
      title: 'g.title',
    }[q.sort];
    const sql = `SELECT ${GAME_COLUMNS}, count(*) OVER()::int AS total FROM games g WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${p(q.limit)} OFFSET ${p(q.offset)}`;
    const out = await db.query(sql, params);
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ items: out.rows.map(toCard), total: out.rows[0]?.total ?? 0, limit: q.limit, offset: q.offset });
  });

  /** Autocomplete: titles, categories and tags, typo tolerant. */
  r.get('/search/suggest', async (req, res) => {
    const { q } = parse(z.object({ q: z.string().trim().min(1).max(40) }), req.query);
    const games = await db.query(
      `SELECT slug, title FROM games WHERE status='published' AND (title ILIKE $1 || '%' OR title ILIKE '% ' || $1 || '%' OR similarity(title,$1) > 0.2 OR word_similarity($1,title) > 0.35)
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
    const out = await db.query(`SELECT ${GAME_COLUMNS}, g.description, g.how_to_play, g.controls FROM games g WHERE g.slug=$1 AND g.status='published'`, [req.params.slug]);
    const g = out.rows[0];
    if (!g) throw notFound('Game');
    const [ach, related] = await Promise.all([
      db.query('SELECT id, name, description, xp FROM achievements WHERE game_id=$1 ORDER BY xp', [g.id]),
      db.query(
        `SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published' AND g.id<>$1 ORDER BY
         (SELECT count(*) FROM game_categories a JOIN game_categories b ON a.category_slug=b.category_slug WHERE a.game_id=g.id AND b.game_id=$1) DESC, g.title LIMIT 6`, [g.id]),
    ]);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      ...toCard(g), description: g.description, howToPlay: g.how_to_play, controls: g.controls,
      entryUrl: `${config.gamesOrigin}${g.entry_path}`, gamesOrigin: config.gamesOrigin,
      achievements: ach.rows, related: related.rows.map(toCard),
    });
  });

  /** Configurable homepage: sections and their order come from the database, not code (charter §7). */
  r.get('/home', async (req, res) => {
    const sections = await db.query('SELECT key, title, kind, config FROM homepage_sections WHERE visible ORDER BY sort');
    const userId = req.user?.id;
    const out = [];
    for (const s of sections.rows) {
      let rows: Record<string, any>[] = [];
      const base = `SELECT ${GAME_COLUMNS} FROM games g WHERE g.status='published'`;
      switch (s.kind) {
        case 'featured': rows = (await db.query(`${base} AND g.featured ORDER BY g.title LIMIT 12`)).rows; break;
        case 'originals': rows = (await db.query(`${base} AND g.source='original' ORDER BY g.release_date DESC, g.title LIMIT 12`)).rows; break;
        case 'new': rows = (await db.query(`${base} ORDER BY g.release_date DESC, g.title LIMIT 12`)).rows; break;
        case 'popular': rows = (await db.query(`${base} ORDER BY plays_7d DESC LIMIT 12`)).rows; break;
        case 'daily': rows = (await db.query(`${base} AND 'daily' = ANY(g.capabilities) ORDER BY g.title LIMIT 12`)).rows; break;
        case 'time': rows = (await db.query(`${base} AND g.session_minutes <= $1 ORDER BY g.session_minutes, g.title LIMIT 12`, [s.config.maxMinutes ?? 5])).rows; break;
        case 'mood': rows = (await db.query(`${base} AND $1 = ANY(g.moods) ORDER BY g.title LIMIT 12`, [s.config.mood])).rows; break;
        case 'category': rows = (await db.query(`${base} AND EXISTS (SELECT 1 FROM game_categories gc WHERE gc.game_id=g.id AND gc.category_slug=$1) ORDER BY g.title LIMIT 12`, [s.config.category])).rows; break;
        case 'continue':
          if (userId) rows = (await db.query(`SELECT ${GAME_COLUMNS} FROM recent_plays rp JOIN games g ON g.id=rp.game_id WHERE rp.user_id=$1 AND g.status='published' ORDER BY rp.last_played_at DESC LIMIT 12`, [userId])).rows;
          break;
      }
      if (rows.length) out.push({ key: s.key, title: s.title, kind: s.kind, games: rows.map(toCard) });
    }
    res.json({ sections: out });
  });

  return r;
}
