import type pg from 'pg';
import { captureError, log } from '../logger';

/**
 * Search engine adapter (SRC-013). Postgres full-text plus trigram search is the default and needs nothing else.
 * Meilisearch is an optional engine for a large catalogue (the benchmark in docs/perf/SEARCH_BENCHMARK.md says when).
 * The engine only finds candidate game ids for the text; publishing status, rights, site scope and every filter stay
 * in SQL, so an engine can never show a game the player isn't allowed to see. If the engine fails, search falls
 * back to Postgres for that request.
 */
export interface SearchEngine {
  readonly name: string;
  /** Candidate ids in relevance order, or null to use Postgres. */
  ids(q: string, limit?: number): Promise<string[] | null>;
  /** Replace the index with the current published catalogue. Returns the number of documents sent. */
  reindex(db: pg.Pool): Promise<number>;
}

export const postgresSearch: SearchEngine = { name: 'postgres', ids: async () => null, reindex: async () => 0 };

interface MeiliOptions { url: string; key: string; index?: string; timeoutMs?: number; fetchImpl?: typeof fetch }

export function meiliSearch(o: MeiliOptions): SearchEngine {
  const base = o.url.replace(/\/$/, '');
  const index = o.index ?? 'games';
  const f = o.fetchImpl ?? fetch;
  const call = async (path: string, init: { method: string; body?: unknown }) => {
    const res = await f(`${base}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${o.key}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(o.timeoutMs ?? 800),
    });
    if (!res.ok) throw new Error(`meilisearch ${init.method} ${path}: ${res.status}`);
    return res.json() as Promise<Record<string, unknown>>;
  };
  const waitTask = async (uid: unknown) => {
    for (let i = 0; i < 600; i++) {
      const t = await call(`/tasks/${uid}`, { method: 'GET' });
      if (t.status === 'succeeded') return;
      if (t.status === 'failed' || t.status === 'canceled') throw new Error(`meilisearch task ${uid} ${t.status}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`meilisearch task ${uid} timed out`);
  };
  return {
    name: 'meilisearch',
    async ids(q, limit = 500) {
      try {
        const r = await call(`/indexes/${index}/search`, { method: 'POST', body: { q, limit, attributesToRetrieve: ['id'] } });
        return (r.hits as { id: string }[]).map((h) => h.id);
      } catch (e) {
        captureError(e, { search: 'meilisearch' });
        return null;
      }
    },
    async reindex(db) {
      const rows = (await db.query(`SELECT id, slug, title, short_description, description, tags FROM games WHERE status='published'`)).rows;
      // Game titles are short, so a 4-letter word may already have one typo (Meilisearch's default is 5).
      const settings = await call(`/indexes/${index}/settings`, { method: 'PATCH', body: { searchableAttributes: ['title', 'tags', 'short_description', 'description'], rankingRules: ['words', 'typo', 'proximity', 'attribute', 'exactness'], typoTolerance: { minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } } } }).catch(async () => {
        await waitTask((await call('/indexes', { method: 'POST', body: { uid: index, primaryKey: 'id' } })).taskUid);
        return call(`/indexes/${index}/settings`, { method: 'PATCH', body: { searchableAttributes: ['title', 'tags', 'short_description', 'description'], rankingRules: ['words', 'typo', 'proximity', 'attribute', 'exactness'], typoTolerance: { minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } } } });
      });
      await waitTask(settings.taskUid);
      await waitTask((await call(`/indexes/${index}/documents`, { method: 'DELETE' })).taskUid);
      for (let i = 0; i < rows.length; i += 5000) await waitTask((await call(`/indexes/${index}/documents?primaryKey=id`, { method: 'POST', body: rows.slice(i, i + 5000) })).taskUid);
      log.info('search reindexed', { engine: 'meilisearch', documents: rows.length });
      return rows.length;
    },
  };
}

let engine: SearchEngine = postgresSearch;
export function configuredSearch(env = process.env): SearchEngine {
  if (env.SEARCH_ENGINE === 'meilisearch' && env.MEILI_URL && env.MEILI_KEY) return meiliSearch({ url: env.MEILI_URL, key: env.MEILI_KEY, index: env.MEILI_INDEX });
  return postgresSearch;
}
export const searchEngine = () => engine;
export function setSearchEngine(e: SearchEngine) { engine = e; }
