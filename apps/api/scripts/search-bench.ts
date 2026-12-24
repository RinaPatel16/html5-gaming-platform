/**
 * SRC-013 search benchmark. Builds a scratch database (h5bench) with N synthetic published games, then times the
 * real /api/v1/games?q= endpoint with Postgres search and, if MEILI_URL/MEILI_KEY are set, with Meilisearch.
 * Usage: BENCH_DB=postgres://postgres@localhost:5432/h5bench npx tsx scripts/search-bench.ts 5000 20000 50000
 * Synthetic titles are made-up word pairs, so the numbers say how search scales, not how good it is on real titles.
 */
import pg from 'pg';
import type { AddressInfo } from 'node:net';
import { migrate } from '../src/migrate';
import { seedCatalogue } from '../src/seed';
import { createApp } from '../src/app';
import { meiliSearch, postgresSearch, setSearchEngine, type SearchEngine } from '../src/services/search';

process.env.H5_DISABLE_RATE_LIMIT = '1';
const DB = process.env.BENCH_DB ?? 'postgres://postgres@localhost:5432/h5bench';
const sizes = process.argv.slice(2).map(Number).filter((n) => n > 0);
if (!sizes.length) sizes.push(5000, 20000);

// Deterministic word generator: syllables make pronounceable, distinct made-up words.
let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'pa', 'vin', 'dor', 'el', 'sha', 'qui', 'bo', 'ne', 'fla', 'gri', 'mo', 'sto', 'ny', 'xa'];
const pickOf = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
const word = () => Array.from({ length: 2 + Math.floor(rnd() * 2) }, () => pickOf(SYL)).join('');
const COMMON = ['puzzle', 'racing', 'tower', 'match', 'block', 'jump', 'quest', 'garden', 'space', 'ocean', 'castle', 'farm', 'word', 'number', 'dragon'];
const typo = (w: string) => { const i = 1 + Math.floor(rnd() * (w.length - 2)); return w.slice(0, i) + (w[i + 1] ?? '') + (w[i] ?? '') + w.slice(i + 2); };

async function fill(pool: pg.Pool, target: number, known: string[]) {
  const have = (await pool.query("SELECT count(*)::int AS n FROM games WHERE status='published'")).rows[0].n as number;
  const tpl = (await pool.query("SELECT id FROM games WHERE slug='pair-bloom'")).rows[0].id;
  const cols = (await pool.query<{ c: string }>("SELECT column_name AS c FROM information_schema.columns WHERE table_name='games' AND is_generated='NEVER' AND column_name NOT IN ('id','slug','title','short_description','description','tags','featured')")).rows.map((r) => r.c);
  for (let done = have; done < target;) {
    const batch = Math.min(2000, target - done);
    const titles: string[] = [], descs: string[] = [], tags: string[][] = [];
    for (let i = 0; i < batch; i++) {
      const t = `${word()} ${pickOf(COMMON)} ${word()}`.replace(/\b\w/g, (c) => c.toUpperCase());
      titles.push(t); known.push(t);
      descs.push(`A ${pickOf(COMMON)} game about ${word()} and ${word()}.`);
      tags.push([pickOf(COMMON), word()]);
    }
    await pool.query(`INSERT INTO games (slug, title, short_description, description, tags, ${cols.join(',')})
      SELECT 'bench-' || ($5::int + n), t.title, t.d, t.d, ARRAY(SELECT jsonb_array_elements_text(t.tags)), ${cols.map((c) => `g.${c}`).join(',')}
      FROM unnest($1::text[], $2::text[], $3::jsonb[]) WITH ORDINALITY AS t(title, d, tags, n), games g WHERE g.id = $4`,
      [titles, descs, tags.map((x) => JSON.stringify(x)), tpl, done]);
    done += batch;
  }
  await pool.query('ANALYZE games');
}

async function time(base: string, queries: { q: string; want?: string }[]) {
  const ms: number[] = []; let hits = 0, judged = 0;
  for (const { q, want } of queries) {
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      const r = await fetch(`${base}/api/v1/games?q=${encodeURIComponent(q)}&limit=24`);
      const body = (await r.json()) as { items: { title: string }[] };
      ms.push(performance.now() - t0);
      if (rep === 0 && want) { judged++; if (body.items.slice(0, 5).some((g) => g.title === want)) hits++; }
    }
  }
  ms.sort((a, b) => a - b);
  const pct = (p: number) => Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! * 10) / 10;
  return { requests: ms.length, p50: pct(0.5), p95: pct(0.95), max: pct(1), top5: judged ? `${hits}/${judged}` : '-' };
}

async function main() {
  const admin = new pg.Pool({ connectionString: DB.replace(/\/[^/]+$/, '/postgres'), max: 1 });
  await admin.query('DROP DATABASE IF EXISTS h5bench'); await admin.query('CREATE DATABASE h5bench'); await admin.end();
  const pool = new pg.Pool({ connectionString: DB, max: 10 });
  await migrate(pool); await seedCatalogue(pool);
  const server = createApp(pool).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const known: string[] = [];
  const engines: SearchEngine[] = [postgresSearch];
  if (process.env.MEILI_URL && process.env.MEILI_KEY) engines.push(meiliSearch({ url: process.env.MEILI_URL, key: process.env.MEILI_KEY, index: 'games_bench', timeoutMs: 5000 }));
  const results: unknown[] = [];
  for (const n of sizes) {
    await fill(pool, n, known);
    const pick = () => pickOf(known);
    const queries = [
      ...Array.from({ length: 15 }, () => { const t = pick(); return { q: t, want: t }; }),
      ...Array.from({ length: 15 }, () => { const t = pick(); const w = t.split(' '); return { q: `${typo(w[0]!.toLowerCase())} ${w[2]!.toLowerCase()}`, want: t }; }),
      ...COMMON.slice(0, 10).map((q) => ({ q })),
    ];
    for (const e of engines) {
      const t0 = performance.now();
      const docs = await e.reindex(pool);
      const indexMs = Math.round(performance.now() - t0);
      setSearchEngine(e);
      await time(base, queries.slice(0, 5)); // warm up
      results.push({ games: n, engine: e.name, indexMs: e.name === 'postgres' ? 0 : indexMs, docs, ...(await time(base, queries)) });
      console.log(JSON.stringify(results[results.length - 1]));
    }
    setSearchEngine(postgresSearch);
  }
  server.close(); await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
