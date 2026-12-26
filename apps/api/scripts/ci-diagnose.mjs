// Prints what failed browser tests saw, straight into the CI log (artifacts are not always reachable).
// For each trace.zip under test-results: console errors and warnings, page errors, and network responses >= 400 or
// failed requests. Then the API's 4xx/5xx lines (rate limits, errors) from api.log.
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const cut = (s, n = 300) => String(s).replace(/\s+/g, ' ').slice(0, n);
if (existsSync('test-results')) {
  for (const zip of walk('test-results').filter((p) => p.endsWith('trace.zip'))) {
    console.log(`\n===== ${zip}`);
    const files = unzipSync(readFileSync(zip));
    for (const [name, data] of Object.entries(files)) {
      if (!/\.(trace|network)$/.test(name)) continue;
      for (const line of strFromU8(data).split('\n')) {
        if (!line) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.type === 'console' && /error|warning/.test(e.messageType)) console.log(`[console.${e.messageType}] ${cut(e.text)} @ ${cut(e.location?.url ?? '', 120)}`);
        else if (e.type === 'event' && /pageError|crash/i.test(e.method ?? '')) console.log(`[${e.method}] ${cut(JSON.stringify(e.params))}`);
        else if (e.type === 'resource-snapshot') {
          const s = e.snapshot, st = s?.response?.status;
          if (st >= 400 || st === -1 || s?._failureText) console.log(`[net ${st}${s._failureText ? ' ' + s._failureText : ''}] ${s.request?.method} ${cut(s.request?.url, 160)}`);
        } else if (e.type === 'action' || e.type === 'before') { /* actions are in the test output already */ }
      }
    }
  }
}
for (const log of ['api.log', 'apps/api/api.log']) {
  if (!existsSync(log)) continue;
  const bad = readFileSync(log, 'utf8').split('\n').filter((l) => /status=(4\d\d|5\d\d)|\[error\]/.test(l) && !/status=(401|404)/.test(l));
  console.log(`\n===== ${log}: ${bad.length} lines with 4xx (not 401/404), 5xx or errors; last 60:`);
  for (const l of bad.slice(-60)) console.log(cut(l, 260));
  const counts = {};
  for (const l of bad) { const m = /path=(\S+) status=(\d+)/.exec(l); if (m) counts[`${m[2]} ${m[1].replace(/[0-9a-f-]{36}|[A-Z0-9]{6,}/g, ':id')}`] = (counts[`${m[2]} ${m[1].replace(/[0-9a-f-]{36}|[A-Z0-9]{6,}/g, ':id')}`] ?? 0) + 1; }
  console.log('By status and path:', JSON.stringify(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 25)));
}
