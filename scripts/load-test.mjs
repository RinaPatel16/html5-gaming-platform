#!/usr/bin/env node
// Catalogue API load test (PRF-003). Plain Node (no k6 binary needed): N virtual users loop over the
// catalogue endpoints for a fixed time and we report latency percentiles per endpoint.
//   API=http://localhost:4000/api/v1 VUS=25 SECONDS=30 node scripts/load-test.mjs [--write docs/perf/LOAD_TEST.md] [--budget 300]
import { writeFileSync } from 'node:fs';
import os from 'node:os';

const API = process.env.API ?? 'http://localhost:4000/api/v1';
const VUS = Number(process.env.VUS ?? 25);
const SECONDS = Number(process.env.SECONDS ?? 30);
const args = process.argv.slice(2);
const out = args.includes('--write') ? args[args.indexOf('--write') + 1] : null;
const budget = args.includes('--budget') ? Number(args[args.indexOf('--budget') + 1]) : 300;
const ENDPOINTS = [
  ['GET /games', '/games?limit=24'],
  ['GET /games (filtered)', '/games?category=puzzle&sort=popular&limit=24'],
  ['GET /games/:slug', '/games/pair-bloom'],
  ['GET /home', '/home'],
  ['GET /categories', '/categories'],
  ['GET /search/suggest', '/search/suggest?q=bl'],
];
const lat = new Map(ENDPOINTS.map(([n]) => [n, []]));
let errors = 0;
const end = Date.now() + SECONDS * 1000;

async function vu(i) {
  let k = i;
  while (Date.now() < end) {
    const [name, path] = ENDPOINTS[k++ % ENDPOINTS.length];
    const t = performance.now();
    try {
      const r = await fetch(API + path);
      await r.arrayBuffer();
      if (!r.ok) errors++;
    } catch { errors++; }
    lat.get(name).push(performance.now() - t);
  }
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0; };
await Promise.all(Array.from({ length: VUS }, (_, i) => vu(i)));
const all = [...lat.values()].flat();
const rows = [...lat.entries()].map(([n, a]) => ({ endpoint: n, requests: a.length, p50: pct(a, 50), p95: pct(a, 95), p99: pct(a, 99) }));
const total = { requests: all.length, rps: all.length / SECONDS, p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99), errors };
const pass = total.p95 < budget && errors === 0;
const f = (x) => x.toFixed(1);
const md = `# Catalogue API load test (PRF-003)

Run: ${new Date().toISOString()} · ${VUS} virtual users · ${SECONDS} s · target ${API}
Machine: ${os.cpus().length} × ${os.cpus()[0]?.model ?? 'cpu'}, Node ${process.version}. API, database and load generator on the same machine (development build of the API via tsx, no CDN or cache in front).

| Endpoint | Requests | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
${rows.map((r) => `| ${r.endpoint} | ${r.requests} | ${f(r.p50)} | ${f(r.p95)} | ${f(r.p99)} |`).join('\n')}
| **All** | **${total.requests}** | **${f(total.p50)}** | **${f(total.p95)}** | **${f(total.p99)}** |

Throughput ${f(total.rps)} requests/s · errors ${errors} · budget p95 < ${budget} ms: **${pass ? 'PASS' : 'FAIL'}**

These are lab numbers for this machine. Re-run on the chosen production hosting (OPS-001) before launch.
`;
console.log(md);
if (out) writeFileSync(out, md);
process.exit(pass ? 0 : 1);
