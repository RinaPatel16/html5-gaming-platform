import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type pg from 'pg';
import { setup } from './helpers';
import { configuredSearch, meiliSearch, postgresSearch, setSearchEngine } from '../src/services/search';

// SRC-013. The Meilisearch case runs against a real Meilisearch (MEILI_URL / MEILI_KEY, a service in CI).
const MEILI_URL = process.env.MEILI_URL;
const MEILI_KEY = process.env.MEILI_KEY ?? '';
let pool: pg.Pool; let app: Express;
const slugs = async (q: string, extra = '') => ((await request(app).get(`/api/v1/games?q=${encodeURIComponent(q)}${extra}`).expect(200)).body.items as { slug: string }[]).map((g) => g.slug);

beforeAll(async () => { ({ pool, app } = await setup()); });
afterAll(async () => { setSearchEngine(postgresSearch); await pool.end(); });

describe('SRC-013: search engine adapter', () => {
  it('chooses the engine from configuration, defaulting to Postgres', () => {
    expect(configuredSearch({}).name).toBe('postgres');
    expect(configuredSearch({ SEARCH_ENGINE: 'meilisearch' }).name).toBe('postgres'); // no URL or key
    expect(configuredSearch({ SEARCH_ENGINE: 'meilisearch', MEILI_URL: 'http://x', MEILI_KEY: 'k' }).name).toBe('meilisearch');
  });

  it('falls back to Postgres search when the engine cannot be reached', async () => {
    setSearchEngine(meiliSearch({ url: 'http://127.0.0.1:9', key: 'none', timeoutMs: 300 }));
    expect(await slugs('prism')).toContain('prism-breaker');
    setSearchEngine(postgresSearch);
  });

  it.runIf(!!MEILI_URL)('with Meilisearch: typo-tolerant results, and status, filters and site scope still come from SQL', async () => {
    const engine = meiliSearch({ url: MEILI_URL!, key: MEILI_KEY, index: `games_test_${Date.now()}` });
    const n = await engine.reindex(pool);
    expect(n).toBe((await pool.query("SELECT count(*)::int AS n FROM games WHERE status='published'")).rows[0].n);
    expect(await engine.ids('prsim braeker')).toEqual(expect.arrayContaining([(await pool.query("SELECT id FROM games WHERE slug='prism-breaker'")).rows[0].id]));
    setSearchEngine(engine);
    try {
      expect((await slugs('prsim braeker'))[0]).toBe('prism-breaker');
      // A hidden game is in the database but never published, so never indexed or listed.
      expect(await slugs('mini maker')).not.toContain('mini-maker');
      await pool.query("UPDATE games SET status='hidden' WHERE slug='word-weave'");
      expect(await slugs('word weave')).not.toContain('word-weave'); // still in the index until the next reindex, filtered by SQL
      await pool.query("UPDATE games SET status='published' WHERE slug='word-weave'");
      // Other filters combine with engine results.
      const cat = (await pool.query("SELECT category_slug FROM game_categories gc JOIN games g ON g.id=gc.game_id WHERE g.slug='prism-breaker' LIMIT 1")).rows[0].category_slug;
      expect(await slugs('prism', `&category=${cat}`)).toContain('prism-breaker');
      expect(await slugs('prism', '&category=no-such-category')).toEqual([]);
    } finally { setSearchEngine(postgresSearch); }
  });
});
